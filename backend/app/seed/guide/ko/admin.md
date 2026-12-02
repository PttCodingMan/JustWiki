# 관리자 가이드

이 페이지는 JustWiki를 운영하는 사람을 위한 것입니다. 설치와 배포는 [[install|설치와 배포]]에서 다루고, 여기서는 설치를 마친 뒤의 일상적인 관리를 설명합니다.

관리자는 사이드바의 **관리**에서 아래 기능에 접근합니다.

## 사이트 설정

| 설정 | 의미 |
|------|------|
| 사이트 이름 | 왼쪽 위와 브라우저 탭에 표시됩니다 |
| 홈페이지 slug | `/`로 접속했을 때 이동할 페이지. 비워 두면 페이지 목록을 표시합니다 |
| 로그인 제목 / 부제목 | 로그인 화면에 표시되는 문구 |
| 공개 페이지 푸터 텍스트 | 익명 공개 페이지의 푸터 |
| 로그인 세션 유지 기간 | 로그인이 유지되는 일수(1–365). 새 로그인부터 적용됩니다 |
| 사용 중에는 로그인 자동 연장 | 접속할 때마다 세션을 연장합니다 |
| 업로드 파일 크기 제한 | 파일당 미디어 크기 제한(1–100 MB, 기본값 20) |
| 비밀번호 최소 길이 | 사용자 생성, 비밀번호 재설정 및 변경 시 적용됩니다(8–128) |

항목을 비워 두면 기본값으로 돌아갑니다.

## 사용자

- **+ 사용자 추가** — 역할(admin / editor / viewer, [[permissions|권한과 계정]] 참고)을 지정해 로컬 계정을 만듭니다
- **초대 (SSO)** — 이메일로 계정을 미리 만들어 둡니다. 그 사람이 Google / GitHub / 회사 SSO로 로그인하면 이 계정과 매칭됩니다
- **비활성화** — 사용자를 로그아웃시키고 로그인을 막습니다. 페이지와 기록은 그대로 남으며, 다시 활성화할 수 있습니다
- **삭제** — 삭제된 계정은 "삭제됨" 탭에 표시됩니다
- 비밀번호를 재설정하거나 계정을 비활성화하면 그 사용자는 모든 기기에서 로그아웃됩니다

## 그룹

그룹을 만들고 구성원을 추가한 뒤, 페이지 권한에서 그룹 전체에 접근 권한을 줄 수 있습니다. LDAP를 쓴다면 `LDAP_SYNC_GROUPS=true`로 디렉터리의 그룹을 동기화합니다.

## 템플릿

사이트 전체에서 쓰는 페이지 템플릿을 추가, 편집, 삭제합니다. 기본으로 회의록, 기술 문서, Troubleshooting, ADR의 네 가지가 제공됩니다.

## 라이브러리

- **이미지 및 파일** — 업로드된 모든 파일과 크기, 사용 중인 페이지를 보여 줍니다. Markdown 스니펫을 복사해 다른 곳에서 다시 쓸 수 있습니다
- **다이어그램** — 모든 Draw.io 다이어그램과 사용 위치를 보여 줍니다
- **미사용**으로 표시된 파일은 안심하고 삭제할 수 있습니다. 페이지에서 아직 참조 중인 파일은 삭제할 수 없습니다

## 웹훅

페이지가 바뀌면 Slack, Discord, 자동화 도구 같은 외부 URL로 JSON 메시지를 POST합니다. 구독할 수 있는 이벤트는 다음과 같습니다.

| 이벤트 | 발생 시점 |
|--------|-----------|
| `page.created` | 페이지가 만들어졌을 때 |
| `page.updated` | 페이지가 업데이트되었을 때 |
| `page.deleted` | 페이지가 삭제되었을 때 |
| `page.review_due` | 페이지의 검토 기한이 되었을 때 |

페이로드:

```json
{
  "event": "page.updated",
  "page": { "id": 12, "slug": "aB3xK9pQ", "title": "배포 절차", "version": 7, "updated_at": "..." },
  "actor": { "id": 3, "username": "alice" },
  "changes": { }
}
```

보안을 위해 웹훅 URL은 사설 네트워크나 localhost 주소를 가리킬 수 없습니다.

## 이메일

`.env`에 SMTP를 설정하고(아래 "서버 설정 참고" 참조) 재시작하면 관리 페이지에 **이메일** 섹션이 나타납니다.

- **요약 발송 시각**: 일일 요약은 매일 이 시각에, 주간 요약은 월요일 같은 시각에 보냅니다. 시간대는 서버의 `TZ`를 따릅니다
- **테스트 메일 보내기**: 내 프로필의 주소로 메일을 보내고, 실패하면 오류 내용을 보여 줍니다

요약은 기본적으로 꺼져 있으며 각 사용자가 **프로필**에서 켭니다.

## 백업 및 복원

**웹 UI에서 백업**: 관리 → 백업 및 복원 → **백업 다운로드**를 누르면 데이터베이스와 모든 미디어 파일이 담긴 `.zip`을 받습니다.

**웹 UI에서 복원**: 백업 `.zip`을 업로드합니다. **현재 모든 데이터를 대체**하니 주의하세요.

**서버에서 백업**: 모든 데이터는 `data/` 디렉터리(`just-wiki.db`와 `media/`)에 있으므로, 이 디렉터리를 복사하면 완전한 백업이 됩니다. 소스에서 실행 중이라면 `make backup`으로 데이터베이스를 타임스탬프와 함께 `backup/`에 복사할 수 있습니다.

:::warning
JustWiki는 SQLite를 WAL 모드로 사용합니다. 서버에서 데이터베이스 파일을 복사할 때는 먼저 서비스를 멈추거나 `just-wiki.db-wal`도 함께 복사하세요. UI의 **백업 다운로드**는 이 부분을 알아서 처리합니다.
:::

## 다른 도구에서 가져오기

관리 → **Markdown에서 가져오기**에서 `.zip`(또는 단일 `.md`)을 올리고 가져올 위치의 페이지를 고릅니다.

지원하는 원본:

| 원본 | 변환되는 내용 |
| --- | --- |
| **Markdown 폴더** (GitHub, MkDocs, Docusaurus…) | 폴더 → 상위 페이지(`index.md` / `README.md`가 폴더 페이지가 됨), 상대 `.md` 링크 → 위키링크, 이미지와 첨부 파일 → 미디어 라이브러리, 흔히 쓰는 HTML → Markdown, `:::note` 형식의 admonition |
| **Obsidian 볼트** (`.obsidian/`으로 자동 감지) | `[[notes]]`, 별칭, `![[images]]`, `![[note]]` 임베드, `> [!note]` 콜아웃, `#tags`, `%%comments%%`, 볼트의 Strict line breaks 설정에 따른 줄바꿈 |
| **HackMD / HedgeDoc** | 첫 번째 H1을 제목으로, `###### tags:`, `:::success` / `:::spoiler`, `{%youtube %}` 형식의 임베드, `[TOC]` |
| **Wiki.js 2.x** (Local File System 또는 Git 스토리지 폴더, 자동 감지) | 페이지 경로 → 계층 구조, `title` / `tags` 메타데이터, 절대 링크와 `/uploads` 이미지, 로케일 폴더, `{.is-info}` 콜아웃, 비주얼 편집기의 `.html` 페이지는 Markdown으로 변환, `diagram` 블록 → SVG 이미지 |
| **Notion** (설정 → 내보내기에서 "Markdown & CSV", 하위 페이지 포함. 내려받은 zip 그대로, 자동 감지) | 페이지 계층(제목에서 ID 제거), 여러 개로 나뉜 내보내기, 페이지 간 링크와 내보낸 페이지를 가리키는 `notion.so` 링크, 이미지, 콜아웃, 데이터베이스 → 표 페이지(모든 속성)와 그 아래 각 행의 페이지, 관계 값 → 링크 |

업로드에 대상 페이지가 없는 링크는 텍스트로 남고 가져오기 보고서에 나열됩니다. 페이지는 가져오기를 실행한 관리자 이름으로 알림 없이 만들어지며, 원래 작성자, 시각, 기록은 옮겨지지 않습니다.

Wiki.js에서 가져온 페이지는 원래 URL을 기억합니다. 기존 Wiki.js 도메인이 JustWiki를 가리키도록 바꾸면 예전 링크(예: `/en/guide/setup`)가 해당 페이지로 자동 이동하므로, 북마크나 다른 곳에 붙여 둔 링크도 그대로 쓸 수 있습니다. JustWiki 자체 경로(예: `/search`)와 겹치는 예전 URL은 이동되지 않으며 가져오기 보고서에 나열됩니다.

## 사이트 내보내기

**정적 사이트 내보내기 (.zip)** 버튼을 누르면 위키 전체를 정적 HTML 사이트로 내보냅니다. 압축을 풀면 브라우저에서 오프라인으로 읽을 수 있어, 보관하거나 인계할 때 좋습니다.

## 대시보드

사이드바의 **대시보드**에는 다음이 표시됩니다.

- 저장소: 데이터베이스, 미디어, 디스크 여유 공간
- 페이지 수와 사용자 수
- 실행 중인 버전과 새 버전 여부(기본적으로 외부에 확인하지 않습니다. 최신 버전을 ghcr.io에 조회하려면 `.env`에 `CHECK_UPDATES=true`를 설정하세요)
- 런타임과 SQLite 버전

## 휴지통

삭제된 페이지는 **휴지통**에 있습니다. 원래 작성자나 관리자가 복원할 수 있으며, 영구 삭제는 관리자만 할 수 있습니다.

## 서버 설정 참고

다음 설정은 서버의 `.env`에 있으며, 재시작 후 적용됩니다. 설명이 달린 전체 목록은 [.env.example](https://github.com/PttCodingMan/JustWiki/blob/main/.env.example)에 있습니다.

**SSO (OIDC)**

| 변수 | 의미 |
|------|------|
| `OIDC_ENABLED` | SSO 켜기 |
| `OIDC_PROVIDERS` | 제공할 로그인 방식. 예: `google,github,generic` |
| `OIDC_GOOGLE_CLIENT_ID` / `_SECRET` | Google OAuth 클라이언트 |
| `OIDC_GITHUB_CLIENT_ID` / `_SECRET` | GitHub OAuth App |
| `OIDC_GENERIC_NAME` / `_CLIENT_ID` / `_CLIENT_SECRET` / `_DISCOVERY` | 그 밖의 OIDC 공급자(Keycloak, Authentik, Okta…) |
| `OIDC_ALLOW_SIGNUP` | 첫 로그인 때 계정 생성(기본값은 꺼짐: 초대된 사용자만) |
| `OIDC_ALLOWED_EMAILS` / `OIDC_ALLOWED_EMAIL_DOMAINS` / `OIDC_REQUIRED_GROUPS` | 로그인할 수 있는 사람 제한 |
| `OIDC_DEFAULT_ROLE` | 자동 생성된 계정의 역할. 기본값 `editor` |

공급자 쪽에는 `{공개 URL}/api/auth/oauth/{google|github|generic}/callback`을 리디렉션 URI로 등록하세요.

**LDAP / Active Directory**

| 변수 | 의미 |
|------|------|
| `LDAP_ENABLED` | LDAP 로그인 켜기 |
| `LDAP_SERVER` | 반드시 `ldaps://`여야 하며, 일반 `ldap://`는 거부됩니다 |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | 조회에 사용할 서비스 계정 |
| `LDAP_USER_BASE` / `LDAP_USER_FILTER` | 사용자를 찾을 위치와 방법 |
| `LDAP_ATTR_EMAIL` / `LDAP_ATTR_DISPLAY_NAME` | 속성 매핑 |
| `LDAP_SYNC_GROUPS` / `LDAP_GROUP_BASE` / `LDAP_GROUP_FILTER` | 그룹 동기화 |
| `LDAP_ADMIN_GROUPS` | 이 그룹의 구성원은 관리자가 됩니다 |

:::info
OIDC나 LDAP를 켜면 사이트를 HTTPS로 제공해야 합니다(`COOKIE_SECURE=true` 또는 `https://` 공개 URL). 그렇지 않으면 시작되지 않습니다.
:::

**이메일**

| 변수 | 설명 |
|------|------|
| `SMTP_HOST` / `SMTP_PORT` | 메일 서버. `SMTP_HOST`가 없으면 이메일 기능이 모두 꺼짐 |
| `SMTP_USER` / `SMTP_PASSWORD` | 로그인 정보. 필요 없으면 비워 둠 |
| `SMTP_FROM` | 보내는 사람 주소. 기본값은 `SMTP_USER` |
| `SMTP_TLS` | `starttls`(기본, 보통 587), `ssl`(465), `none` |
| `TZ` | 서버 시간대(예: `Asia/Seoul`). 요약 발송 시각에 쓰임 |

익명 읽기는 [[permissions|권한과 계정]]에, MCP로 AI 도구를 연결하는 방법은 [[mcp|AI 도구(MCP)]]에 있습니다.
