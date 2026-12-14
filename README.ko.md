<p align="center">
  <img src="docs/images/logo.jpg" alt="JustWiki Logo" width="480">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong>
</p>

# JustWiki

**Just write. Just wiki.**

당신과 당신의 동료를 위한, 가볍고 직접 호스팅할 수 있는 위키입니다. Markdown 우선이고, 모든 데이터가 SQLite 파일 하나와 미디어 폴더 하나뿐이라 외부 데이터베이스가 필요 없습니다. 1 vCPU / 512 MB VM이나 라즈베리 파이면 충분합니다.

<p align="center">
  <img src="docs/images/hero-ko.png" alt="JustWiki 메인 화면: 왼쪽에 페이지 트리, 오른쪽에 목차, 가운데에 Markdown 뷰어" width="100%">
</p>

**JustWiki로 무엇을 할 수 있는지는 먼저 [온라인 데모](https://justwiki.cc/)에서 확인하세요.** 사용법, 권한, SSO, MCP, 관리 기능도 모두 그곳에 정리되어 있으며, 데모 자체가 읽기 전용 JustWiki입니다.

이 README는 다른 도구와의 차이, 설치 방법, 개발 참여 방법을 다룹니다.

## 다른 도구와 비교

| 비교 대상 | JustWiki의 차이점 |
|-----------|-------------------|
| Outline | PostgreSQL, Redis, MinIO도, 4 CPU / 8 GB 서버도 필요 없습니다 |
| Wiki.js | PostgreSQL 없이 컨테이너 하나, 메모리는 약 6분의 1입니다. 조사가 붙은 한국어 단어나 띄어쓰기 없는 문장 속 중국어·일본어 키워드도 찾을 수 있지만, Wiki.js v3 기본 검색은 이를 놓칩니다 |
| BookStack | Book → Chapter → Page에서 멈추지 않고, 최대 50단계까지 중첩할 수 있습니다 |
| HackMD | 이미지는 내 서버에 저장되어, 처음 올린 노트가 삭제되거나 비공개로 바뀌어도 깨지지 않습니다 |
| Obsidian | 같은 Markdown과 양방향 링크를 팀 전체가 함께 쓰고, 페이지마다 읽기·쓰기 권한을 정할 수 있습니다 |
| Notion | 직접 호스팅하므로 데이터가 내 서버에 남고, 내용은 Markdown이라 언제든 내보낼 수 있습니다 |

### HackMD, Obsidian과 항목별 비교

공동 노트에는 HackMD, 개인 노트에는 Obsidian을 많이 씁니다. JustWiki와 다른 점은 다음과 같습니다.

| 항목 | JustWiki | HackMD | Obsidian |
|------|----------|--------|----------|
| 데이터 위치 | 내 서버. SQLite 파일 하나와 미디어 폴더 | HackMD 클라우드. 직접 호스팅하려면 Enterprise 플랜 필요 | 각자 컴퓨터의 Vault 폴더 |
| 이미지 위치 | 내 서버 | HackMD 클라우드(`hackmd.io/_uploads/…`) | Vault 안의 첨부 파일 |
| 이미지를 볼 수 있는 사람 | 그 이미지를 쓰는 페이지를 하나라도 읽을 수 있는 사람 | 처음 올린 노트를 읽을 수 있는 사람. 그 노트를 지우거나 비공개로 바꾸면 다른 노트의 이미지도 깨짐 | Vault를 가진 사람. 다른 사람에게 보여 주려면 Sync나 Publish 필요 |
| 이미지 한 장 상한 | 기본 20 MB, 관리자가 100 MB까지 올릴 수 있음 | Free 1 MB, Prime 20 MB | 기기 안에서는 제한 없음. 공유 Vault는 소유자 플랜에 따라 5 MB 또는 200 MB |
| 동시 편집 | 실시간 공동 편집 없음. 두 사람이 같은 페이지를 고치면 나중에 저장한 사람에게 충돌이 표시됨 | 실시간 공동 편집, 서로의 커서가 보임 | 실시간 공동 편집 없음. Sync가 양쪽 변경을 병합 |
| 권한 | 페이지마다 사용자나 그룹의 읽기·쓰기를 지정, 하위 페이지는 상위를 따름 | 노트마다 읽기·편집·댓글 대상을 설정. 사용자 지정 역할은 Enterprise | 공유 Vault 안에서는 모두 같은 권한 |
| 구조 | 최대 50단계 페이지 트리와 양방향 링크 | 최대 5단계 폴더와 Book Mode | 폴더와 양방향 링크 |
| 버전 기록 | 저장할 때마다 한 버전, 제한 없이 보관 | Free는 최근 10개만 | Sync Standard 1개월, Plus 12개월 |
| 전문 검색 | 있음. 조사가 붙은 한국어 단어나 띄어쓰기 없는 문장 속 중국어·일본어 단어도 찾음 | Prime 이상 | 있음. 기기 안에서 단순 문자열 일치 |
| 비용 | 오픈 소스 무료(MIT), 서버 비용만 | 무료 플랜 있음. Prime은 사용자당 월 5달러(연간 결제) | 앱은 무료. 팀으로 쓰려면 사람마다 Sync가 필요하고 월 4달러부터(연간 결제), Publish는 별도 |

HackMD와 Obsidian의 플랜과 가격은 2026년 12월 기준 공식 사이트 정보입니다.

## 빠른 시작

Docker가 필요합니다:

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY=<무작위 문자열> -e ADMIN_PASS=<강력한 비밀번호> \
  -e PUBLIC_BASE_URL=http://localhost:3000 \
  ghcr.io/pttcodingman/justwiki:latest
```

`SECRET_KEY`는 `openssl rand -hex 32`로 만들 수 있으며, 한 번 정한 뒤에는 바꾸지 마세요. <http://localhost:3000>을 열고 `admin`과 설정한 `ADMIN_PASS`로 로그인합니다.

Docker Compose로 운영하기, 도메인으로 공개하기, 설정, 백업, 업그레이드, 이전 버전으로 돌아가기는 문서의 [설치와 배포](https://justwiki.cc/page/0DvAvboF)에 정리되어 있습니다.

## 버전 규칙

버전은 [Semantic Versioning](https://semver.org/lang/ko/)을 따르며, 릴리스마다 변경 사항을 [CHANGELOG.md](CHANGELOG.md)에 기록합니다. 다운그레이드는 지원하지 않습니다. 1.x에서 깨지 않기로 약속한 것과 이전 버전으로 돌아가는 방법은 [설치와 배포](https://justwiki.cc/page/0DvAvboF)의 '업그레이드'에 있습니다.

## 소스에서 빌드하기

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # 최소한 SECRET_KEY와 ADMIN_PASS는 바꾸세요. 이 compose에서는 공개 URL을 PUBLIC_BASE_URL_DOCKER에 설정합니다
docker compose up -d --build
```

## 개발 참여

백엔드는 Python 3.11+의 FastAPI와 SQLite 파일 하나, 프런트엔드는 React 19, Vite, Tailwind CSS 4이며 에디터는 Milkdown을 씁니다. 아키텍처, 각 모듈의 역할, 규칙은 [CLAUDE.md](CLAUDE.md)에 있습니다.

Python 3.11+, Node.js 20+, [uv](https://docs.astral.sh/uv/)가 필요합니다:

```bash
make setup   # 백엔드와 프런트엔드 의존성 설치, .env 생성
make dev     # 백엔드 http://localhost:8000, 프런트엔드 http://localhost:5173 (개발할 때는 이쪽을 여세요)
make test    # 백엔드와 프런트엔드의 모든 테스트
make lint    # 프런트엔드 lint
```

다른 타깃(백엔드만 또는 프런트엔드만 테스트, 브라우저 테스트, 빌드)은 [Makefile](Makefile)에 있습니다.

사용자 문서의 Markdown은 `backend/demo/guide/`에 있습니다. 온라인 데모에만 게시되고 설치된 위키에는 들어가지 않으며, 새 위키에는 `backend/app/seed/welcome/`의 편지만 들어갑니다. `main`에 push할 때마다 데모가 자동으로 다시 빌드됩니다.

브랜치 흐름:

1. `beta`에서 `feat/<주제>` 브랜치를 만듭니다
2. PR을 열기 전에 `make test`를 실행하고, 프런트엔드를 바꿨다면 `make lint`도 실행합니다
3. PR은 `beta`로 열고, CI가 통과하면 병합합니다. `beta`는 이후 별도의 PR로 `main`에 들어갑니다

## 라이선스

[MIT License](LICENSE)로 공개합니다.
