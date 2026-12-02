#!/usr/bin/env bash
# Usage: stack.sh up-jw|up-wj|down-jw|down-wj|restart-jw|restart-wj
# Prints seconds from `docker run`/`docker start` until the app answers.
set -euo pipefail
PASS=Bench-Pass-123
JW_IMG=${JW_IMG:-ghcr.io/pttcodingman/justwiki:latest}
WJ_IMG=${WJ_IMG:-ghcr.io/requarks/wiki:3}
PG_IMG=${PG_IMG:-postgres:17-alpine}

now() { date +%s.%N; }
wait_url() {  # url start
  for _ in $(seq 1 1500); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "$1")" = 200 ] && { echo "$(now) - $2" | bc; return; }
    sleep 0.1
  done
  echo TIMEOUT; return 1
}

case "$1" in
  up-jw)
    docker rm -f jw >/dev/null 2>&1 || true; docker volume rm -f jw-data >/dev/null
    t=$(now)
    docker run -d --name jw -p 3200:8000 -v jw-data:/app/data ${JW_EXTRA:-} \
      -e SECRET_KEY=bench-secret-key-0123456789abcdefghij -e ADMIN_PASS=$PASS \
      -e PUBLIC_BASE_URL=http://localhost:3200 -e ALLOWED_ORIGINS=http://localhost:3200 $JW_IMG >/dev/null
    wait_url http://localhost:3200/api/health "$t" ;;
  restart-jw)
    docker stop jw >/dev/null; t=$(now); docker start jw >/dev/null
    wait_url http://localhost:3200/api/health "$t" ;;
  down-jw) docker rm -f jw >/dev/null; docker volume rm -f jw-data >/dev/null ;;
  up-wj)
    docker rm -f wj-app wj-pg >/dev/null 2>&1 || true; docker volume rm -f wj-pg-data >/dev/null
    docker network create bench >/dev/null 2>&1 || true
    t=$(now)
    docker run -d --name wj-pg --network bench -v wj-pg-data:/var/lib/postgresql/data \
      -e POSTGRES_USER=wiki -e POSTGRES_PASSWORD=wikipw -e POSTGRES_DB=wiki $PG_IMG >/dev/null
    docker run -d --name wj-app --network bench -p 3100:3000 --restart unless-stopped \
      -e DB_HOST=wj-pg -e DB_USER=wiki -e DB_PASS=wikipw -e DB_NAME=wiki \
      -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASS=$PASS $WJ_IMG >/dev/null
    wait_url http://localhost:3100/_api/bootstrap "$t" ;;
  restart-wj)
    docker stop wj-app wj-pg >/dev/null; t=$(now); docker start wj-pg wj-app >/dev/null
    wait_url http://localhost:3100/_api/bootstrap "$t" ;;
  down-wj) docker rm -f wj-app wj-pg >/dev/null; docker volume rm -f wj-pg-data >/dev/null ;;
esac
