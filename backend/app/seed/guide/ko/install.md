# 설치와 배포

JustWiki는 하나의 Docker 이미지입니다. 웹 화면과 API를 같은 컨테이너가 제공하고, 모든 데이터는 마운트한 `data` 폴더에 저장됩니다.

## 준비 사항

- **Docker**: Compose로 배포한다면 Docker Compose도 필요합니다
- **CPU 아키텍처**: 이미지는 `linux/amd64`와 `linux/arm64`용으로 배포되며, Docker가 맞는 쪽을 자동으로 고릅니다
  - `amd64`: 일반적인 Intel·AMD 서버와 컴퓨터
  - `arm64`: 라즈베리 파이 4·5(64비트 OS 필요), ARM 클라우드 서버, Apple Silicon Mac(Docker Desktop 사용)
  - 32비트 ARM 시스템은 지원하지 않습니다
- **하드웨어**: vCPU 1개와 메모리 512 MB면 충분합니다

## 설정 파일 준비

폴더를 하나 만듭니다. 아래 파일과 위키의 모든 데이터가 이 안에 저장됩니다.

```bash
mkdir justwiki && cd justwiki
```

그 안에 `.env` 파일을 만듭니다.

```bash
SECRET_KEY=<무작위 문자열>
ADMIN_PASS=<강력한 비밀번호>
PUBLIC_BASE_URL=http://localhost:3000
```

`SECRET_KEY`는 로그인 세션 서명에 쓰이며, `openssl rand -hex 32`로 만들 수 있습니다. 처음 시작할 때 `admin`이라는 이름과 `ADMIN_PASS` 비밀번호로 관리자 계정이 만들어집니다.

:::info
`SECRET_KEY`가 기본값이거나 관리자 비밀번호가 아직 `admin`이면 JustWiki가 시작을 거부하고, 그 이유를 컨테이너 로그에 남깁니다.
:::

## Docker Compose로 실행

같은 폴더에 `docker-compose.yml`을 만듭니다.

```yaml
services:
  justwiki:
    image: ghcr.io/pttcodingman/justwiki:latest
    ports:
      - "3000:8000"
    volumes:
      - ./data:/app/data
    env_file: .env
    restart: unless-stopped
```

실행합니다.

```bash
docker compose up -d
```

<http://localhost:3000>을 열고 `admin`과 설정한 `ADMIN_PASS`로 로그인합니다. 화면이 보이지 않으면 `docker compose logs justwiki`로 원인을 확인하세요.

## docker run으로 실행

Compose 없이도 같은 `.env`로 컨테이너를 바로 실행할 수 있습니다.

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data --env-file .env \
  ghcr.io/pttcodingman/justwiki:latest
```

로그는 `docker logs justwiki`로 볼 수 있습니다.

## 업그레이드

데이터베이스 구조는 시작할 때 자동으로 업그레이드되며, 직접 할 일은 없습니다. 마이그레이션할 것이 있으면 먼저 백업 폴더(기본값 `data/backups/`)에 `just-wiki-before-<새 버전>-<시각>.zip`을 남긴 뒤 업그레이드합니다. [[admin|관리자 가이드]]의 "백업 및 복원"을 참고하세요.

Compose를 쓰는 경우:

```bash
docker compose pull
docker compose up -d
```

docker run을 쓰는 경우에는 새 이미지를 받고 기존 컨테이너를 지운 뒤, 처음 쓴 명령으로 다시 실행합니다. 데이터는 `data`에 있으므로 영향을 받지 않습니다.

```bash
docker pull ghcr.io/pttcodingman/justwiki:latest
docker rm -f justwiki
```

### 이전 버전으로 돌아가기

다운그레이드는 지원하지 않습니다. 새 버전이 업그레이드한 데이터베이스는 이전 버전이 읽지 못합니다. 업그레이드 전에 남은 백업으로 복원하세요:

1. 중지: `docker compose down`
2. `docker-compose.yml`의 `image`를 원래 버전으로 되돌립니다. 예: `ghcr.io/pttcodingman/justwiki:0.1.11`
3. `data/`의 `just-wiki.db`, `just-wiki.db-wal`, `just-wiki.db-shm`과 `media/`를 다른 곳으로 옮기고 백업을 풉니다: `unzip data/backups/just-wiki-before-….zip -d data/`
4. 시작: `docker compose up -d`

업그레이드 후에 추가하거나 바꾼 데이터는 이 백업에 없습니다.

## 데이터와 백업

모든 데이터는 `data` 폴더에 있습니다.

| 경로 | 내용 |
|------|------|
| `data/just-wiki.db` | SQLite 데이터베이스. 옆에 `-wal`, `-shm` 파일이 있을 수 있습니다 |
| `data/media/` | 업로드한 이미지와 파일 |
| `data/backups/` | 자동 백업(기본 위치, 관리 페이지에서 변경 가능) |

컨테이너를 멈추고 `data` 폴더를 통째로 복사하면 완전한 백업이 됩니다. 새 컴퓨터로 옮길 때는 `.env`, `docker-compose.yml`, `data`를 옮겨 놓고 실행하면 됩니다. 웹 화면의 **관리 → 백업 및 복원**에서도 백업을 내려받고 복원할 수 있습니다. 자세한 내용은 [[admin|관리자 가이드]]를 참고하세요.

## 도메인으로 공개하기

:::warning
다른 컴퓨터나 도메인으로 접속하려면 세 가지를 더 해야 합니다.

1. **HTTPS 사용**: 앞단에 TLS 리버스 프록시(Caddy, Traefik, nginx 등)를 두세요. 그렇지 않으면 로그인 쿠키가 평문으로 전송됩니다
2. **공개 URL 설정**: `.env`의 `PUBLIC_BASE_URL`을 공개 URL로 바꾸고, 같은 URL을 `ALLOWED_ORIGINS`에 추가하세요. 추가하지 않으면 편집, 댓글 같은 쓰기 요청이 거부됩니다
3. **프록시 신뢰**: `.env`에 `TRUST_PROXY=true`를 추가해 로그인 속도 제한이 방문자의 실제 IP를 기준으로 동작하게 하세요
:::

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
```

`.env`를 바꾼 뒤에는 `docker compose up -d`를 다시 실행해야(또는 컨테이너를 지우고 `docker run`을 다시 해야) 적용됩니다. SSO, LDAP 등 다른 설정은 [[admin|관리자 가이드]]를 참고하세요.
