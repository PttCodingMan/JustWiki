# 개발자 가이드

## 기술 스택

| 계층 | 기술 |
|------|------|
| 백엔드 | Python 3.11+, FastAPI, aiosqlite, Pydantic |
| 프런트엔드 | React 19, Vite, Tailwind CSS 4, Zustand |
| 편집기 | Milkdown (ProseMirror) |
| 데이터베이스 | SQLite 파일 하나(WAL 모드, FTS5 전문 인덱스) |
| 배포 | Docker 이미지 하나. FastAPI가 API와 프런트엔드를 함께 제공 |

## 로컬 개발

필요한 것: Python 3.11+, Node.js 20+, [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
make setup   # 백엔드 + 프런트엔드 의존성 설치, .env 생성
make dev     # 백엔드 http://localhost:8000 + 프런트엔드 http://localhost:5173
```

개발 중에는 http://localhost:5173 을 여세요. Vite가 `/api`를 백엔드로 프록시합니다.

## Makefile 타깃

| 타깃 | 하는 일 |
|------|---------|
| `make setup` | 최초 설정(의존성 설치, .env 생성) |
| `make dev` | 백엔드와 프런트엔드를 함께 시작 |
| `make dev-backend` | 백엔드만(uvicorn --reload, 포트 8000) |
| `make dev-frontend` | 프런트엔드만(Vite, 포트 5173) |
| `make build` | 프런트엔드 프로덕션 빌드 |
| `make test` | 백엔드와 프런트엔드 테스트 전체 |
| `make test-backend` / `make test-frontend` | 백엔드(pytest) 또는 프런트엔드(vitest) 테스트만 |
| `make lint` | 프런트엔드 린트 |
| `make backup` | SQLite 데이터베이스를 타임스탬프와 함께 복사 |
| `make clean` | 데이터베이스, 미디어, 프런트엔드 dist 삭제 |
| `make docker-up` / `make docker-down` | Docker Compose 시작 / 중지 |

## 프로젝트 구조

```
JustWiki/
├── backend/            # FastAPI
│   ├── app/
│   │   ├── main.py     # 앱 생성, 미들웨어, 라우터 등록
│   │   ├── routers/    # 도메인별 파일 하나: pages, search, media, acl…
│   │   ├── services/   # 검색 인덱스, 위키링크, ACL, 알림, OIDC, LDAP…
│   │   └── seed/       # 새 위키에 들어가는 편지(welcome/)와 기본 템플릿, Markdown 형식
│   ├── demo/           # 온라인 데모 전용 문서(guide/)
│   ├── scripts/        # build_static_demo.py 같은 도구
│   └── tests/
├── frontend/           # React SPA (Vite)
│   └── src/
│       ├── components/ # Editor (Milkdown), Viewer (markdown-it), Layout…
│       ├── pages/
│       ├── store/      # Zustand
│       └── lib/markdown.js  # 뷰어의 Markdown 파이프라인
├── docs/
│   └── images/         # README에서 쓰는 스크린샷
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## REST API

UI가 하는 모든 일은 같은 REST API를 거칩니다. 대화형 API 문서는 각자의 인스턴스에서 `https://your-host/docs`로 제공됩니다. 단, 관리자가 `EXPOSE_API_DOCS=false`로 설정하면 제공되지 않습니다.

### API 토큰

**프로필 → API 토큰**에서 개인 토큰(`jwk_`로 시작)을 만듭니다. 만료 일수를 정하거나 만료 없이 둘 수 있습니다. 토큰 전체는 한 번만 표시되고, 내 권한을 그대로 가지며, 더 이상 필요 없으면 폐기해야 합니다. viewer 계정은 토큰을 만들 수 없습니다. 비밀번호를 바꾸거나 관리자가 비밀번호를 재설정하거나 계정을 정지하면, 로그인 상태와 함께 모든 토큰이 폐기됩니다.

만들 때 **읽기/쓰기** 또는 **읽기 전용**을 고릅니다. 읽기 전용 토큰은 `GET` 같은 읽기 요청만 할 수 있고, 변경을 시도하면 **403**이 반환됩니다. AI 도구가 정보를 찾아보기만 하면 된다면 읽기 전용 토큰을 주세요.

**범위**에서 페이지를 고르면 그 토큰은 해당 페이지와 하위 페이지만 편집할 수 있습니다. REST와 MCP 모두 마찬가지이며, 최상위 페이지를 만들거나 그 하위 트리 밖으로 페이지를 옮길 수 없습니다. 다른 페이지는 내 권한이 허용하는 범위에서 여전히 읽을 수 있고, 내가 관리자여도 관리자로 동작하지 않습니다. 그 페이지를 휴지통에서 영구 삭제하면 토큰이 폐기됩니다.

토큰은 `Authorization` 헤더에 담아 보냅니다.

```bash
curl -H "Authorization: Bearer jwk_xxxxxxxx" https://wiki.example.com/api/pages/tree
```

### 주요 엔드포인트

| 메서드 | 경로 | 용도 |
|--------|------|------|
| `GET` | `/api/pages/tree` | 페이지 트리 |
| `GET` | `/api/pages/{slug}` | 페이지 읽기(`content_md`와 `version` 포함) |
| `POST` | `/api/pages` | 페이지 만들기: `title`, `content_md`, `parent_id`, `template_id`… |
| `PUT` | `/api/pages/{slug}` | 페이지 업데이트 |
| `PATCH` | `/api/pages/{slug}/move` | 페이지 이동 |
| `DELETE` | `/api/pages/{slug}` | 페이지 삭제(휴지통으로) |
| `GET` | `/api/search?q=term&tag=tag` | 전문 검색 |

### 업데이트에는 base_version이 필요합니다

`title`이나 `content_md`를 바꿀 때는 읽어 온 버전을 `base_version`으로 함께 보내세요.

```bash
curl -X PUT https://wiki.example.com/api/pages/aB3xK9pQ \
  -H "Authorization: Bearer jwk_xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"content_md": "# 새 내용", "base_version": 7}'
```

그 사이에 누군가 페이지를 바꿨다면 **409**를 받습니다.

```json
{ "detail": { "error": "conflict", "your_version": 7, "current_version": 8 } }
```

최신 내용을 다시 읽어 합친 뒤 다시 보내세요. `base_version`을 빠뜨리면 `base_version_required`가 반환됩니다.

## MCP

AI 도구 연결, 도구 목록, 스킬 설치는 [[mcp|AI 도구(MCP)]]에 있습니다.

## 명령줄 동기화(jw)

`jw`는 페이지를 내 컴퓨터의 폴더에 Markdown 파일로 저장합니다. 원하는 편집기나 스크립트로 고치고, git에서 바뀐 내용을 확인한 뒤 wiki로 다시 보낼 수 있습니다. API 토큰으로 REST API를 호출하므로 읽고 고칠 수 있는 범위는 본인과 같습니다.

[uv](https://docs.astral.sh/uv/)로 설치합니다. Python 3.11 이상이 필요하고, 양쪽 수정 사항을 병합할 때 git을 씁니다.

```bash
uv tool install "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli"
```

환경 변수 두 개로 연결할 wiki를 지정한 뒤 clone합니다.

```bash
export JW_URL=https://wiki.example.com
export JW_TOKEN=jwk_xxxxxxxx      # 읽기·쓰기 토큰
jw clone --subtree aB3xK9pQ docs  # 이 페이지와 그 아래 페이지만
cd docs
```

`--subtree`를 빼면 읽을 수 있는 모든 페이지를 가져옵니다. 각 페이지는 `<slug>.md`가 되고, 제목과 상위 페이지는 front matter에 들어갑니다. `.jw/state.json`에는 마지막 동기화 때 각 페이지의 버전이 기록됩니다.

| 명령 | 하는 일 |
|------|---------|
| `jw status` | 로컬에서 바뀐 페이지, 서버에서 바뀐 페이지, 새 페이지를 나열 |
| `jw diff [파일]` | 마지막 동기화 이후 로컬에서 고친 내용 표시 |
| `jw pull` | 서버의 수정 사항을 가져와 로컬 수정과 병합 |
| `jw push` | 로컬 수정 사항을 전송. 그사이 서버에서도 바뀐 페이지는 충돌로 보고하고 덮어쓰지 않음 |
| `jw push --allow-delete` | 파일을 지운 페이지도 휴지통으로 이동 |
| `jw open <파일>` | 그 페이지를 브라우저에서 열기 |

- 페이지를 만들려면 front matter에 `title:`과 `parent:`를 적은 `.md` 파일을 추가합니다. `jw push`가 페이지를 만들고 파일 이름을 새 페이지의 slug로 바꿉니다.
- 페이지를 옮기려면 `parent`를 바꿉니다. 정렬 순서와 공개 설정은 웹 화면에서 바꿉니다. `jw`는 보여 주기만 하고 전송하지 않습니다.
- `![](img/flow.png)`처럼 상대 경로로 연결한 이미지는 push할 때 업로드됩니다.
- 양쪽에서 같은 줄을 고쳤으면 `jw pull`이 파일에 `<<<<<<<` 충돌 표시를 씁니다. 남길 내용을 고르고 표시를 지운 뒤 `jw push`하세요. 충돌이 남아 있는 동안 `jw push`와 `jw pull`은 종료 코드 1로 끝나므로 스크립트와 CI가 거기서 멈춥니다.
- `jw`로 보낸 수정도 브라우저에서 편집한 것과 똑같이 지켜보는 사람에게 알림이 가고 웹훅이 호출됩니다.

### git 저장소로 문서 관리하기

작업 공간을 `.jw/state.json`까지 함께 commit하면 문서도 코드처럼 pull request로 다룰 수 있습니다. 병합할 때마다 `jw push`를 실행하고 갱신된 `state.json`을 commit합니다. GitHub Actions라면 다음과 같습니다.

```yaml
on:
  push:
    branches: [main]
permissions:
  contents: write
concurrency: wiki-sync
jobs:
  push:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: astral-sh/setup-uv@v6
      - run: uvx --from "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli" jw push
        env:
          JW_URL: https://wiki.example.com
          JW_TOKEN: ${{ secrets.JW_TOKEN }}
      - run: |
          git config user.name "jw"
          git config user.email "jw@users.noreply.github.com"
          git add -A
          git diff --cached --quiet || (git commit -m "Record page versions after jw push" && git push)
```

마지막 동기화 이후 누군가 브라우저에서 그중 한 페이지를 고쳤다면, 작업은 그 페이지에서 실패하고 나머지 페이지는 전송됩니다. 내 컴퓨터에서 `jw pull`을 실행해 병합 결과를 commit하고 pull request를 다시 여세요.

파일 형식은 저장소의 `docs/sync-format.md`에 설명되어 있습니다.

## 이 문서와 온라인 데모

이 문서는 [온라인 데모](https://codingman.cc/JustWiki/)에만 있고, 설치한 위키에는 들어가지 않습니다. 내용은 최신 버전을 기준으로 합니다. 원본 Markdown은 저장소의 `backend/demo/guide/`에 있습니다. 새 위키에는 UI 언어마다 편지가 한 통씩만 만들어집니다(`backend/app/seed/welcome/`). 일반 페이지이므로 팀에서 고쳐 쓰거나 지워도 됩니다.

데모는 실제 프런트엔드를 데모 모드(`VITE_DEMO=true`)로 빌드한 것입니다. `backend/scripts/build_static_demo.py`가 임시 JustWiki를 띄워 편지와 문서를 써 넣고(편지가 루트이고 문서는 그 아래), UI가 호출하는 모든 읽기 API의 응답을 JSON으로 저장합니다. 프런트엔드는 서버 대신 이 파일들을 읽으므로 GitHub Pages 같은 정적 호스팅에서 돌아가며, main에 push할 때마다 다시 배포됩니다. 데모의 첫 화면은 JustWiki 가이드입니다.
