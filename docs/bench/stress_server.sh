#!/bin/bash
# 用目前的原始碼起一個和 image 相同設定的單一 worker 實例（前端要先 make build）。
# 資料放在 $1（會先清空），port $2，綁在 CPU $3，模擬只有 1 顆 CPU 的小主機。
set -e
DATA="$1"; PORT="$2"; CPU="$3"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
rm -rf "$DATA"; mkdir -p "$DATA"
cd "$REPO/backend"
DATA_DIR="$DATA" DB_PATH="$DATA/just-wiki.db" MEDIA_DIR="$DATA/media" \
FRONTEND_DIST_DIR="$REPO/frontend/dist" \
SECRET_KEY=stress-secret-key-0123456789abcdefghijklmnop ADMIN_PASS=Stress-Admin-Pass-123 \
PUBLIC_BASE_URL="http://localhost:$PORT" ALLOWED_ORIGINS="http://localhost:$PORT" TRUST_PROXY=true \
exec taskset -c "$CPU" .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$PORT" --timeout-graceful-shutdown 3 --log-level warning
