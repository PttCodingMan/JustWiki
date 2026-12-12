"""Measure request latency of the hot read paths on a seeded wiki.

Usage (from the repo root):
    backend/.venv/bin/python backend/scripts/bench.py [--pages 3000] [--requests 400] [--concurrency 10]
        [--json OUT.json]

Builds a throwaway data directory, fills it with a page tree, users, restricted
subtrees, an API token and one long page with 300 versions, starts uvicorn on
it in a separate process, and prints p50/p95 latency and throughput per
scenario over real HTTP, plus how long a restart on that data takes. Requests
come from one client process per concurrent connection, so the load generator
is not what gets measured. The server runs on the same interpreter as this
script: run it with the Python version you deploy on. Nothing touches
backend/data, and the data directory is deleted afterwards.

--json writes the numbers with the environment (docs/bench/env.py) for
docs/bench/compare.py.
"""
import argparse
import asyncio
import json
import os
import random
import re
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import httpx

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND.parent / "docs" / "bench"))
from env import collect as collect_env  # noqa: E402

WORDS = (
    "deployment server rollback database backup schedule release cluster "
    "monitoring alert runbook incident network storage gateway cache queue "
    "部署 伺服器 權限 備份 監控 告警 網路 儲存 排程 流程 文件 團隊 會議 設計"
).split()
# 快取冷啟動的情境每個請求換一個使用者，確保每次都算一次可讀頁面
COLD_USERS = 60
# 每頁結尾的清單都有 COMMON_WORD；RARE_WORD 只放在每 1000 頁的第一頁，量命中很多和很少兩種搜尋
COMMON_WORD = "item"
RARE_WORD = "zephyr"
HEAVY_SLUG = "bheavy01"
HEAVY_PARAGRAPHS = 200
HEAVY_LINKS = 50
HEAVY_VERSIONS = 300
SAVES = 50
RESTARTS = 3


def _content(rng: random.Random) -> str:
    # 每頁只用 8 個詞，讓單一關鍵字大約命中四分之一的頁面，而不是全部
    topic = rng.sample(WORDS, 8)
    paragraphs = []
    for _ in range(8):
        paragraphs.append(" ".join(rng.choice(topic) for _ in range(60)))
    return "# Heading\n\n" + "\n\n".join(paragraphs) + f"\n\n- {COMMON_WORD} one\n- {COMMON_WORD} two\n"


def _heavy_versions(rng: random.Random, link_slugs: list[str]) -> list[str]:
    """Every version of the long page, oldest first. Each version edits one
    paragraph, and 7 is coprime with the paragraph count, so after 300
    versions every paragraph differs from the first version."""
    paragraphs = [" ".join(rng.choice(WORDS) for _ in range(40)) for _ in range(HEAVY_PARAGRAPHS)]
    step = HEAVY_PARAGRAPHS // len(link_slugs)
    for n, slug in enumerate(link_slugs):
        paragraphs[n * step] += f" [[{slug}|Page {slug}]]"
    versions = ["\n\n".join(paragraphs)]
    for k in range(1, HEAVY_VERSIONS):
        paragraphs[k * 7 % HEAVY_PARAGRAPHS] += f" edit {k}"
        versions.append("\n\n".join(paragraphs))
    return versions


async def seed(pages: int, env: dict) -> dict:
    # app.config 在匯入時就讀環境變數，所以設好資料目錄後才能匯入 app
    os.environ.update(env)
    sys.path.insert(0, str(BACKEND))
    from app.auth import API_TOKEN_PREFIX, create_token, hash_api_token
    from app.database import boot_db_context, close_db, init_db
    from app.services.search import rebuild_search_index

    api_token = API_TOKEN_PREFIX + "benchmarktokenbenchmarktoken0000"
    rng = random.Random(42)
    async with boot_db_context() as db:
        await init_db()
        cur = await db.execute(
            "INSERT INTO users (username, password_hash, role) VALUES ('bench_admin', 'x', 'admin')"
        )
        admin_id = cur.lastrowid
        cur = await db.execute("INSERT INTO groups (name) VALUES ('bench_team')")
        group_id = cur.lastrowid
        editors = []
        for n in range(COLD_USERS + 1):
            name = f"bench_editor{n}"
            cur = await db.execute(
                "INSERT INTO users (username, password_hash, role) VALUES (?, 'x', 'editor')", (name,)
            )
            editors.append((cur.lastrowid, name))
            await db.execute(
                "INSERT INTO group_members (group_id, user_id) VALUES (?, ?)", (group_id, cur.lastrowid)
            )

        ids: list[int] = []
        slugs: list[str] = []
        for i in range(pages):
            # 三層樹：每 100 頁一個根，每個根底下 10 個二層頁，其餘掛在二層頁下
            if i % 100 == 0:
                parent = None
            elif i % 10 == 0:
                parent = ids[i - i % 100]
            else:
                parent = ids[i - i % 10]
            slug = f"b{i:07d}"
            title = f"Page {i} " + rng.choice(WORDS)
            content = _content(rng)
            if i % 1000 == 0:
                content += f"\n{RARE_WORD}\n"
            cur = await db.execute(
                "INSERT INTO pages (slug, title, content_md, parent_id, sort_order, created_by) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (slug, title, content, parent, i, admin_id),
            )
            ids.append(cur.lastrowid)
            slugs.append(slug)
            await rebuild_search_index(db, cur.lastrowid, title, content)

        # 每 1000 頁的第一個根設成受限空間：輪流開給編輯者所屬的群組、只給 admin
        for n, root in enumerate(ids[::1000]):
            if n % 2 == 0:
                await db.execute(
                    "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) "
                    "VALUES (?, 'group', ?, 'write')",
                    (root, group_id),
                )
            else:
                await db.execute(
                    "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) "
                    "VALUES (?, 'user', ?, 'manage')",
                    (root, admin_id),
                )
        for src in ids:
            for dst in rng.sample(ids, 3):
                if dst != src:
                    await db.execute(
                        "INSERT OR IGNORE INTO backlinks (source_page_id, target_page_id) VALUES (?, ?)",
                        (src, dst),
                    )

        # 長頁面放在最上層、沒有 ACL，編輯者讀得到也改得了；連到開放的頁面
        link_idx = rng.sample(range(100, 1000) if pages > 1000 else range(pages), HEAVY_LINKS)
        link_ids = [ids[i] for i in link_idx]
        versions = _heavy_versions(rng, [slugs[i] for i in link_idx])
        cur = await db.execute(
            "INSERT INTO pages (slug, title, content_md, sort_order, created_by, version) "
            "VALUES (?, 'Long page', ?, ?, ?, ?)",
            (HEAVY_SLUG, versions[-1], pages, admin_id, HEAVY_VERSIONS),
        )
        heavy_id = cur.lastrowid
        # page_versions 存的是被下一次編輯取代前的內容，最新一版在 pages 本身
        await db.executemany(
            "INSERT INTO page_versions (page_id, title, content_md, edited_by, version_num) "
            "VALUES (?, 'Long page', ?, ?, ?)",
            [(heavy_id, text, admin_id, num) for num, text in enumerate(versions[:-1], start=1)],
        )
        await db.executemany(
            "INSERT OR IGNORE INTO backlinks (source_page_id, target_page_id) VALUES (?, ?)",
            [(heavy_id, dst) for dst in link_ids],
        )
        await rebuild_search_index(db, heavy_id, "Long page", versions[-1])
        await db.execute(
            "INSERT INTO api_tokens (user_id, name, token_hash, prefix, scope) "
            "VALUES (?, 'bench', ?, ?, 'read')",
            (editors[0][0], hash_api_token(api_token), api_token[:8]),
        )
        # 排程備份會在伺服器啟動後跑一次，關掉避免干擾量測
        await db.execute("INSERT INTO site_settings (key, value) VALUES ('backup_enabled', '0')")
        await db.commit()
    await close_db()

    # 編輯者讀得到的頁面：避開只給 admin 的受限子樹
    editor_slugs = [
        s for i, s in enumerate(slugs) if not (i // 1000 % 2 == 1 and i % 1000 < 100)
    ]
    cookies = [{"Cookie": f"token={create_token(uid, name, 'editor')}"} for uid, name in editors]
    return {
        "admin": {"Cookie": f"token={create_token(admin_id, 'bench_admin', 'admin')}"},
        "editor": cookies[0],
        "cold_editors": cookies[1:],
        "token": {"Authorization": f"Bearer {api_token}"},
        "slugs": slugs,
        "editor_slugs": editor_slugs,
    }


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_server(port: int, env: dict) -> tuple[subprocess.Popen, float]:
    """Start uvicorn and return it with the seconds until /api/health answered."""
    started = time.perf_counter()
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port),
         "--log-level", "warning", "--no-access-log"],
        cwd=BACKEND,
        env={**os.environ, **env},
    )
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        try:
            if httpx.get(f"http://127.0.0.1:{port}/api/health").status_code == 200:
                return server, time.perf_counter() - started
        except httpx.TransportError:
            pass
        time.sleep(0.02)
    server.kill()
    raise RuntimeError("server did not start")


def stop_server(server: subprocess.Popen) -> None:
    server.terminate()
    server.wait(timeout=30)


def _rss_mib(pid: int) -> float:
    out = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True, check=True)
    return round(int(out.stdout) / 1024, 1)


def _db_mib(data_dir: str) -> float:
    files = [Path(data_dir) / f"bench.db{suffix}" for suffix in ("", "-wal")]
    return round(sum(f.stat().st_size for f in files if f.exists()) / 2**20, 1)


def _send_all(base: str, requests: list[tuple[str, dict | None]]) -> list[float]:
    """Client process: send ``requests`` one after another over one connection."""

    async def run() -> list[float]:
        latencies = []
        async with httpx.AsyncClient(base_url=base, timeout=120) as client:
            for url, headers in requests:
                start = time.perf_counter()
                resp = await client.get(url, headers=headers)
                latencies.append(time.perf_counter() - start)
                if resp.status_code != 200:
                    raise RuntimeError(f"{url} -> {resp.status_code}: {resp.text[:200]}")
        return latencies

    return asyncio.run(run())


def _save_all(base: str, slug: str, headers: dict, count: int) -> list[float]:
    """Client process: save ``slug`` ``count`` times in a row, each with the
    version the previous save returned, and time only the PUTs."""

    async def run() -> list[float]:
        latencies = []
        # 帶 cookie 的寫入要過 CSRF 的來源檢查
        async with httpx.AsyncClient(base_url=base, timeout=120, headers={"Origin": base}) as client:
            page = (await client.get(f"/api/pages/{slug}", headers=headers)).raise_for_status().json()
            version = page["version"]
            for n in range(count):
                body = {"content_md": f"{page['content_md']}\n\nsave {n}\n", "base_version": version}
                start = time.perf_counter()
                resp = await client.put(f"/api/pages/{slug}", json=body, headers=headers)
                latencies.append(time.perf_counter() - start)
                if resp.status_code != 200:
                    raise RuntimeError(f"save {slug} -> {resp.status_code}: {resp.text[:200]}")
                version = resp.json()["version"]
        return latencies

    return asyncio.run(run())


def _stats(latencies: list[float], elapsed: float, concurrency: int) -> dict:
    latencies = sorted(latencies)
    return {
        "p50_ms": round(statistics.median(latencies) * 1000, 2),
        "p95_ms": round(latencies[int(len(latencies) * 0.95) - 1] * 1000, 2),
        "rps": round(len(latencies) / elapsed, 1),
        "requests": len(latencies),
        "concurrency": concurrency,
    }


def run_scenario(pool, base: str, requests: list, concurrency: int) -> dict:
    chunks = [requests[i::concurrency] for i in range(concurrency)]
    started = time.perf_counter()
    results = list(pool.map(_send_all, [base] * concurrency, chunks))
    elapsed = time.perf_counter() - started
    return _stats([t for chunk in results for t in chunk], elapsed, concurrency)


def run_saves(pool, base: str, slug: str, headers: dict, count: int) -> dict:
    started = time.perf_counter()
    latencies = pool.submit(_save_all, base, slug, headers, count).result()
    return _stats(latencies, time.perf_counter() - started, 1)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages", type=int, default=3000)
    parser.add_argument("--requests", type=int, default=400)
    parser.add_argument("--concurrency", type=int, default=10)
    parser.add_argument("--only", help="run scenarios whose name matches this regex")
    parser.add_argument("--json", help="also write the results to this file")
    args = parser.parse_args()

    data_dir = tempfile.mkdtemp(prefix="justwiki-bench-")
    env = {
        "DATA_DIR": data_dir,
        "DB_PATH": str(Path(data_dir) / "bench.db"),
        "SECRET_KEY": "bench-secret-key-not-for-production-use",
        "ADMIN_PASS": "bench-admin-pass-not-for-production",
    }
    started = time.perf_counter()
    creds = asyncio.run(seed(args.pages, env))
    seed_s = time.perf_counter() - started
    print(f"seeded {args.pages} pages in {seed_s:.1f}s ({data_dir})")

    rng = random.Random(7)
    admin, editor, token = creds["admin"], creds["editor"], creds["token"]
    cold = iter(creds["cold_editors"])

    def page(slugs, headers):
        return lambda: (f"/api/pages/{rng.choice(slugs)}", headers)

    def search(headers):
        return lambda: (f"/api/search?q={rng.choice(WORDS)}", headers)

    def fixed(url, headers):
        return lambda: (url, headers)

    n, c = args.requests, args.concurrency
    # (名稱, 產生請求, 數量, 並行數)；產生請求是 None 的是存檔，另外處理
    scenarios = [
        # 不碰資料庫的端點，當作量測本身（用戶端與框架）的下限
        ("health (floor)", fixed("/api/health", None), n, c),
        ("page view (editor)", page(creds["editor_slugs"], editor), n, c),
        ("page view (admin)", page(creds["slugs"], admin), n, c),
        ("page view (api token)", page(creds["editor_slugs"], token), n, c),
        ("tree (editor, cache warm)", fixed("/api/pages/tree", editor), n // 4, c),
        ("tree (editor, cache cold)", lambda: ("/api/pages/tree", next(cold)), COLD_USERS // 2, 1),
        ("tree (admin)", fixed("/api/pages/tree", admin), n // 4, c),
        ("graph (editor)", fixed("/api/pages/graph", editor), n // 10, c),
        ("graph (admin)", fixed("/api/pages/graph", admin), n // 10, c),
        ("search (editor)", search(editor), n // 2, c),
        ("search (admin)", search(admin), n // 2, c),
        ("search (api token)", search(token), n // 2, c),
        ("search common word (editor)", fixed(f"/api/search?q={COMMON_WORD}", editor), n // 4, c),
        ("search rare word (editor)", fixed(f"/api/search?q={RARE_WORD}", editor), n // 2, c),
        ("versions list (editor)", fixed(f"/api/pages/{HEAVY_SLUG}/versions", editor), n // 2, c),
        (f"diff v1..v{HEAVY_VERSIONS} (editor)",
         fixed(f"/api/pages/{HEAVY_SLUG}/diff?v1=1&v2={HEAVY_VERSIONS}", editor), n // 4, c),
        # 每次存檔都會多一個版本，放最後才不影響上面兩個情境
        ("save long page (editor)", None, SAVES, 1),
    ]

    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    restarts = []
    server, _ = start_server(port, env)
    try:
        # 每次重啟都是已有資料的冷啟動：啟動時的檢查與遷移都要再跑一次
        for _ in range(RESTARTS):
            stop_server(server)
            server, seconds = start_server(port, env)
            restarts.append(round(seconds, 2))
        print(f"restart with data: {statistics.median(restarts):.2f}s (median of {restarts})")

        results, rss = {}, []
        with ProcessPoolExecutor(max_workers=c) as pool:
            print(f"{'scenario':32} {'p50 ms':>8} {'p95 ms':>8} {'req/s':>8}")
            for name, make, total, conc in scenarios:
                if args.only and not re.search(args.only, name):
                    continue
                if make is None:
                    run_saves(pool, base, HEAVY_SLUG, editor, 5)
                    r = run_saves(pool, base, HEAVY_SLUG, editor, total)
                else:
                    # 暖身：建好伺服器端的連線池與快取；冷快取情境的暖身也會用掉 20 個使用者
                    run_scenario(pool, base, [make() for _ in range(min(total, 20))], conc)
                    r = run_scenario(pool, base, [make() for _ in range(total)], conc)
                results[name] = r
                rss.append(_rss_mib(server.pid))
                print(f"{name:32} {r['p50_ms']:8.2f} {r['p95_ms']:8.2f} {r['rps']:8.1f}")
        db_mib = _db_mib(data_dir)
        print(f"database {db_mib} MiB, server RSS up to {max(rss, default=None)} MiB")
        if args.json:
            result = {
                "kind": "latency",
                "env": collect_env(server_pid=server.pid, pages=args.pages, requests=n, concurrency=c),
                "seed_s": round(seed_s, 1),
                "db_mib": db_mib,
                "rss_mib": {"max": max(rss, default=None), "last": rss[-1] if rss else None},
                "restart_s": {"median": statistics.median(restarts), "runs": restarts},
                "scenarios": results,
            }
            with open(args.json, "w") as f:
                f.write(json.dumps(result, ensure_ascii=False, indent=1) + "\n")
    finally:
        stop_server(server)
        shutil.rmtree(data_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
