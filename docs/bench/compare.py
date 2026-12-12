"""比對兩次基準測試，列出變慢或出錯的地方。

用法：
  python3 compare.py BASE NEW [--force]

BASE、NEW 可以是：
  - 一個結果檔：stress.py、soak.py、流暢度測試（frontend/e2e/bench）或 backend/scripts/bench.py
    輸出的 JSON
  - 一個基準資料夾（docs/bench/baselines/<名稱>/），裡面每個認得的 JSON 檔
    同一種結果、同樣頁數的兩邊都有才比

輸出 Markdown；有任何一項退步就以 1 結束。兩邊的機器（CPU、核心數、記憶體）或測試條件不同，
數字不能比，以 2 結束；確定要比的話加 --force。舊的結果沒有 env 區塊，只會提醒，照樣比。
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from soak_report import slope_per_hour  # noqa: E402

# 壓力測試的門檻在 2026-12-11 用同一個 commit 連跑 3 次驗過：100 人以內波動 5% 以內，200、400 人時
# 延遲差到 10%、每秒請求數差到 6%，都在門檻內，兩兩互比沒有誤判。長時間測試的門檻還沒驗過，仍是估計
LATENCY_SLOWER = 0.15      # p95 慢 15% 以上
LATENCY_FLOOR_MS = 5       # 而且至少慢 5 ms：幾 ms 的請求差 1 ms 就超過 15%，那是雜訊
RPS_LOWER = 0.10           # 每秒請求數少 10% 以上
MEMORY_TREND_MIB_H = 5     # 長時間測試後半段記憶體每小時上升超過 5 MiB

# 流暢度的門檻在 2026-12-12 用同一個 commit 在 MacBook Air（M3）連跑 3 次驗過：同一情境、同一降速的
# 中位數，掉幀比例最多差 4.2 個百分點；最長一幀常在 16.7 和 33.3 ms 之間跳一個 vsync，超過 50 ms 的
# 最多差 12.5%；INP 超過 100 ms 的最多差 18%
DROPPED_POINTS = 5         # 掉幀比例增加 5 個百分點以上
FRAME_SLOWER = 0.20        # 最長一幀慢 20% 以上
FRAME_FLOOR_MS = 50        # 而且超過 50 ms（60 Hz 下連掉三幀）
INP_SLOWER = 0.30
INP_FLOOR_MS = 100

# backend/scripts/bench.py 的門檻，2026-12-12 在同一台 MacBook Air 用 3000 頁連跑 5 次、10000 頁連跑 3 次驗過：
# p95 兩兩最多差 27%（並行 10 個連線，排隊的時間跟著抖），每秒請求數最多差 13%，重啟最多差 3%
BENCH_LATENCY_SLOWER = 0.30
BENCH_LATENCY_FLOOR_MS = 5
BENCH_RPS_LOWER = 0.20
RESTART_SLOWER = 0.15


def kind_of(data):
    if "stages" in data and "contention" in data:
        return "stress"
    if "memory_samples" in data:
        return "soak"
    if data.get("kind") in ("smoothness", "latency"):
        return data["kind"]
    return None


def key_of(data):
    """同一種結果在不同頁數下量的數字不能互比，頁數也是比對的鍵。"""
    return kind_of(data), (data.get("env") or {}).get("pages")


def load_side(path):
    if os.path.isdir(path):
        out = {}
        for name in sorted(os.listdir(path)):
            if not name.endswith(".json"):
                continue
            with open(os.path.join(path, name)) as f:
                data = json.load(f)
            key = key_of(data)
            if key[0] is None:
                continue
            if key in out:
                sys.exit(f"{path}: 有兩個檔案都是 {key[0]}（{key[1]} 頁）的結果")
            out[key] = data
        return out
    with open(path) as f:
        data = json.load(f)
    key = key_of(data)
    if key[0] is None:
        sys.exit(f"{path}: 認不出是哪一種結果")
    return {key: data}


def comparable(kind, base, new):
    """兩次的環境對不上就回傳原因；沒有 env 的舊結果回傳 None 並提醒。"""
    a, b = base.get("env"), new.get("env")
    if not a or not b:
        return None, "其中一邊沒有環境資訊（舊的結果），無法確認是同一台機器"
    keys = [("host", "cpu"), ("host", "logical_cpus"), ("host", "memory_gib"), ("host", "arch")]
    if kind == "stress":
        keys.append(("server", "cpu_count"))  # 綁幾顆 CPU；綁哪一顆不影響
    if kind == "smoothness":
        keys += [("browser", "channel"), ("browser", "version"), ("viewport",), ("device_scale_factor",),
                 ("headless",)]
    if kind == "latency":
        keys += [("python",), ("requests",), ("concurrency",)]
    diffs = []
    for path in keys:
        va, vb = a, b
        for k in path:
            va = va.get(k) if isinstance(va, dict) else None
            vb = vb.get(k) if isinstance(vb, dict) else None
        if va != vb:
            diffs.append(f"{'.'.join(path)}：{va} → {vb}")
    return diffs, None


def pct(a, b):
    return (b - a) / a if a else 0.0


def fmt_change(a, b, unit=""):
    if a is None or b is None:
        return f"{a} → {b}"
    return f"{round(a, 1)}{unit} → {round(b, 1)}{unit}（{pct(a, b):+.0%}）"


def slower(a, b, ratio, floor):
    return a is not None and b is not None and b - a > floor and pct(a, b) > ratio


def compare_stress(base, new):
    rows, bad = [], 0
    for stage in base["stages"]:
        if stage not in new["stages"]:
            rows.append((stage, "只有基準有這一級", "", ""))
            continue
        s0, s1 = base["stages"][stage], new["stages"][stage]
        r0 = s0["by_kind"].get("page_read", {}).get("p95_ms")
        r1 = s1["by_kind"].get("page_read", {}).get("p95_ms")
        checks = [
            ("頁面讀取 p95", fmt_change(r0, r1, " ms"), slower(r0, r1, LATENCY_SLOWER, LATENCY_FLOOR_MS)),
            ("全部 p95", fmt_change(s0["p95_ms"], s1["p95_ms"], " ms"),
             slower(s0["p95_ms"], s1["p95_ms"], LATENCY_SLOWER, LATENCY_FLOOR_MS)),
            ("每秒請求數", fmt_change(s0["rps"], s1["rps"]), pct(s0["rps"], s1["rps"]) < -RPS_LOWER),
            ("5xx／沒拿到回應", f"{s0['server_errors']}/{s0['connection_failures']} → "
                             f"{s1['server_errors']}/{s1['connection_failures']}",
             s1["server_errors"] + s1["connection_failures"] > s0["server_errors"] + s0["connection_failures"]),
            ("非預期 4xx", f"{s0['unexpected_4xx']} → {s1['unexpected_4xx']}", s1["unexpected_4xx"] > s0["unexpected_4xx"]),
        ]
        for name, change, regressed in checks:
            rows.append((stage, name, change, "退步" if regressed else ""))
            bad += regressed
    for c in new.get("contention", []):
        rows.append((f"同時存檔 {c['writers']} 人", "只有 1 筆成功", "通過" if c["pass"] else "失敗",
                     "" if c["pass"] else "退步"))
        bad += not c["pass"]
    ok = new.get("integrity_check") in (None, "ok")
    rows.append(("跑完後", "integrity_check", f"{base.get('integrity_check')} → {new.get('integrity_check')}",
                 "" if ok else "退步"))
    bad += not ok
    r0, r1 = base.get("rss_mib", {}), new.get("rss_mib", {})
    for stage in r1:
        if stage in r0:
            rows.append((stage, "RSS 最高", fmt_change(r0[stage]["max"], r1[stage]["max"], " MiB"), ""))
    return rows, bad


def compare_soak(base, new):
    rows, bad = [], 0
    trend = [slope_per_hour(r["memory_samples"][len(r["memory_samples"]) // 2:]) for r in (base, new)]
    c0, c1 = base["container"], new["container"]
    checks = [
        ("頁面讀取 p95", fmt_change(base["page_read_p95_ms"], new["page_read_p95_ms"], " ms"),
         slower(base["page_read_p95_ms"], new["page_read_p95_ms"], LATENCY_SLOWER, LATENCY_FLOOR_MS)),
        ("5xx", f"{base['server_errors']} → {new['server_errors']}", new["server_errors"] > base["server_errors"]),
        ("沒拿到回應", f"{base['connection_failures']} → {new['connection_failures']}",
         new["connection_failures"] > base["connection_failures"]),
        ("OOM／重啟", f"{c0['oom_killed']}/{c0['restarts']} → {c1['oom_killed']}/{c1['restarts']}",
         c1["oom_killed"] or c1["restarts"] > 0),
        ("後半段記憶體趨勢", f"{trend[0]:+.1f} → {trend[1]:+.1f} MiB/h", trend[1] > MEMORY_TREND_MIB_H),
        ("記憶體最高", fmt_change(base["memory_mib"]["max"], new["memory_mib"]["max"], " MiB"), False),
    ]
    for name, change, regressed in checks:
        rows.append(("2 小時", name, change, "退步" if regressed else ""))
        bad += bool(regressed)
    return rows, bad


def compare_smoothness(base, new):
    rows, bad = [], 0
    old = {(s["scenario"], s["cpu_throttle"]): s for s in base["scenarios"]}
    for s in new["scenarios"]:
        key = (s["scenario"], s["cpu_throttle"])
        label = f"{s['scenario']}（CPU {s['cpu_throttle']}×）"
        if key not in old:
            rows.append((label, "基準沒有這個情境", "", ""))
            continue
        a, b = old[key]["median"], s["median"]
        checks = []
        if a.get("dropped_pct") is not None and b.get("dropped_pct") is not None:
            checks.append(("掉幀比例", f"{a['dropped_pct']}% → {b['dropped_pct']}%",
                           b["dropped_pct"] - a["dropped_pct"] > DROPPED_POINTS))
        checks.append(("最長一幀", fmt_change(a.get("longest_frame_ms"), b.get("longest_frame_ms"), " ms"),
                       slower(a.get("longest_frame_ms"), b.get("longest_frame_ms"), FRAME_SLOWER, 0)
                       and b["longest_frame_ms"] > FRAME_FLOOR_MS))
        checks.append(("超過 33 ms 的幀", f"{a.get('frames_over_33ms')} → {b.get('frames_over_33ms')}", False))
        checks.append(("long animation frame 總阻塞", fmt_change(a.get("loaf_blocking_ms"), b.get("loaf_blocking_ms"), " ms"),
                       False))
        if a.get("inp_ms") is not None or b.get("inp_ms") is not None:
            checks.append(("INP", fmt_change(a.get("inp_ms"), b.get("inp_ms"), " ms"),
                           slower(a.get("inp_ms"), b.get("inp_ms"), INP_SLOWER, 0)
                           and (b.get("inp_ms") or 0) > INP_FLOOR_MS))
        for name, change, regressed in checks:
            rows.append((label, name, change, "退步" if regressed else ""))
            bad += bool(regressed)
    return rows, bad


def compare_latency(base, new):
    rows, bad = [], 0
    for name, b in new["scenarios"].items():
        a = base["scenarios"].get(name)
        if a is None:
            rows.append((name, "基準沒有這個情境", "", ""))
            continue
        checks = [
            ("p95", fmt_change(a["p95_ms"], b["p95_ms"], " ms"),
             slower(a["p95_ms"], b["p95_ms"], BENCH_LATENCY_SLOWER, BENCH_LATENCY_FLOOR_MS)),
            ("每秒請求數", fmt_change(a["rps"], b["rps"]), pct(a["rps"], b["rps"]) < -BENCH_RPS_LOWER),
        ]
        for metric, change, regressed in checks:
            rows.append((name, metric, change, "退步" if regressed else ""))
            bad += regressed
    r0, r1 = base["restart_s"]["median"], new["restart_s"]["median"]
    regressed = slower(r0, r1, RESTART_SLOWER, 0)
    rows.append(("重啟（已有資料）", "中位數", fmt_change(r0, r1, " 秒"), "退步" if regressed else ""))
    bad += regressed
    rows.append(("資料庫", "大小", fmt_change(base["db_mib"], new["db_mib"], " MiB"), ""))
    rows.append(("伺服器", "RSS 最高", fmt_change(base["rss_mib"]["max"], new["rss_mib"]["max"], " MiB"), ""))
    return rows, bad


COMPARERS = {"stress": ("壓力測試", compare_stress), "soak": ("長時間測試", compare_soak),
             "smoothness": ("流暢度", compare_smoothness), "latency": ("API 延遲", compare_latency)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("base")
    ap.add_argument("new")
    ap.add_argument("--force", action="store_true", help="環境不同也照樣比")
    args = ap.parse_args()

    base, new = load_side(args.base), load_side(args.new)
    order = list(COMPARERS)
    keys = sorted((k for k in base if k in new), key=lambda k: (order.index(k[0]), k[1] or 0))
    if not keys:
        print("兩邊沒有同一種結果可以比", file=sys.stderr)
        sys.exit(2)

    out, total_bad, mismatch = [f"# 基準比對\n\n基準：`{args.base}`\n\n新結果：`{args.new}`\n"], 0, False
    for key in keys:
        kind, pages = key
        title, fn = COMPARERS[kind]
        out.append(f"\n## {title}{f'（{pages} 頁）' if pages else ''}\n\n")
        diffs, warning = comparable(kind, base[key], new[key])
        if warning:
            out.append(f"> 注意：{warning}。\n")
        if diffs:
            out.append("> 環境不同，數字不能直接比：\n" + "".join(f">\n> - {d}\n" for d in diffs))
            if not args.force:
                mismatch = True
                continue
        rows, bad = fn(base[key], new[key])
        total_bad += bad
        out.append("\n| 項目 | 指標 | 基準 → 新結果 | |\n| --- | --- | --- | --- |\n")
        out.extend(f"| {a} | {b} | {c} | {d} |\n" for a, b, c, d in rows)
        out.append(f"\n{'沒有退步' if not bad else f'{bad} 項退步'}。\n")
    print("".join(out))
    if mismatch:
        sys.exit(2)
    sys.exit(1 if total_bad else 0)


if __name__ == "__main__":
    main()
