# AI 도구(MCP)

JustWiki는 `/mcp`에서 [MCP](https://modelcontextprotocol.io/) 서버(Streamable HTTP)를 제공합니다. 연결하면 Claude Code나 Cursor 같은 AI 도구가 위키를 검색하고 읽을 수 있고, 페이지를 만들고 고칠 수도 있습니다. 예를 들어 "배포 절차 찾아 줘", "오늘 회의록을 한 페이지로 정리해 줘"처럼 요청할 수 있습니다.

## 1. API 토큰 만들기

**프로필 → API 토큰**에서 개인 토큰(`jwk_`로 시작)을 만듭니다. 토큰 전체는 한 번만 표시되므로 바로 복사하세요.

| 권한 | AI 도구가 할 수 있는 일 |
|------|-------------------------|
| **읽기 전용** | 페이지 검색과 읽기 |
| **읽기/쓰기** | 페이지 만들기와 수정까지 |

AI가 정보를 찾아보기만 하면 된다면 읽기 전용 토큰을 쓰세요. 만료 일수를 정할 수 있고, 더 이상 필요 없으면 폐기하세요. viewer 계정은 토큰을 만들 수 없으므로 MCP를 쓸 수 없습니다.

## 2. AI 도구 연결하기

Claude Code에서는:

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

URL은 내 위키 주소로 바꾸고, 경로는 끝에 `/` 없이 `/mcp` 그대로 둡니다. 연결되었는지는 `claude mcp list`로 확인할 수 있습니다.

다른 클라이언트에서는 MCP 서버 URL을 `https://wiki.example.com/mcp`로 지정하고 같은 `Authorization` 헤더를 추가하세요. 현재는 사용자 지정 헤더를 보낼 수 있는 클라이언트만 지원하며, OAuth 로그인은 지원하지 않습니다.

## 3. JustWiki 스킬 설치하기(Claude Code)

저장소에는 Claude Code에 위키를 잘 쓰는 법을 알려 주는 에이전트 스킬이 들어 있습니다. slug로 페이지 링크 걸기, 편집 전에 버전 읽기와 충돌 시 다시 읽기, MCP로 할 수 없는 일(태그, 삭제, 이동, 기록, 미디어)은 REST API로 처리하기 등입니다.

모든 프로젝트에서 쓰려면:

```bash
mkdir -p ~/.claude/skills/justwiki
curl -fsSL https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/skills/justwiki/SKILL.md \
  -o ~/.claude/skills/justwiki/SKILL.md
```

한 프로젝트에서만 쓰려면 그 프로젝트의 `.claude/skills/justwiki/`에 넣으세요. 새 Claude Code 세션에서 `/skills`를 실행해 목록에 `justwiki`가 보이면 설치된 것입니다. 업데이트할 때는 같은 명령을 다시 실행합니다.

REST API를 쓰게 하려면 Claude Code를 시작하기 전에 위키 주소와 토큰을 환경 변수로 설정하세요:

```bash
export JW_URL="https://wiki.example.com"
export JW_TOKEN="jwk_xxxxxxxx"
```

## 도구

| 도구 | 하는 일 |
|------|---------|
| `search_pages` | 전문 검색. 일치하는 구절과 함께 페이지를 반환 |
| `read_page` | 페이지의 Markdown 내용과 버전 번호 |
| `list_child_pages` | 페이지의 하위 페이지. slug가 없으면 최상위 페이지 |
| `get_backlinks` | 해당 페이지로 링크하는 페이지 |
| `create_page` | 페이지 만들기. 상위 페이지 지정 가능 |
| `update_page` | 페이지 제목 또는 전체 내용 교체 |
| `edit_page` | 페이지에서 유일한 텍스트 한 부분을 교체 |

마지막 세 개에는 읽기/쓰기 토큰이 필요합니다.

## 권한과 버전

- 도구는 토큰 소유자로 실행되어 그 사용자가 읽을 수 있는 페이지만 봅니다. [[permissions|페이지 권한]]이 설정되어 있고 목록에 내가 없는 페이지는 어떤 도구에도 나타나지 않습니다.
- `update_page`와 `edit_page`는 읽어 온 `base_version`을 받으며, 그 뒤 다른 사람이 페이지를 바꿨다면 거부됩니다. AI는 페이지를 다시 읽고 변경을 다시 해야 하므로 다른 사람의 편집을 덮어쓰지 않습니다.
- 모든 변경은 평소처럼 페이지 기록에 남고 구독자에게 알림이 가므로, AI의 편집도 다른 편집처럼 되돌릴 수 있습니다.
- MCP로 페이지를 읽은 것은 조회수에 포함되지 않습니다.

## MCP로 할 수 없는 일

태그, 삭제, 이동, 버전 기록과 되돌리기, 미디어 업로드에는 MCP 도구가 없습니다. 웹 화면에서 하거나, 같은 토큰으로 REST API를 쓰세요([[developer|개발자 가이드]] 참고). 위의 스킬이 Claude에게 그 방법을 알려 줍니다.
