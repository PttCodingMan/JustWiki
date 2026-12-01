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
│   │   └── seed/       # 첫 실행용 가이드(guide/)와 기본 템플릿, Markdown 형식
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

UI가 하는 모든 일은 같은 REST API를 거칩니다. 대화형 API 문서는 각자의 인스턴스에서 `https://your-host/docs`로 제공됩니다.

### API 토큰

**프로필 → API 토큰**에서 개인 토큰(`jwk_`로 시작)을 만듭니다. 만료 일수를 정하거나 만료 없이 둘 수 있습니다. 토큰 전체는 한 번만 표시되고, 내 권한을 그대로 가지며, 더 이상 필요 없으면 폐기해야 합니다. viewer 계정은 토큰을 만들 수 없습니다.

만들 때 **읽기/쓰기** 또는 **읽기 전용**을 고릅니다. 읽기 전용 토큰은 `GET` 같은 읽기 요청만 할 수 있고, 변경을 시도하면 **403**이 반환됩니다. AI 도구가 정보를 찾아보기만 하면 된다면 읽기 전용 토큰을 주세요.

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
{ "error": "base_version_stale", "your_version": 7, "current_version": 8 }
```

최신 내용을 다시 읽어 합친 뒤 다시 보내세요. `base_version`을 빠뜨리면 `base_version_required`가 반환됩니다.

## MCP

JustWiki는 `/mcp`에서 [MCP](https://modelcontextprotocol.io/)(Streamable HTTP)를 제공하므로, Claude Code나 Cursor 같은 AI 도구가 위키를 직접 검색하고 읽을 수 있습니다. 인증에는 위의 API 토큰을 사용하며, 도구는 토큰 소유자로 실행되어 그 사용자가 읽을 수 있는 페이지만 봅니다.

Claude Code에서는:

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

다른 클라이언트에서는 MCP 서버 URL을 `https://wiki.example.com/mcp`로 지정하고 같은 `Authorization` 헤더를 추가하세요. 현재는 사용자 지정 헤더를 보낼 수 있는 클라이언트만 지원하며, OAuth 로그인은 지원하지 않습니다.

도구:

| 도구 | 하는 일 |
|------|---------|
| `search_pages` | 전문 검색. 일치하는 구절과 함께 페이지를 반환 |
| `read_page` | 페이지의 Markdown 내용과 버전 번호 |
| `list_child_pages` | 페이지의 하위 페이지. slug가 없으면 최상위 페이지 |
| `get_backlinks` | 해당 페이지로 링크하는 페이지 |
| `create_page` | 페이지 만들기. 상위 페이지 지정 가능 |
| `update_page` | 페이지 제목 또는 전체 내용 교체 |
| `edit_page` | 페이지에서 유일한 텍스트 한 부분을 교체 |

쓰기 도구 세 개에는 읽기/쓰기 토큰이 필요합니다. `update_page`와 `edit_page`는 읽어 온 `base_version`을 받으며, 그 뒤 페이지가 바뀌었다면 거부됩니다. REST API와 같은 낙관적 잠금입니다. 모든 변경은 평소처럼 페이지 기록에 남고 구독자에게 알림이 갑니다.

MCP로 페이지를 읽은 것은 조회수에 포함되지 않습니다.

저장소의 `skills/justwiki/`는 Claude Code에 이 도구들을 잘 쓰는 법(링크 걸기, 안전한 편집, 태그·삭제·되돌리기를 위한 REST 대체 경로)을 알려 주는 에이전트 스킬입니다. `~/.claude/skills/`에 복사하면 활성화됩니다.

## 이 가이드와 온라인 데모

이 가이드는 JustWiki와 함께 제공됩니다. 새 위키에는 저장소의 `backend/app/seed/guide/`에 있는 Markdown으로 UI 언어마다 가이드 트리가 하나씩 만들어집니다. 더 이상 필요 없으면 그 언어의 가이드 홈 페이지를 삭제하세요. 트리 전체가 함께 휴지통으로 이동합니다.

[온라인 데모](https://codingman.cc/JustWiki/)에도 같은 가이드가 있습니다. 데모는 실제 프런트엔드를 데모 모드(`VITE_DEMO=true`)로 빌드한 것입니다. `backend/scripts/build_static_demo.py`가 임시 JustWiki를 띄워 가이드를 써 넣고, UI가 호출하는 모든 읽기 API의 응답을 JSON으로 저장합니다. 프런트엔드는 서버 대신 이 파일들을 읽으므로 GitHub Pages 같은 정적 호스팅에서 돌아가며, main에 push할 때마다 다시 배포됩니다.
