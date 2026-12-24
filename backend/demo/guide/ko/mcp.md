# AI 도구(MCP)

JustWiki는 `/mcp`에서 [MCP](https://modelcontextprotocol.io/) 서버(Streamable HTTP)를 제공합니다. 연결하면 Claude Code나 Cursor 같은 AI 도구가 위키를 검색하고 읽을 수 있고, 페이지를 만들고 고칠 수도 있습니다. 예를 들어 "배포 절차 찾아 줘", "오늘 회의록을 한 페이지로 정리해 줘"처럼 요청할 수 있습니다.

## 1. API 토큰 만들기

**프로필 → API 토큰**에서 개인 토큰을 만듭니다. 토큰이 어떻게 동작하는지는 [[developer|개발자 가이드]]의 "API 토큰"에 있습니다. AI 도구용이라면 다음과 같이 합니다.

- **읽기 전용** 토큰은 검색과 읽기만 할 수 있고, **읽기/쓰기** 토큰은 페이지 만들기와 수정까지 할 수 있습니다. 정보를 찾아보기만 하면 된다면 읽기 전용으로 충분합니다
- **범위**를 지정하면 한 페이지와 그 하위 페이지 안에서만 움직이므로, 에이전트가 위키의 나머지를 편집할 수 없습니다
- viewer 계정은 토큰을 만들 수 없으므로 MCP를 쓸 수 없습니다

## 2. AI 도구 연결하기

Claude Code에서는:

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

URL은 내 위키 주소로 바꾸고, 경로는 끝에 `/` 없이 `/mcp` 그대로 둡니다. 연결되었는지는 `claude mcp list`로 확인할 수 있습니다.

다른 클라이언트에서는 MCP 서버 URL을 `https://wiki.example.com/mcp`로 지정하고 같은 `Authorization` 헤더를 추가하세요. 현재는 사용자 지정 헤더를 보낼 수 있는 클라이언트만 지원하며, OAuth 로그인은 지원하지 않습니다.

## 3. JustWiki 스킬 설치하기(Claude Code)

저장소에는 Claude Code에 위키를 잘 쓰는 법을 알려 주는 에이전트 스킬이 들어 있습니다. slug로 페이지 링크 걸기, 편집 전에 버전 읽기와 충돌 시 다시 읽기, MCP로 할 수 없는 일(휴지통에서 복원, 1 MB가 넘는 파일)은 REST API로 처리하기 등입니다.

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
| `search_pages` | 전문 검색. 일치하는 구절, 상위 페이지들의 제목과 함께 페이지를 반환 |
| `find_passages` | 질문과 관련된 구절을 페이지, 제목과 함께 반환 |
| `read_page` | 페이지의 Markdown 내용, 버전 번호, 태그. `section`으로 한 제목과 그 아래 내용만 읽을 수 있음 |
| `get_page_outline` | 페이지의 제목 목록과 각 섹션의 길이 |
| `list_child_pages` | 페이지의 하위 페이지. slug가 없으면 최상위 페이지 |
| `get_backlinks` | 해당 페이지로 링크하는 페이지 |
| `find_orphan_pages` | 다른 어떤 페이지도 링크하지 않는 페이지. `under`로 특정 페이지의 하위로 범위를 좁힐 수 있음 |
| `find_broken_links` | 존재하지 않거나 휴지통에 있는 페이지로 가는 링크. `under`로 특정 페이지의 하위로 범위를 좁힐 수 있음 |
| `list_page_versions` | 페이지의 이전 버전 목록 |
| `read_page_version` | 이전 버전 하나의 제목과 내용 |
| `diff_page_versions` | 두 버전의 차이(현재 버전도 지정 가능) |
| `list_tags` | 사용 중인 모든 태그와 각 태그의 페이지 수 |
| `list_comments` | 페이지의 댓글과 답글, 각 스레드의 해결 여부 |
| `list_due_reviews` | 정기 검토 기한이 지났거나 다가온 페이지 |
| `read_media` | 미디어 파일 읽기(이미지는 이미지로, SVG와 텍스트는 텍스트로, PDF는 파일로 반환) |
| `create_page` | 페이지 만들기. 상위 페이지 지정 가능 |
| `update_page` | 페이지 제목 또는 전체 내용 교체 |
| `edit_page` | 페이지에서 유일한 텍스트 한 부분을 교체 |
| `set_page_tags` | 페이지의 태그를 새 태그 묶음으로 교체 |
| `move_page` | 페이지를 하위 페이지와 함께 다른 상위 페이지 아래나 최상위로 이동 |
| `revert_page` | 이전 버전을 새 버전으로 복원 |
| `delete_page` | 페이지를 하위 페이지와 함께 휴지통으로 이동(작성자와 관리자만 가능) |
| `add_comment` | 페이지에 댓글을 달거나 스레드에 답글 달기 |
| `resolve_comment` | 댓글 스레드를 해결됨으로 표시하거나 다시 열기 |
| `verify_page` | 정기 검토 중인 페이지를 확인 완료로 표시 |
| `upload_media` | 1 MB 이하의 이미지, PDF, 텍스트 파일을 업로드하고 삽입용 Markdown 받기 |

마지막 열한 개에는 읽기/쓰기 토큰이 필요합니다.

## 권한과 버전

- 도구는 토큰 소유자로 실행되어 그 사용자가 읽을 수 있는 페이지만 봅니다. [[permissions|페이지 권한]]이 설정되어 있고 목록에 내가 없는 페이지는 어떤 도구에도 나타나지 않으며, `find_orphan_pages`와 `find_broken_links`도 내가 볼 수 있는 페이지만으로 판단합니다.
- `update_page`와 `edit_page`는 읽어 온 `base_version`을 받으며, 그 뒤 다른 사람이 페이지를 바꿨다면 거부됩니다. AI는 페이지를 다시 읽고 변경을 다시 해야 하므로 다른 사람의 편집을 덮어쓰지 않습니다.
- `section`으로 읽은 내용은 페이지의 일부지만 `update_page`는 페이지 전체를 교체합니다. 섹션을 고칠 때는 `edit_page`를 쓰면 페이지의 나머지 부분은 그대로 남습니다.
- 모든 변경은 평소처럼 페이지 기록에 남고 구독자에게 알림이 가므로, AI의 편집도 다른 편집처럼 되돌릴 수 있습니다. AI가 직접 이전 버전으로 돌아가려면 `revert_page`를 씁니다. 기록의 되돌리기 버튼과 같은 동작입니다. `diff_page_versions`로 버전 사이의 변경 내용을 볼 수 있습니다.
- `delete_page`는 삭제 버튼처럼 페이지를 하위 페이지와 함께 휴지통으로 옮깁니다. 페이지 작성자나 관리자만 삭제할 수 있고, 삭제한 페이지는 웹 화면의 휴지통에서 복원할 수 있습니다.
- `upload_media`로 올린 파일은 페이지가 링크하기 전까지 올린 사람만 볼 수 있습니다. 링크된 뒤에는 편집기에서 올린 파일과 마찬가지로 그 페이지를 읽을 수 있는 사람이면 볼 수 있습니다.
- MCP로 페이지를 읽은 것은 조회수에 포함되지 않습니다.

## AI 전용 계정

AI가 자기 계정을 쓰면 페이지 기록과 최근 변경에서 AI가 한 편집을 구분할 수 있고, 그만 쓰게 할 때는 그 계정을 비활성화하면 토큰도 함께 막힙니다.

1. [[admin|관리자 가이드]]의 사용자 메뉴에서 editor 계정(예: `ai-bot`)을 추가합니다. 표시 이름에 AI라고 적어 두면 알아보기 쉽습니다.
2. 이 계정으로 로그인해 **범위**를 AI가 맡을 페이지 트리의 최상위 페이지로 정하고 API 토큰을 만든 뒤 AI 도구에 넘깁니다.

이 토큰은 그 트리만 편집할 수 있습니다. 최상위 페이지를 만들거나 페이지를 트리 밖으로 옮길 수 없고, 다른 페이지는 계정 권한에 따라 읽기만 합니다. 트리에 [[permissions|페이지 권한]]이 설정되어 있다면 이 계정(또는 계정이 속한 그룹)에 쓰기 권한을 주세요. 범위를 지정한 토큰은 계정이 admin이어도 관리자 권한이 없습니다.

## AI에게 지식 베이스 관리 맡기기 (LLM Wiki)

LLM Wiki는 AI가 wiki를 계속 정리하게 하는 방식입니다. AI는 새 자료를 읽으면 관련 페이지를 고치고, 질문에는 wiki를 찾아 답하며, 주기적으로 링크를 점검합니다. JustWiki에서는 다음처럼 구성할 수 있습니다.

- **구성**: 최상위에 입구 겸 목차 페이지를 하나 두고, 그 아래에 "출처"(원본 자료. 추가만 하고 고치지 않음), AI가 쓰는 주제 페이지, 매번 정리한 내용을 적는 "기록" 페이지를 둡니다.
- **자료 추가**: `create_page`로 원문을 "출처" 아래에 저장하고, `search_pages`와 `read_page`로 관련 주제 페이지를 찾아 `edit_page`로 고친 뒤, 기록 페이지에 한 줄을 남깁니다.
- **질문에 답하기**: `find_passages`로 관련 구절을 찾고 `search_pages`와 `get_backlinks`로 다른 페이지도 찾은 뒤, 남길 만한 답은 새 페이지로 저장합니다.
- **점검**: `under`에 입구 페이지의 slug를 넣어 `find_orphan_pages`와 `find_broken_links`를 실행하고 빠진 링크를 채웁니다. 분류를 바꿀 때는 `set_page_tags`와 `move_page`를 씁니다.

이 규칙을 AI의 지시 파일(프로젝트의 `CLAUDE.md`나 `AGENTS.md` 등)에 적어 두면 AI가 매번 같은 구조로 정리합니다.

## MCP로 할 수 없는 일

휴지통에서 페이지를 복원하는 MCP 도구는 없고, `upload_media`는 1 MB 이하의 파일만 받습니다. 웹 화면에서 하거나, 같은 토큰으로 REST API를 쓰세요([[developer|개발자 가이드]] 참고). 위의 스킬이 Claude에게 그 방법을 알려 줍니다.
