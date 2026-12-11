# Recipes use `source`, which dash (/bin/sh on Debian/Ubuntu) lacks.
SHELL := /bin/bash

.PHONY: dev dev-backend dev-frontend build backup clean test test-backend test-frontend test-e2e bench-smooth bench-compare coverage coverage-backend coverage-frontend lint

dev:
	@echo "Starting backend and frontend..."
	@make dev-backend &
	@make dev-frontend

dev-backend:
	source backend/.venv/bin/activate && PYTHON_GIL=1 uvicorn app.main:app --reload --reload-dir backend --port 8000 --app-dir backend --timeout-graceful-shutdown 3

dev-frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

backup:
	@mkdir -p backup
	@set -e; \
	if [ ! -f backend/data/just-wiki.db ]; then \
		echo "Error: backend/data/just-wiki.db not found"; exit 1; \
	fi; \
	TS=$$(date +%Y%m%d_%H%M%S); \
	STAGE=backup/.stage-$$TS; \
	mkdir -p $$STAGE; \
	sqlite3 backend/data/just-wiki.db ".backup $$STAGE/just-wiki.db"; \
	if [ -d backend/data/media ]; then cp -R backend/data/media $$STAGE/media; else mkdir $$STAGE/media; fi; \
	tar czf backup/just-wiki-$$TS.tar.gz -C $$STAGE .; \
	rm -rf $$STAGE; \
	echo "Backup complete: backup/just-wiki-$$TS.tar.gz"

clean:
	rm -f backend/data/just-wiki.db backend/data/just-wiki.db-wal backend/data/just-wiki.db-shm
	rm -rf backend/data/media/*
	rm -rf frontend/dist
	@echo "Cleaned"

test: test-backend test-frontend

test-backend:
	cd backend && source .venv/bin/activate && python -m pytest

test-frontend:
	cd frontend && npm test

# 瀏覽器測試跑在建置好的前端上（後端直接提供 dist/），要先 build
test-e2e:
	cd frontend && npm run build && npm run test:e2e

# 發版前跑：連同標了 @full 的慢測試（每個主題、每種寬度的版面比對）一起跑
test-e2e-full:
	cd frontend && npm run build && npm run test:e2e:full

# 流暢度基準（frontend/e2e/bench）：開視窗跑系統的 Chrome，結果在 frontend/test-results/bench/
# 沒有螢幕的機器加 BENCH_HEADLESS=1；BENCH_RUNS、BENCH_THROTTLES 可以調次數和降速倍數
bench-smooth:
	cd frontend && npm run build && npm run bench:smooth

# 對目前的 commit 跑壓力測試，存進 docs/bench/baselines/<日期>-<版本>-<commit>/（發版前跑，見 docs/bench/README.md）
bench-baseline:
	cd frontend && npm run build
	docs/bench/baseline.sh

# 比對兩次基準：make bench-compare BASE=docs/bench/baselines/<名稱> NEW=frontend/test-results/bench/smoothness.json
bench-compare:
	python3 docs/bench/compare.py "$(BASE)" "$(NEW)"

coverage: coverage-backend coverage-frontend

coverage-backend:
	cd backend && source .venv/bin/activate && python -m pytest --cov=app --cov-report=term-missing:skip-covered --cov-report=html:htmlcov

coverage-frontend:
	cd frontend && npx vitest run --coverage --coverage.include='src/**' --coverage.reporter=text-summary --coverage.reporter=html

lint:
	cd frontend && npm run lint

docker-up:
	docker-compose up -d

docker-down:
	docker-compose down

setup:
	@echo "Setting up backend..."
	cd backend && uv venv && source .venv/bin/activate && uv pip install -r requirements.txt -r requirements-dev.txt
	@echo "Setting up frontend..."
	cd frontend && npm install && npm install -D vitest jsdom @testing-library/react @testing-library/jest-dom @testing-library/dom
	@echo "Creating .env..."
	cp -n .env.example .env || true
	@echo "Done! Run 'make dev' to start."
