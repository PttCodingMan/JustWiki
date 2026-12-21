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

<p align="center">
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g"><img src="https://img.youtube.com/vi/lAs0nZg-b9g/maxresdefault.jpg" alt="JustWiki 소개 영상(YouTube)" width="80%"></a><br>
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g">소개 영상(YouTube)</a>
</p>

**JustWiki로 무엇을 할 수 있는지는 먼저 [온라인 데모](https://justwiki.cc/)에서 확인하세요.** 사용법, 권한, SSO, MCP, 로컬 모델용 내장 질문 답변, 관리 기능도 모두 그곳에 정리되어 있으며, 데모 자체가 읽기 전용 JustWiki입니다.

이 README는 다른 도구와의 차이, 설치 방법, 개발 참여 방법을 다룹니다.

## 다른 도구와 비교

| 지금 쓰는 도구 | 막히는 지점과 JustWiki의 해법 |
|---|---|
| Outline | PostgreSQL과 Redis가 필요하고, 아이디·비밀번호 로그인이 없습니다. SSO나 메일 서버를 연결하기 전에는 동료가 로그인할 수 없습니다. JustWiki는 컨테이너 하나로 돌아가고 일반 계정으로 바로 쓰며, SSO와 LDAP는 필요할 때 붙이면 됩니다 |
| Wiki.js | 기본 검색은 조사가 붙은 한국어 단어를 놓치고 중국어·일본어 본문은 아예 찾지 못하며, 해결하려면 PostgreSQL에 형태소 분석 확장을 직접 설치해야 합니다. 같은 1000페이지 [실험](docs/bench/README.md)에서 JustWiki는 한중일영 모두 찾았고, 메모리는 Wiki.js의 6분의 1도 안 됩니다 |
| BookStack | 서가·책·챕터·페이지 4단계에서 멈춥니다. 챕터 안에 챕터를 만들 수 없고, 페이지 아래에도 페이지를 둘 수 없습니다. JustWiki는 페이지를 50단계까지 중첩할 수 있고, 하위 페이지는 상위 페이지의 권한을 그대로 이어받습니다 |
| HackMD | 이미지는 처음 올린 노트에 묶여 있습니다. 그 노트를 삭제하거나 비공개로 바꾸면 이미지를 쓰는 다른 노트에서도 보이지 않고, 무료 플랜은 한 장에 1 MB까지입니다. JustWiki의 이미지는 미디어 라이브러리에 들어가 어느 페이지에서나 쓸 수 있고, 한 장에 기본 20 MB, 최대 100 MB입니다 |
| Obsidian | Vault를 공유하려면 모두가 각자 Sync를 구독해야 하고, 권한은 모두 소유자와 같으며, 댓글을 남길 곳도 없습니다. JustWiki는 브라우저에서 바로 쓰고, 페이지마다 읽고 고칠 수 있는 사람을 정하며, 문단에 댓글을 달고 @멘션할 수 있습니다 |
| Notion | 데이터는 Notion 클라우드에 있고 자체 호스팅 버전이 없습니다. 옮기려면 내보내기밖에 없는데, 데이터베이스는 CSV가 되고 파일 이름마다 긴 ID가 붙습니다. JustWiki는 내 서버에서 돌아가고, 모든 페이지의 Markdown을 정기적으로 내 git 저장소에 푸시할 수 있습니다 |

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
