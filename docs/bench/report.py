"""Print a summary of a run.py results file. Usage: python3 report.py [results.json]"""
import json
import os
import statistics as st
import sys

path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "results.json")
r = json.load(open(path))
print(f"pages: {r.get('pages')}")
for k, v in r.get("images", {}).items():
    print(f"image {k}: {v['image']} ({v['label']}) unpacked {v['unpacked_mb']:.0f} MB")
for name, d in r.items():
    if not isinstance(d, dict) or "search" not in d:
        continue
    print(f"\n== {name}")
    for k in ("fresh_start_s", "restart_s"):
        print(f"  {k}: {[round(x, 2) for x in d[k]]} median {st.median(d[k]):.2f}")
    for k in ("mem_empty_mib", "mem_loaded_mib", "mem_after_search_mib", "proc_rss_mib"):
        v = d[k]
        print(f"  {k}: { {a: round(b, 1) for a, b in v.items()} } total {sum(v.values()):.1f}")
    print(f"  load_s: {d['load_s']:.1f}")
    by = {}
    for key, s in d["search"].items():
        lang, q = key.split("|")
        by.setdefault(lang, []).append(s)
        fmt = lambda x: "-" if x is None else f"{x:.2f}"  # noqa: E731
        print(f"   {lang} {q:<22} want={s['want']:>3} got={s['returned']:>3} hit={s['hit']:>3} "
              f"R={fmt(s['recall'])} P={fmt(s['precision'])} {s['ms']}ms")
    for lang, ss in by.items():
        want = sum(s["want"] for s in ss)
        hit = sum(s["hit"] for s in ss)
        got = sum(s["returned"] for s in ss)
        print(f"  [{lang}] recall {hit}/{want} = {hit / want:.0%}  "
              f"precision {hit}/{got} = {(hit / got if got else 0):.0%}")
