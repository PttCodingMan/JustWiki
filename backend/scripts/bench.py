"""Measure request latency of the hot read paths on a seeded wiki.

Usage (from the repo root):
    backend/.venv/bin/python backend/scripts/bench.py [--pages 3000] [--requests 400] [--concurrency 10]

Builds a throwaway data directory, fills it with a page tree, users, restricted
subtrees and an API token, starts uvicorn on it in a separate process, and
prints p50/p95 latency and throughput per scenario over real HTTP. Requests
come from one client process per concurrent connection, so the load generator
is not what gets measured. The server runs on the same interpreter as this
script: run it with the Python version you deploy on. Nothing touches
backend/data.
"""
import argparse
import asyncio
import os
import random
import re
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
WORDS = (
    "deployment server rollback database backup schedule release cluster "
    "monitoring alert runbook incident network storage gateway cache queue "
    "部署 伺服器 權限 備份 監控 告警 網路 儲存 排程 流程 文件 團隊 會議 設計"
).split()
# 快取冷啟動的情境每個請求換一個使用者，確保每次都算一次可讀頁面
COLD_USERS = 60


def _content(rng: random.Random) -> str:
    # 每頁只用 8 個詞，讓單一關鍵字大約命中四分之一的頁面，而不是全部
    topic = rng.sample(WORDS, 8)
    paragraphs = []
    for _ in range(8):
        paragraphs.append(" ".join(rng.choice(topic) for _ in range(60)))
    return "# Heading\n\n" + "\n\n".join(paragraphs) + "\n\n- item one\n- item two\n"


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


def start_server(port: int, env: dict) -> subprocess.Popen:
    server = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port),
         "--log-level", "warning", "--no-access-log"],
        cwd=BACKEND,
        env={**os.environ, **env},
    )
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            if httpx.get(f"http://127.0.0.1:{port}/api/health").status_code == 200:
                return server
        except httpx.TransportError:
            pass
        time.sleep(0.2)
    server.kill()
    raise RuntimeError("server did not start")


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


def run_scenario(pool, base: str, requests: list, concurrency: int) -> dict:
    chunks = [requests[i::concurrency] for i in range(concurrency)]
    started = time.perf_counter()
    results = list(pool.map(_send_all, [base] * concurrency, chunks))
    elapsed = time.perf_counter() - started
    latencies = sorted(t for chunk in results for t in chunk)
    return {
        "p50": statistics.median(latencies) * 1000,
        "p95": latencies[int(len(latencies) * 0.95) - 1] * 1000,
        "rps": len(latencies) / elapsed,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages", type=int, default=3000)
    parser.add_argument("--requests", type=int, default=400)
    parser.add_argument("--concurrency", type=int, default=10)
    parser.add_argument("--only", help="run scenarios whose name matches this regex")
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
    print(f"seeded {args.pages} pages in {time.perf_counter() - started:.1f}s ({data_dir})")

    rng = random.Random(7)
    admin, editor, token = creds["admin"], creds["editor"], creds["token"]
    cold = iter(creds["cold_editors"])

    def page(slugs, headers):
        return lambda: (f"/api/pages/{rng.choice(slugs)}", headers)

    def search(headers):
        return lambda: (f"/api/search?q={rng.choice(WORDS)}", headers)

    n, c = args.requests, args.concurrency
    # (名稱, 產生請求, 數量, 並行數)
    scenarios = [
        # 不碰資料庫的端點，當作量測本身（用戶端與框架）的下限
        ("health (floor)", lambda: ("/api/health", None), n, c),
        ("page view (editor)", page(creds["editor_slugs"], editor), n, c),
        ("page view (admin)", page(creds["slugs"], admin), n, c),
        ("page view (api token)", page(creds["editor_slugs"], token), n, c),
        ("tree (editor, cache warm)", lambda: ("/api/pages/tree", editor), n // 4, c),
        ("tree (editor, cache cold)", lambda: ("/api/pages/tree", next(cold)), COLD_USERS // 2, 1),
        ("tree (admin)", lambda: ("/api/pages/tree", admin), n // 4, c),
        ("search (editor)", search(editor), n // 2, c),
        ("search (admin)", search(admin), n // 2, c),
        ("search (api token)", search(token), n // 2, c),
    ]

    port = _free_port()
    server = start_server(port, env)
    base = f"http://127.0.0.1:{port}"
    try:
        with ProcessPoolExecutor(max_workers=c) as pool:
            print(f"{'scenario':32} {'p50 ms':>8} {'p95 ms':>8} {'req/s':>8}")
            for name, make, total, conc in scenarios:
                if args.only and not re.search(args.only, name):
                    continue
                # 暖身：建好伺服器端的連線池與快取；冷快取情境的暖身也會用掉 20 個使用者
                run_scenario(pool, base, [make() for _ in range(min(total, 20))], conc)
                r = run_scenario(pool, base, [make() for _ in range(total)], conc)
                print(f"{name:32} {r['p50']:8.2f} {r['p95']:8.2f} {r['rps']:8.1f}")
    finally:
        server.terminate()
        server.wait(timeout=10)


if __name__ == "__main__":
    main()
