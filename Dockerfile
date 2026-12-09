# Single image: the React frontend is built in a Node stage, then copied into
# the Python image and served by FastAPI itself (backend/app/spa.py). No
# nginx — one container, one port.
#
# Build context is the repo root so VERSION (single source of truth) reaches
# both stages. See docker-compose.yml and .github/workflows/ci.yml.

# ── Frontend build ──
# The bundle is platform-independent, so build it once on the runner's native
# arch instead of again under QEMU for every target platform.
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend

# Mirror the repo layout so vite.config.js finds VERSION at ../VERSION.
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ .
COPY VERSION /src/VERSION
RUN npm run build \
 # Pre-compress text assets so the backend can serve .gz without spending
 # CPU per request. Originals stay for clients that don't accept gzip.
 && find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' \
      -o -name '*.svg' -o -name '*.json' -o -name '*.txt' -o -name '*.map' \) \
      -size +1k -exec gzip -9 -k {} +

# ── Runtime ──
FROM python:3.12-slim

WORKDIR /app

# Git backup (services/git_backup.py) pushes with the git CLI.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .
# requirements.txt 以 ../cli 安裝 jw 的套件，後端匯出同步目標時用它的頁面檔格式
COPY cli/ /cli/
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ .
COPY VERSION /app/VERSION
# config.FRONTEND_DIST_DIR defaults to <backend>/static, i.e. /app/static.
COPY --from=frontend /src/frontend/dist /app/static

# Defaults for a plain `docker run -v ./data:/app/data`. docker-compose.yml
# sets these again because its env_file (.env) would otherwise override them
# with the dev paths from .env.example.
#
# RUNNING_IN_DOCKER makes the app refuse to boot with the default SECRET_KEY /
# ADMIN_PASS: the published port is reachable from other hosts even when
# PUBLIC_BASE_URL still says localhost.
ENV DATA_DIR=/app/data \
    DB_PATH=/app/data/just-wiki.db \
    MEDIA_DIR=/app/data/media \
    RUNNING_IN_DOCKER=true

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "__import__('urllib.request',fromlist=['request']).urlopen('http://localhost:8000/api/health',timeout=3).read()" || exit 1
# uvicorn waits for every open response before it stops. Comment streams are
# ended on SIGTERM by the app; the limit covers anything that still lingers.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--timeout-graceful-shutdown", "3"]
