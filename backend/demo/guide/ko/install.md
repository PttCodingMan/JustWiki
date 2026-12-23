# 설치와 배포

JustWiki는 하나의 Docker 이미지입니다. 웹 화면과 API를 같은 컨테이너가 제공하고, 모든 데이터는 마운트한 `data` 폴더에 저장됩니다.

## 준비 사항

- **Docker**: Compose로 배포한다면 Docker Compose도 필요합니다
- **CPU 아키텍처**: 이미지는 `linux/amd64`와 `linux/arm64`용으로 배포되며, Docker가 맞는 쪽을 자동으로 고릅니다
  - `amd64`: 일반적인 Intel·AMD 서버와 컴퓨터
  - `arm64`: 라즈베리 파이 4·5(64비트 OS 필요), ARM 클라우드 서버, Apple Silicon Mac(Docker Desktop 사용)
  - 32비트 ARM 시스템은 지원하지 않습니다
- **하드웨어**: vCPU 1개와 메모리 512 MB면 충분합니다

### 이 사양에서 측정한 결과

1.5.0을 출시하기 전에 CPU 1개, 메모리 512 MB로 제한한 컨테이너에서 2시간 동안 계속 실행했습니다. 위키는 300페이지이고, 가상 사용자 6명이 1~4초마다 열람, 검색, 편집, 댓글 작성, 이미지 업로드 중 하나를 했습니다. 자동 백업은 1시간마다 실행했습니다.

| 항목 | 결과 |
| --- | --- |
| 요청 수 | 30,564 |
| 서버 오류(5xx) | 0 |
| 재시작 또는 메모리 부족 | 0 |
| 페이지 읽기 시간(p95) | 5.8 ms |
| 메모리 사용량 | 91~105 MiB |

초안 자동 저장 요청 1건은 연결이 끊겨 응답을 받지 못했습니다. 이런 경우 편집기는 5초 뒤에 자동으로 다시 시도합니다. 테스트에 쓴 컴퓨터의 CPU는 Intel Core i5-12400이며, 더 느린 컴퓨터에서는 읽기 시간이 길어집니다. 측정 방법과 원본 데이터는 [GitHub](https://github.com/PttCodingMan/JustWiki/blob/main/docs/bench/README.md)(중국어)에 있습니다.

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

로그는 `docker logs justwiki`로 볼 수 있습니다. 컨테이너 안에서는 8000 포트로 동작하며, 헬스 체크 엔드포인트는 `/api/health`입니다.

## 업그레이드

데이터베이스 구조는 시작할 때 자동으로 업그레이드되며, 직접 할 일은 없습니다. 마이그레이션할 것이 있으면 먼저 백업 폴더(기본값 `data/backups/`)에 `just-wiki-before-<새 버전>-<시각>.zip`을 남긴 뒤 업그레이드합니다. [[backup|백업 및 복원]]을 참고하세요.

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

예전 구성(backend와 frontend 두 이미지)에서 업그레이드할 때는 `docker-compose.yml`을 위의 서비스 하나짜리 내용으로 바꾸고 `docker compose up -d --remove-orphans`를 실행하세요. 데이터 폴더와 호스트 포트 3000은 그대로입니다. 예전 compose는 `TRUST_PROXY`를 강제로 켰지만 새 구성은 그렇지 않으므로, 앞단에 프록시가 있다면 `.env`에 `TRUST_PROXY=true`를 직접 추가하세요.

### 버전 규칙

버전 번호는 [Semantic Versioning](https://semver.org/lang/ko/)(`주.부.수`)을 따릅니다. 수 버전은 버그 수정만, 부 버전은 기능 추가를 담고, 호환되지 않는 변경은 주 버전에서만 들어갑니다. 버전마다 바뀐 내용은 [CHANGELOG](https://github.com/PttCodingMan/JustWiki/blob/main/CHANGELOG.md)에 기록합니다. 이미지는 `1.0.0`, `1.0`, `latest` 태그로 배포되며, 한 버전 줄의 수정만 받고 싶다면 `1.0`에 고정하세요.

1.x 동안 깨뜨리지 않는 것:

- **REST API**: `/api/` 아래 기존 경로, 매개변수, 응답 필드는 없애거나 뜻을 바꾸지 않고 추가만 합니다
- **MCP 도구**: `/mcp`의 기존 도구 이름, 인수, 반환 형식
- **데이터베이스 자동 마이그레이션**: 어느 1.x에서든 이후의 1.x로 바로 업그레이드할 수 있고, 시작할 때 자동으로 마이그레이션합니다
- **백업 형식**: 1.x가 만든 백업 `.zip`(백업 다운로드, 자동 백업, 업그레이드 전 백업)은 이후의 1.x에서 복원할 수 있습니다
- **환경 변수**: 기존 설정 이름과 의미는 바뀌지 않습니다. 없앨 설정은 먼저 CHANGELOG에 알리고 다음 주 버전까지 계속 지원합니다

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

백업, 복원, 새 컴퓨터로 옮기는 방법은 [[backup|백업 및 복원]]에 있습니다.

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

Caddy 예시(인증서 자동 발급):

```
wiki.example.com {
    reverse_proxy localhost:3000
}
```

nginx 예시:

```nginx
server {
    listen 443 ssl;
    server_name wiki.example.com;
    # ssl_certificate / ssl_certificate_key ...

    # 미디어 업로드는 최대 100 MB, 웹에서 백업 복원은 최대 500 MB
    client_max_body_size 510m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

댓글 실시간 동기화는 오래 열려 있는 Server-Sent Events 연결을 씁니다. JustWiki가 응답에 `X-Accel-Buffering: no`를 붙이므로 위의 Caddy와 nginx 설정은 그대로 쓰면 됩니다. 다른 리버스 프록시나 CDN을 쓴다면 `text/event-stream` 응답을 버퍼링하지 않는지 확인하세요. 버퍼링되면 다른 사람의 댓글이 새로고침해야 보입니다.

내부망에서만 쓰면서 `http://<호스트 IP>:3000`으로 바로 접속할 때도 그 URL을 `ALLOWED_ORIGINS`에 추가해야 편집할 수 있습니다(여러 개는 쉼표로 구분). `TRUST_PROXY`는 `false`로 둡니다.

`.env`를 바꾼 뒤에는 `docker compose up -d`를 다시 실행해야(또는 컨테이너를 지우고 `docker run`을 다시 해야) 적용됩니다. SSO와 LDAP를 포함해 각 설정이 무엇을 하는지는 [[admin|관리자 가이드]]의 "서버 설정 참고"에 있습니다.
