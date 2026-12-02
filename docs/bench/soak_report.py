"""Summarise soak.py results as Markdown.

Usage: python3 soak_report.py soak-results.json
"""
import json
import statistics
import sys

# Pass/fail limits from the 1.0 acceptance criteria (issue #73).
PAGE_READ_P95_MS = 500
# "Not continuously rising": the trend over the second half of the run,
# after caches and the first backups have warmed up.
MAX_SECOND_HALF_GROWTH_MIB_PER_HOUR = 5


def slope_per_hour(samples):
    xs = [t / 3600 for t, _ in samples]
    ys = [m for _, m in samples]
    mx, my = statistics.mean(xs), statistics.mean(ys)
    den = sum((x - mx) ** 2 for x in xs)
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den if den else 0.0


def main(path):
    r = json.load(open(path))
    mem = r["memory_samples"]
    second_half = mem[len(mem) // 2:]
    growth = slope_per_hour(second_half)
    p95 = r["page_read_p95_ms"]
    c = r["container"]
    checks = [
        ("No OOM kill or restart", not c["oom_killed"] and c["restarts"] == 0 and c["status"] == "running",
         f"status {c['status']}, OOM killed {c['oom_killed']}, restarts {c['restarts']}"),
        ("No 5xx responses", r["server_errors"] == 0,
         f"{r['server_errors']} of {r['requests']} requests ({r['connection_failures']} connection failures)"),
        (f"Page read p95 under {PAGE_READ_P95_MS} ms", p95 is not None and p95 < PAGE_READ_P95_MS, f"{p95} ms"),
        ("Memory not rising", growth <= MAX_SECOND_HALF_GROWTH_MIB_PER_HOUR,
         f"{growth:+.1f} MiB/h over the second half (limit {MAX_SECOND_HALF_GROWTH_MIB_PER_HOUR})"),
    ]
    out = [f"Image `{r['image']}`, {r['limits']['memory']} memory, {r['limits']['cpus']} CPU, "
           f"{r['minutes']:g} minutes, {r['users']} simulated users, {r['requests']} requests. "
           f"Scheduled backups written: {len(r['backups'])}.", "",
           "| Check | Result | Measured |", "|---|---|---|"]
    out += [f"| {name} | {'pass' if ok else 'FAIL'} | {detail} |" for name, ok, detail in checks]

    out += ["", "Memory (MiB, `docker stats`) every 10 minutes:", "", "| Minute | MiB |", "|---|---|"]
    step = max(1, 600 // max(1, (mem[1][0] - mem[0][0]) if len(mem) > 1 else 600))
    for t, m in mem[::step]:
        out.append(f"| {t // 60} | {m} |")
    mm = r["memory_mib"]
    out += ["", f"Min {mm['min']}, max {mm['max']}, first-half mean {mm['first_half_mean']}, "
            f"second-half mean {mm['second_half_mean']}.", "",
            "| Request | Count | p50 ms | p95 ms | Statuses |", "|---|---|---|---|---|"]
    for kind, k in r["by_kind"].items():
        statuses = ", ".join(f"{s}: {n}" for s, n in k["status"].items())
        out.append(f"| {kind} | {k['count']} | {k['p50_ms']} | {k['p95_ms']} | {statuses} |")
    if r.get("connection_failure_details"):
        out += ["", "Requests that got no response:", ""]
        out += [f"- minute {t // 60}, {kind}: `{exc}`" for t, kind, exc in r["connection_failure_details"]]
    print("\n".join(out))
    return all(ok for _, ok, _ in checks)


if __name__ == "__main__":
    sys.exit(0 if main(sys.argv[1]) else 1)
