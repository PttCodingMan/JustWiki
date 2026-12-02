"""JustWiki vs Wiki.js 3: footprint, cold start and multilingual search recall.

Usage: python3 run.py [results.json] [--only jw|wj]
Needs Docker; see README.md. Takes a few minutes per stack.
"""
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from clients import JustWiki, WikiJS, load  # noqa: E402
from corpus import QUERIES, build, truth  # noqa: E402

PAGES_PER_LANG = 250
STACKS = [
    ("JustWiki", "jw", JustWiki, "http://localhost:3200", ["jw"]),
    ("Wiki.js 3", "wj", WikiJS, "http://localhost:3100", ["wj-app", "wj-pg"]),
]


def sh(*args):
    return subprocess.run([os.path.join(HERE, "stack.sh"), *args], check=True,
                          capture_output=True, text=True).stdout.strip()


def mem(names):
    """MiB per container, as `docker stats` reports it (page cache excluded)."""
    out = {}
    for n in names:
        r = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{.MemUsage}}", n],
                           capture_output=True, text=True).stdout.split("/")[0].strip()
        out[n] = float(r[:-3]) * {"KiB": 1 / 1024, "MiB": 1, "GiB": 1024}[r[-3:]]
    return out


def proc_rss(name):
    """Sum of VmRSS over every process in the container (shared pages counted twice)."""
    r = subprocess.run(["docker", "exec", name, "sh", "-c",
                        "cat /proc/[0-9]*/status 2>/dev/null | awk '/VmRSS/{s+=$2} END{print s}'"],
                       capture_output=True, text=True).stdout.strip()
    return int(r) / 1024 if r else None


def image_sizes():
    imgs = {
        "jw": os.environ.get("JW_IMG", "ghcr.io/pttcodingman/justwiki:latest"),
        "wj": os.environ.get("WJ_IMG", "ghcr.io/requarks/wiki:3"),
        "pg": os.environ.get("PG_IMG", "postgres:17-alpine"),
    }
    out = {}
    for k, img in imgs.items():
        size = subprocess.run(["docker", "image", "inspect", img, "--format", "{{.Size}}"],
                              capture_output=True, text=True).stdout.strip()
        ver = subprocess.run(["docker", "image", "inspect", img, "--format",
                              '{{index .Config.Labels "org.opencontainers.image.version"}} '
                              '{{index .Config.Labels "org.opencontainers.image.created"}}'],
                             capture_output=True, text=True).stdout.strip()
        out[k] = {"image": img, "unpacked_mb": int(size) / 1e6 if size else None, "label": ver}
    return out


def bench(name, tag, client_cls, url, containers, pages):
    r = {"fresh_start_s": [float(sh(f"up-{tag}")) for _ in range(3)]}
    time.sleep(20)
    r["mem_empty_mib"] = mem(containers)
    client = client_cls(url)
    r["load_s"] = load(client, pages)
    time.sleep(30)
    r["mem_loaded_mib"] = mem(containers)
    search = {}
    for lang, queries in QUERIES.items():
        for q, kind in queries:
            t = time.perf_counter()
            ids, _ = client.search(q)
            ms = (time.perf_counter() - t) * 1000
            keys = client.keys(ids)
            got = {k for k in keys if k}  # results outside the corpus (seeded pages) don't count
            want = truth(pages, q, lang)
            hit = got & want
            search[f"{lang}|{q}"] = dict(
                kind=kind, want=len(want), returned=len(got), outside=sum(1 for k in keys if not k),
                hit=len(hit), recall=len(hit) / len(want) if want else None,
                precision=len(hit) / len(got) if got else None, ms=round(ms, 1),
                ranks=[i + 1 for i, k in enumerate(k for k in keys if k) if k in want])
    r["search"] = search
    time.sleep(10)
    r["mem_after_search_mib"] = mem(containers)
    r["proc_rss_mib"] = {n: proc_rss(n) for n in containers}
    r["restart_s"] = [float(sh(f"restart-{tag}")) for _ in range(3)]
    sh(f"down-{tag}")
    return r


def main():
    args = sys.argv[1:]
    only = None
    if "--only" in args:
        i = args.index("--only")
        only = args[i + 1]
        del args[i:i + 2]
    out = args[0] if args else os.path.join(HERE, "results.json")
    pages = build(PAGES_PER_LANG)
    res = {"pages": len(pages), "images": image_sizes()}
    for name, tag, cls, url, conts in STACKS:
        if only and tag != only:
            continue
        res[name] = bench(name, tag, cls, url, conts, pages)
        print(name, "done", file=sys.stderr)
    with open(out, "w") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print(out)


if __name__ == "__main__":
    main()
