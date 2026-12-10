"""JustWiki 壓力測試：逐級提高同時在線的使用者數（不停頓），找出延遲與錯誤開始惡化的點。

用法：python stress.py BASE_URL SERVER_PID OUT.json [--db DB_PATH] [--stage-seconds 60] [--levels 5,10,25,50,100,200]
伺服器用 stress_server.sh 啟動：它設了 TRUST_PROXY=true，因為登入每 IP 每分鐘限 5 次，要靠 X-Forwarded-For 讓每個模擬使用者各自一個 IP。
"""
import argparse
import asyncio
import json
import os
import random
import sqlite3
import statistics
import sys
import time
import zlib

import httpx

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from corpus import QUERIES, build  # noqa: E402
from env import collect as collect_env  # noqa: E402

ADMIN_PASS = "Stress-Admin-Pass-123"
USER_PASS = "Stress-User-Pass-123"
PAGES_PER_LANG = 75
TIMEOUT = 30


def png(seed: int, size: int = 64) -> bytes:
    rnd = random.Random(seed)
    raw = b"".join(b"\x00" + bytes(rnd.randrange(256) for _ in range(size * 3)) for _ in range(size))

    def chunk(kind, data):
        body = kind + data
        return len(data).to_bytes(4, "big") + body + zlib.crc32(body).to_bytes(4, "big")

    header = size.to_bytes(4, "big") * 2 + b"\x08\x02\x00\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


class Recorder:
    def __init__(self):
        self.requests = []  # (stage, kind, status, ms)
        self.failures = []  # (stage, kind, exception)
        self.stage = "setup"

    async def call(self, client, kind, method, path, **kw):
        t0 = time.perf_counter()
        try:
            r = await client.request(method, path, **kw)
            status = r.status_code
        except httpx.HTTPError as exc:
            r, status = None, 0
            self.failures.append((self.stage, kind, repr(exc)[:300]))
        self.requests.append((self.stage, kind, status, (time.perf_counter() - t0) * 1000))
        return r


def new_client(base, ip=None):
    headers = {"Origin": base}
    if ip:
        headers["X-Forwarded-For"] = ip
    limits = httpx.Limits(max_connections=1000, max_keepalive_connections=1000)
    return httpx.AsyncClient(base_url=base, headers=headers, timeout=TIMEOUT, limits=limits)


async def login(base, username, ip):
    c = new_client(base, ip)
    r = await c.post("/api/auth/login", json={"username": username, "password": USER_PASS if username != "admin" else ADMIN_PASS})
    r.raise_for_status()
    return c


async def seed(base, n_users):
    admin = await login(base, "admin", "10.0.0.1")
    for i in range(n_users):
        r = await admin.post("/api/users", json={"username": f"vu{i}", "password": USER_PASS, "role": "editor"})
        r.raise_for_status()
    slugs = []
    for p in build(PAGES_PER_LANG):
        r = await admin.post("/api/pages", json={"title": p["title"], "content_md": p["body"]})
        r.raise_for_status()
        slugs.append(r.json()["slug"])
    return admin, slugs


class VirtualUser:
    def __init__(self, idx, client, slugs, rec):
        self.idx = idx
        self.c = client
        self.slugs = slugs
        self.rec = rec
        self.rnd = random.Random(idx)
        self.uploads = 0

    async def run(self, stop: asyncio.Event):
        actions = [(self.browse, 45), (self.navigate, 10), (self.search, 15),
                   (self.edit, 12), (self.comment, 10), (self.upload, 3), (self.notifications, 5)]
        funcs, weights = zip(*actions)
        while not stop.is_set():
            await self.rnd.choices(funcs, weights)[0]()

    async def browse(self):
        slug = self.rnd.choice(self.slugs)
        await self.rec.call(self.c, "page_read", "GET", f"/api/pages/{slug}")
        await self.rec.call(self.c, "comments", "GET", f"/api/pages/{slug}/comments")
        await self.rec.call(self.c, "backlinks", "GET", f"/api/pages/{slug}/backlinks")

    async def navigate(self):
        await self.rec.call(self.c, "tree", "GET", "/api/pages/tree")
        await self.rec.call(self.c, "list", "GET", "/api/pages", params={"per_page": 20})

    async def search(self):
        q = self.rnd.choice(QUERIES[self.rnd.choice(list(QUERIES))])[0]
        await self.rec.call(self.c, "search", "GET", "/api/search", params={"q": q})

    async def edit(self):
        slug = self.rnd.choice(self.slugs)
        r = await self.rec.call(self.c, "page_read", "GET", f"/api/pages/{slug}")
        if r is None or r.status_code != 200:
            return
        page = r.json()
        content = page["content_md"] + f"\n\nvu{self.idx} 補充 {self.rnd.random():.6f}"
        await self.rec.call(self.c, "draft", "PUT", f"/api/pages/{slug}/draft", json={
            "title": page["title"], "content_md": content, "base_version": page["version"]})
        r = await self.rec.call(self.c, "page_save", "PUT", f"/api/pages/{slug}", json={
            "content_md": content, "base_version": page["version"]})
        if r is not None and r.status_code == 200:
            await self.rec.call(self.c, "draft", "DELETE", f"/api/pages/{slug}/draft")

    async def comment(self):
        slug = self.rnd.choice(self.slugs)
        await self.rec.call(self.c, "comment", "POST", f"/api/pages/{slug}/comments",
                            json={"content": f"vu{self.idx} 的留言 {self.rnd.random():.6f}"})

    async def upload(self):
        self.uploads += 1
        data = png((self.idx << 16) + self.uploads)
        await self.rec.call(self.c, "upload", "POST", "/api/media/upload",
                            files={"file": (f"vu{self.idx}-{self.uploads}.png", data, "image/png")})

    async def notifications(self):
        await self.rec.call(self.c, "notifications", "GET", "/api/notifications")


def rss_mib(pid):
    with open(f"/proc/{pid}/status") as f:
        for line in f:
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) / 1024
    return None


def cpu_seconds(pid):
    with open(f"/proc/{pid}/stat") as f:
        fields = f.read().rsplit(")", 1)[1].split()
    return (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")


async def sample_rss(pid, rec, samples, cpu, stop):
    last_t, last_cpu = time.time(), cpu_seconds(pid)
    while not stop.is_set():
        await asyncio.sleep(2)
        now, used = time.time(), cpu_seconds(pid)
        samples.append((rec.stage, round(now, 1), round(rss_mib(pid), 1)))
        cpu.append((rec.stage, (used - last_cpu) / (now - last_t)))
        last_t, last_cpu = now, used


def pct(values, q):
    if len(values) < 20:
        return None
    return round(statistics.quantiles(values, n=100)[q - 1], 1)


def summarize_stage(rows, seconds):
    by_kind = {}
    for _, kind, status, ms in rows:
        by_kind.setdefault(kind, []).append((status, ms))
    kinds = {k: {"count": len(v), "p50_ms": round(statistics.median(ms for _, ms in v), 1),
                 "p95_ms": pct([ms for _, ms in v], 95), "p99_ms": pct([ms for _, ms in v], 99),
                 "status": {str(s): sum(1 for st, _ in v if st == s) for s in sorted({st for st, _ in v})}}
             for k, v in sorted(by_kind.items())}
    all_ms = [ms for *_, ms in rows]
    return {
        "requests": len(rows), "rps": round(len(rows) / seconds, 1),
        "p50_ms": round(statistics.median(all_ms), 1) if all_ms else None,
        "p95_ms": pct(all_ms, 95), "p99_ms": pct(all_ms, 99),
        "server_errors": sum(1 for _, _, s, _ in rows if s >= 500),
        "connection_failures": sum(1 for _, _, s, _ in rows if s == 0),
        "unexpected_4xx": sum(1 for _, k, s, _ in rows if 400 <= s < 500 and not (k == "page_save" and s == 409)),
        "save_conflicts_409": sum(1 for _, k, s, _ in rows if k == "page_save" and s == 409),
        "by_kind": kinds,
    }


async def write_contention(base, admin, rec, n):
    """n 個人拿同一個 base_version 同時存同一頁：只能有 1 個成功，其餘 409，不能有 5xx 或遺失更新。"""
    rec.stage = f"contention-{n}"
    r = await admin.post("/api/pages", json={"title": f"contention {n}", "content_md": "start"})
    r.raise_for_status()
    slug, version = r.json()["slug"], r.json()["version"]
    clients = [new_client(base, f"10.9.{i // 250}.{i % 250 + 1}") for i in range(n)]
    try:
        for c in clients:
            c.cookies = admin.cookies
        results = await asyncio.gather(*[
            rec.call(c, "contention_save", "PUT", f"/api/pages/{slug}",
                     json={"content_md": f"writer {i}", "base_version": version})
            for i, c in enumerate(clients)])
    finally:
        await asyncio.gather(*[c.aclose() for c in clients])
    statuses = [r.status_code if r is not None else 0 for r in results]
    final = (await admin.get(f"/api/pages/{slug}")).json()
    winners = [i for i, r in enumerate(results) if r is not None and r.status_code == 200]
    versions = (await admin.get(f"/api/pages/{slug}/versions")).json()
    return {
        "writers": n,
        "status": {str(s): statuses.count(s) for s in sorted(set(statuses))},
        "final_version": final["version"],
        "final_content_matches_winner": len(winners) == 1 and final["content_md"] == f"writer {winners[0]}",
        "version_rows": len(versions) if isinstance(versions, list) else versions.get("total"),
        "pass": statuses.count(200) == 1 and statuses.count(409) == n - 1 and final["version"] == version + 1,
    }


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("base")
    ap.add_argument("pid", type=int)
    ap.add_argument("out")
    ap.add_argument("--db")
    ap.add_argument("--stage-seconds", type=float, default=60)
    ap.add_argument("--levels", default="5,10,25,50,100,200")
    args = ap.parse_args()
    levels = [int(x) for x in args.levels.split(",")]

    rec, rss, cpu = Recorder(), [], []
    stop_sampling = asyncio.Event()
    sampler = asyncio.create_task(sample_rss(args.pid, rec, rss, cpu, stop_sampling))
    t = time.perf_counter()
    admin, slugs = await seed(args.base, max(levels))
    seed_seconds = round(time.perf_counter() - t, 1)
    clients = [await login(args.base, f"vu{i}", f"10.1.{i // 250}.{i % 250 + 1}") for i in range(max(levels))]

    stages = {}
    for level in levels:
        rec.stage = f"c{level}"
        stop = asyncio.Event()
        users = [VirtualUser(i, clients[i], slugs, rec) for i in range(level)]
        tasks = [asyncio.create_task(u.run(stop)) for u in users]
        await asyncio.sleep(args.stage_seconds)
        stop.set()
        await asyncio.gather(*tasks)
        rows = [r for r in rec.requests if r[0] == rec.stage]
        stages[rec.stage] = summarize_stage(rows, args.stage_seconds)
        s = stages[rec.stage]
        print(f"c={level:4d} rps={s['rps']:7.1f} p50={s['p50_ms']} p95={s['p95_ms']} p99={s['p99_ms']} "
              f"5xx={s['server_errors']} fail={s['connection_failures']} 4xx={s['unexpected_4xx']} "
              f"409={s['save_conflicts_409']} page_read_p95={s['by_kind'].get('page_read', {}).get('p95_ms')}",
              flush=True)

    contention = [await write_contention(args.base, admin, rec, n) for n in (10, 50, 200)]
    for c in contention:
        print("contention", json.dumps(c, ensure_ascii=False), flush=True)

    rec.stage = "after"
    health = (await admin.get("/api/health")).status_code
    stop_sampling.set()
    await sampler
    await asyncio.gather(*[c.aclose() for c in clients], admin.aclose())

    integrity = None
    if args.db:
        con = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
        integrity = con.execute("PRAGMA integrity_check").fetchone()[0]
        con.close()

    result = {
        "seed_seconds": seed_seconds, "pages_seeded": len(slugs), "stage_seconds": args.stage_seconds,
        "stages": stages, "contention": contention, "health_after": health, "integrity_check": integrity,
        "rss_mib": {st: {"max": max(m for s2, _, m in rss if s2 == st), "last": [m for s2, _, m in rss if s2 == st][-1]}
                    for st in dict.fromkeys(s for s, _, _ in rss)},
        "server_cpu_mean": {st: round(statistics.mean(c for s2, c in cpu if s2 == st), 2)
                            for st in dict.fromkeys(s for s, _ in cpu)},
        "failures": rec.failures[:200],
        "env": collect_env(server_pid=args.pid, levels=levels),
    }
    with open(args.out, "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in result.items() if k not in ("stages", "failures", "contention", "env")},
                     ensure_ascii=False, indent=1))


if __name__ == "__main__":
    asyncio.run(main())
