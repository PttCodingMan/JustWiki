# 개발자 가이드

이 페이지는 다른 도구를 JustWiki에 연결하는 방법을 다룹니다. REST API, MCP로 연결하는 AI 도구, 명령줄 클라이언트 `jw`가 그 대상입니다. JustWiki 자체를 개발하려면 [README](https://github.com/PttCodingMan/JustWiki/blob/main/README.en.md#contributing)(영어)의 "Contributing"을 참고하세요.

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
