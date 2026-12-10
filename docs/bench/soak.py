"""Long-running small-team load test against the production image on a small box.

Usage: python3 soak.py [results.json] [--minutes 120] [--users 6]

Starts the image with 512 MB of memory and one CPU, fills it with a few hundred
pages, then has several simulated users browse, search, edit (with draft
autosave and the "who is editing" heartbeat), comment and upload images for
the whole run while scheduled backups run every hour. Records every request's
status and latency and the container's memory every 30 seconds. Needs Docker,
Python 3 and `requests`; uses port 3300 and a container/volume named jw-soak.
"""
import argparse
import json
import os
import random
import statistics
import subprocess
import sys
import threading
import time
import zlib

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from corpus import QUERIES, build  # noqa: E402
from env import collect as collect_env  # noqa: E402

IMG = os.environ.get("JW_IMG", "ghcr.io/pttcodingman/justwiki:beta")
NAME = "jw-soak"
PORT = 3300
BASE = f"http://localhost:{PORT}"
ADMIN_PASS = "Soak-Admin-Pass-123"
USER_PASS = "Soak-User-Pass-123"
PAGES_PER_LANG = 75
MEMORY_SAMPLE_SECONDS = 30


def sh(*args, check=True):
    return subprocess.run(args, check=check, capture_output=True, text=True).stdout.strip()


def start_container():
    sh("docker", "rm", "-f", NAME, check=False)
    sh("docker", "volume", "rm", "-f", f"{NAME}-data", check=False)
    sh("docker", "run", "-d", "--name", NAME,
       "--memory", "512m", "--memory-swap", "512m", "--cpus", "1",
       "-p", f"{PORT}:8000", "-v", f"{NAME}-data:/app/data",
       "-e", "SECRET_KEY=soak-secret-key-0123456789abcdefghijklmnop",
       "-e", f"ADMIN_PASS={ADMIN_PASS}",
       "-e", f"PUBLIC_BASE_URL={BASE}", "-e", f"ALLOWED_ORIGINS={BASE}", IMG)
    for _ in range(600):
        try:
            if requests.get(f"{BASE}/api/health", timeout=2).status_code == 200:
                return
        except requests.RequestException:
            pass
        time.sleep(0.2)
    raise RuntimeError("container did not become healthy")


def stop_container():
    sh("docker", "rm", "-f", NAME, check=False)
    sh("docker", "volume", "rm", "-f", f"{NAME}-data", check=False)


def memory_mib():
    usage = sh("docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", NAME).split("/")[0].strip()
    return float(usage[:-3]) * {"KiB": 1 / 1024, "MiB": 1, "GiB": 1024}[usage[-3:]]


def container_state():
    out = sh("docker", "inspect", NAME, "--format",
             "{{.State.Status}} {{.State.OOMKilled}} {{.RestartCount}}")
    status, oom, restarts = out.split()
    return {"status": status, "oom_killed": oom == "true", "restarts": int(restarts)}


def png(seed: int, size: int = 64) -> bytes:
    """A small valid PNG with random pixels, so every upload is a new file."""
    rnd = random.Random(seed)
    raw = b"".join(b"\x00" + bytes(rnd.randrange(256) for _ in range(size * 3)) for _ in range(size))

    def chunk(kind, data):
        body = kind + data
        return len(data).to_bytes(4, "big") + body + zlib.crc32(body).to_bytes(4, "big")

    header = size.to_bytes(4, "big") * 2 + b"\x08\x02\x00\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


class Recorder:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests = []  # (t, kind, status, ms)
        self.failures = []  # (t, kind, exception) for requests that got no response

    def call(self, session, kind, method, path, **kw):
        t0 = time.perf_counter()
        try:
            r = session.request(method, f"{BASE}{path}", timeout=30, **kw)
            status = r.status_code
        except requests.RequestException as exc:
            r, status = None, 0
            with self.lock:
                self.failures.append((round(time.time() - self.started), kind, repr(exc)[:300]))
        ms = (time.perf_counter() - t0) * 1000
        with self.lock:
            self.requests.append((time.time(), kind, status, ms))
        return r


def login(username, password):
    s = requests.Session()
    s.headers["Origin"] = BASE
    for _ in range(20):
        r = s.post(f"{BASE}/api/auth/login", json={"username": username, "password": password})
        # 登入有每個 IP 每分鐘的次數限制，所有模擬使用者都從同一個 IP 來
        if r.status_code != 429:
            break
        time.sleep(15)
    r.raise_for_status()
    return s


def seed(admin, users):
    for name in users:
        admin.post(f"{BASE}/api/users", json={"username": name, "password": USER_PASS, "role": "editor"}).raise_for_status()
    slugs = []
    for p in build(PAGES_PER_LANG):
        r = admin.post(f"{BASE}/api/pages", json={"title": p["title"], "content_md": p["body"]})
        r.raise_for_status()
        slugs.append(r.json()["slug"])
    admin.put(f"{BASE}/api/backup/auto", json={"enabled": True, "interval_hours": 1, "keep": 3}).raise_for_status()
    return slugs


class User(threading.Thread):
    def __init__(self, name, slugs, rec, deadline, seed_):
        super().__init__(daemon=True)
        self.name_ = name
        self.slugs = slugs
        self.rec = rec
        self.deadline = deadline
        self.rnd = random.Random(seed_)
        self.uploads = 0

    def think(self, lo=1.0, hi=4.0):
        time.sleep(self.rnd.uniform(lo, hi))

    def run(self):
        self.s = login(self.name_, USER_PASS)
        actions = [(self.browse, 45), (self.navigate, 10), (self.search, 15),
                   (self.edit, 12), (self.comment, 10), (self.upload, 3), (self.notifications, 5)]
        funcs, weights = zip(*actions)
        while time.time() < self.deadline:
            self.rnd.choices(funcs, weights)[0]()
            self.think()

    def browse(self):
        slug = self.rnd.choice(self.slugs)
        self.rec.call(self.s, "page_read", "GET", f"/api/pages/{slug}")
        self.rec.call(self.s, "comments", "GET", f"/api/pages/{slug}/comments")
        self.rec.call(self.s, "backlinks", "GET", f"/api/pages/{slug}/backlinks")

    def navigate(self):
        self.rec.call(self.s, "tree", "GET", "/api/pages/tree")
        self.rec.call(self.s, "list", "GET", "/api/pages", params={"per_page": 20})

    def search(self):
        q = self.rnd.choice(QUERIES[self.rnd.choice(list(QUERIES))])[0]
        self.rec.call(self.s, "search", "GET", "/api/search", params={"q": q})

    def edit(self):
        slug = self.rnd.choice(self.slugs)
        r = self.rec.call(self.s, "page_read", "GET", f"/api/pages/{slug}")
        if r is None or r.status_code != 200:
            return
        page = r.json()
        self.rec.call(self.s, "editing", "POST", f"/api/pages/{slug}/editing")
        self.rec.call(self.s, "editors", "GET", f"/api/pages/{slug}/editors")
        content = page["content_md"]
        # 一次編輯打幾段字，每段之後像前端一樣自動存草稿，每 20 秒送一次編輯中心跳
        last_beat = time.time()
        for i in range(self.rnd.randint(2, 6)):
            content += f"\n\n{self.name_} 補充第 {i + 1} 點：{self.rnd.random():.6f}"
            self.think(2, 6)
            self.rec.call(self.s, "draft", "PUT", f"/api/pages/{slug}/draft", json={
                "title": page["title"], "content_md": content, "base_version": page["version"]})
            if time.time() - last_beat >= 20:
                self.rec.call(self.s, "editing", "POST", f"/api/pages/{slug}/editing")
                last_beat = time.time()
        r = self.rec.call(self.s, "page_save", "PUT", f"/api/pages/{slug}", json={
            "content_md": content, "base_version": page["version"]})
        if r is not None and r.status_code == 200:
            self.rec.call(self.s, "draft", "DELETE", f"/api/pages/{slug}/draft")
        self.rec.call(self.s, "editing", "DELETE", f"/api/pages/{slug}/editing")

    def comment(self):
        slug = self.rnd.choice(self.slugs)
        self.rec.call(self.s, "comment", "POST", f"/api/pages/{slug}/comments",
                      json={"content": f"{self.name_} 的留言 {self.rnd.random():.6f}"})

    def upload(self):
        self.uploads += 1
        data = png(hash((self.name_, self.uploads)) & 0xFFFFFFFF)
        self.rec.call(self.s, "upload", "POST", "/api/media/upload",
                      files={"file": (f"{self.name_}-{self.uploads}.png", data, "image/png")})

    def notifications(self):
        self.rec.call(self.s, "notifications", "GET", "/api/notifications")


def sample_memory(samples, deadline, t0):
    while time.time() < deadline:
        try:
            samples.append((round(time.time() - t0), round(memory_mib(), 1)))
        except (ValueError, KeyError, subprocess.SubprocessError):
            pass
        time.sleep(MEMORY_SAMPLE_SECONDS)


def p95(values):
    return round(statistics.quantiles(values, n=20)[18], 1) if len(values) >= 20 else None


def summarize(rec, memory, state, backups, minutes, users):
    by_kind = {}
    for _, kind, status, ms in rec.requests:
        by_kind.setdefault(kind, []).append((status, ms))
    kinds = {k: {"count": len(v), "p50_ms": round(statistics.median(ms for _, ms in v), 1),
                 "p95_ms": p95([ms for _, ms in v]),
                 "status": {str(s): sum(1 for st, _ in v if st == s) for s in sorted({st for st, _ in v})}}
             for k, v in sorted(by_kind.items())}
    server_errors = sum(1 for _, _, s, _ in rec.requests if s >= 500)
    failed = sum(1 for _, _, s, _ in rec.requests if s == 0)
    mem = [m for _, m in memory]
    half = len(mem) // 2
    return {
        "image": IMG, "minutes": minutes, "users": users, "limits": {"memory": "512m", "cpus": 1},
        "requests": len(rec.requests), "server_errors": server_errors, "connection_failures": failed,
        "page_read_p95_ms": kinds.get("page_read", {}).get("p95_ms"),
        "memory_mib": {"min": min(mem), "max": max(mem),
                       "first_half_mean": round(statistics.mean(mem[:half]), 1),
                       "second_half_mean": round(statistics.mean(mem[half:]), 1)} if len(mem) >= 2 else None,
        "container": state, "backups": backups, "by_kind": kinds, "memory_samples": memory,
        "connection_failure_details": rec.failures,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", nargs="?", default="soak-results.json")
    ap.add_argument("--minutes", type=float, default=120)
    ap.add_argument("--users", type=int, default=6)
    args = ap.parse_args()

    start_container()
    try:
        admin = login("admin", ADMIN_PASS)
        names = [f"member{i}" for i in range(1, args.users + 1)]
        slugs = seed(admin, names)
        rec, memory = Recorder(), []
        t0 = rec.started = time.time()
        deadline = t0 + args.minutes * 60
        threads = [User(n, slugs, rec, deadline, i) for i, n in enumerate(names)]
        threads.append(threading.Thread(target=sample_memory, args=(memory, deadline, t0), daemon=True))
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        state = container_state()
        backups = admin.get(f"{BASE}/api/backup/auto").json().get("backups", [])
        result = summarize(rec, memory, state, [b["name"] for b in backups], args.minutes, args.users)
        result["env"] = collect_env(image=IMG)
    finally:
        stop_container()
    with open(args.out, "w") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in result.items() if k not in ("by_kind", "memory_samples", "env")},
                     ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
