#!/bin/bash
# 對目前的 commit 跑壓力測試，存成一份基準（make bench-baseline 呼叫，前端要先 build）。
# 用法：docs/bench/baseline.sh [輸出資料夾]
# 預設輸出到 docs/bench/baselines/<日期>-<版本>-<commit>/stress.json。
# 長時間測試和流暢度要另外跑（soak 要 docker、流暢度要有螢幕），結果放進同一個資料夾。
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO"

# 基準要對得回某個 commit；有沒 commit 的改動就量不出那個 commit 的數字（env.py 也會記成 dirty）
if ! git diff --quiet HEAD; then
  echo "有沒 commit 的改動，先 commit 或 stash 再量基準" >&2
  exit 1
fi

OUT_DIR="${1:-docs/bench/baselines/$(date +%F)-$(tr -d '[:space:]' < VERSION)-$(git rev-parse --short HEAD)}"
PORT="${BENCH_PORT:-8790}"
# 伺服器綁 1 顆 CPU 模擬小主機；用最後一顆，壓測的用戶端跑在其他核心上
CPU="${BENCH_CPU:-$(( $(nproc) - 1 ))}"
DATA="$(mktemp -d)"
mkdir -p "$OUT_DIR"

docs/bench/stress_server.sh "$DATA" "$PORT" "$CPU" &
SERVER=$!
# set -e 在 trap 裡也有效：wait 收到被 kill 的 143 會變成整個腳本的離開碼
trap 'kill "$SERVER" 2>/dev/null; wait "$SERVER" 2>/dev/null || true; rm -rf "$DATA"' EXIT

for _ in $(seq 60); do
  curl -sf "http://localhost:$PORT/api/health" > /dev/null && break
  sleep 1
done
curl -sf "http://localhost:$PORT/api/health" > /dev/null || { echo "伺服器 60 秒內沒起來" >&2; exit 1; }

backend/.venv/bin/python docs/bench/stress.py "http://localhost:$PORT" "$SERVER" "$OUT_DIR/stress.json" \
  --db "$DATA/just-wiki.db" --levels 5,10,25,50,100,200,400
echo "基準寫在 $OUT_DIR"
