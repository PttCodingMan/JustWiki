# 관리자 가이드

이 페이지는 JustWiki를 운영하는 사람을 위한 것입니다. 설치와 배포는 [[install|설치와 배포]]에서 다루고, 여기서는 설치를 마친 뒤의 일상적인 관리를 설명합니다.

관리자는 사이드바의 **관리**에서 아래 기능에 접근합니다.

## 사이트 설정

| 설정 | 의미 |
|------|------|
| 사이트 이름 | 왼쪽 위와 브라우저 탭에 표시됩니다 |
| 홈페이지 | `/`로 접속했을 때 열리는 페이지. 주소의 코드(`/page/<코드>`)로 입력합니다. 비워 두면 `/`는 방문자 언어의 환영 편지를 열고, 편지를 삭제한 뒤에는 페이지 목록을 표시합니다 |
| 로그인 제목 / 부제목 | 로그인 화면에 표시되는 문구 |
| 공개 페이지 푸터 텍스트 | 익명 공개 페이지의 푸터 |
| 로그인 세션 유지 기간 | 로그인이 유지되는 일수(1–365). 새 로그인부터 적용됩니다 |
| 사용 중에는 로그인 자동 연장 | 접속할 때마다 세션을 연장합니다 |
| 업로드 파일 크기 제한 | 파일당 미디어 크기 제한(1–100 MB, 기본값 20) |
| 비밀번호 최소 길이 | 사용자 생성, 비밀번호 재설정 및 변경 시 적용됩니다(8–128) |
| 2단계 인증 필수 | 필수 아님, 관리자만, 모든 사용자 중에서 고릅니다. 비밀번호와 LDAP 로그인에 적용되며, 대상자 중 아직 설정하지 않은 사람은 로그인 직후 설정 화면으로 안내됩니다. SSO는 ID 공급자의 자체 확인을 따릅니다. |

항목을 비워 두면 기본값으로 돌아갑니다. 2단계 인증 설정 방법은 [[profile|개인 설정]]에 있습니다.

## 사용자

- **+ 사용자 추가** — 역할(admin / editor / viewer, [[permissions|권한과 계정]] 참고)을 지정해 로컬 계정을 만듭니다
- **이메일로 초대** — 이메일로 계정을 미리 만들어 둡니다. 그 사람이 Google / GitHub / 회사 SSO로 로그인하면 이 계정과 매칭됩니다. 이메일은 발송되지 않습니다. 대신 72시간 동안 유효한 일회용 링크가 표시되며, 이를 전달하면 비밀번호를 설정할 수 있습니다. 아직 로그인한 적 없는 사용자의 **설정 링크**로 새로 만들 수 있으며, 이전 링크는 더 이상 쓸 수 없습니다. LDAP가 켜져 있으면 링크를 제공하지 않습니다
- **비활성화** — 사용자를 로그아웃시키고 로그인을 막습니다. 페이지와 기록은 그대로 남으며, 다시 활성화할 수 있습니다
- **삭제** — 사용자명을 풀어 주고 그 사람의 페이지와 작성자 정보는 그대로 둡니다. 삭제된 계정은 "삭제됨" 탭에 표시되며, 거기서 **복원**으로 되돌릴 수 있습니다. 그 사이 다른 사람이 같은 사용자명을 쓰고 있으면 새 사용자명을 고릅니다
- **이메일 확인** — 계정의 이메일 주소가 확인되지 않았을 때 표시됩니다. 예를 들어 본인이 프로필에서 이메일을 바꾼 경우입니다. SSO는 주소가 확인된 경우에만 로그인을 기존 계정에 이메일로 연결합니다. 관리자가 지정한 주소, 초대, LDAP 계정은 이미 확인된 상태입니다
- **2단계 인증 초기화** — 휴대폰과 복구 코드를 모두 잃어버린 사람을 위한 기능입니다. 2단계 인증을 해제하고 모든 기기에서 로그아웃시키므로, 다음 로그인은 비밀번호만 있으면 됩니다. 그 뒤 [[profile|개인 설정]]에서 다시 설정할 수 있습니다
- 비밀번호를 재설정하거나 계정을 비활성화하면 그 사용자는 모든 기기에서 로그아웃됩니다

## 그룹

그룹을 만들고 구성원을 추가한 뒤, 페이지 권한에서 그룹 전체에 접근 권한을 줄 수 있습니다. LDAP를 쓴다면 `LDAP_SYNC_GROUPS=true`로 디렉터리의 그룹을 동기화합니다. 어떤 페이지의 권한에 이 그룹만 있으면, 그 페이지들에 다른 권한을 먼저 설정해야 그룹을 삭제할 수 있습니다. 그대로 삭제하면 그 페이지들이 모두에게 열리기 때문입니다.

## 템플릿

사이트 전체에서 쓰는 페이지 템플릿을 추가, 편집, 삭제합니다. 기본으로 제공되는 네 가지는 [[organize|페이지 정리]]에 나와 있습니다.

## 라이브러리

- 업로드된 모든 파일을 크기, 사용 중인 페이지와 함께 보여 줍니다. Markdown 스니펫을 복사해 다른 곳에서 다시 쓸 수 있습니다
- **미사용만 표시**를 선택하면 어떤 페이지에서도 쓰지 않는 파일만 보입니다. **미사용**으로 표시된 파일은 안심하고 삭제할 수 있습니다. 페이지에서 아직 참조 중인 파일은 삭제할 수 없습니다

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

백업 다운로드와 복원, 자동 백업, 업그레이드 전 백업, S3나 git 저장소로의 백업, 페이지를 미러 사이트에 푸시하는 동기화 대상은 모두 [[backup|백업 및 복원]]에 있습니다.

## 다른 도구에서 가져오기

관리 → **Markdown에서 가져오기**로 Markdown 폴더, Obsidian, HackMD, Wiki.js, Notion의 내용을 가져올 수 있습니다. 원본별 내보내기 방법, 변환되는 내용, Wiki.js의 예전 URL을 유지하는 방법은 [[migrate|다른 도구에서 옮겨오기]]를 보세요.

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

다음 설정은 서버의 `.env`에 있으며, 재시작 후 적용됩니다. 모든 설정을 설명하는 곳은 이 페이지뿐입니다. [.env.example](https://github.com/PttCodingMan/JustWiki/blob/main/.env.example)에는 같은 설정이 주석과 함께 들어 있어 그대로 복사해 쓸 수 있습니다.

**일반**

| 변수 | 설명 |
|------|------|
| `SECRET_KEY` | 로그인 세션 서명 키이며, 2단계 인증 키를 암호화하는 데도 씁니다. **반드시 바꾸세요**. 나중에 바꾸면 등록된 인증 앱이 모두 쓸 수 없게 되어, 복구 코드로 로그인하거나 관리자에게 재설정을 요청해야 합니다 |
| `ADMIN_USER` / `ADMIN_PASS` | 첫 관리자 계정. 기본값은 `admin` / `admin`이며 `ADMIN_PASS`는 **반드시 바꾸세요** |
| `PUBLIC_BASE_URL` | 사람들이 위키에 접속하는 주소이며 SSO 리디렉션과 링크에 쓰입니다. 기본값 `http://localhost:8000`은 개발 서버에만 맞습니다. Docker에서는 실제로 쓰는 주소(예: `http://localhost:3000`, `https://wiki.example.com`)로 설정하세요 |
| `PUBLIC_BASE_URL_DOCKER` | 저장소의 `docker-compose.yml`을 쓸 때만 해당하며, compose가 이 값으로 `PUBLIC_BASE_URL`을 설정합니다. 기본값은 `http://localhost:3000` |
| `ALLOWED_ORIGINS` | 쓰기 요청을 허용할 출처, 쉼표로 구분. 기본값은 localhost만 |
| `TRUST_PROXY` | 앞단에 리버스 프록시가 있으면 `true`로 두어 로그인 횟수 제한이 방문자의 실제 IP를 보게 합니다. 기본값은 `false`. 프록시가 없으면 꺼 두세요. 그렇지 않으면 클라이언트가 IP를 속일 수 있습니다 |
| `TRUST_PROXY_HEADER` | `TRUST_PROXY`가 켜져 있을 때 클라이언트 IP를 읽을 헤더: `x-forwarded-for`(기본값) 또는 `x-real-ip`. 이 헤더 하나만 읽으므로 프록시가 이 헤더를 덮어쓰거나 덧붙여야 합니다 |
| `TRUST_PROXY_HOPS` | `X-Forwarded-For`를 읽을 때 JustWiki 앞에 있는 신뢰할 프록시의 수. 기본값은 `1`. 프록시를 여러 단 연결할 때만 올리세요 |
| `CSP_EXTRA_SCRIPT_SRC` | 추가로 허용할 스크립트 출처, 공백으로 구분한 `https://` 호스트만 가능. 프록시가 페이지에 스크립트를 넣는 경우에 씁니다(예: Cloudflare Web Analytics는 `https://static.cloudflareinsights.com`) |
| `EXPOSE_API_DOCS` | API 문서(`/docs`, `/redoc`)와 `/openapi.json` 공개. 기본값은 `true`이며, 외부에 공개한 사이트에서 필요 없으면 `false` |
| `COOKIE_SECURE` | 보안 쿠키 강제. 기본값은 `false`이며, 공개 URL이 https면 자동으로 켜집니다 |
| `HSTS_INCLUDE_SUBDOMAINS` | HTTPS에서 HSTS를 모든 하위 도메인에도 적용(브라우저가 1년 동안 하위 도메인에 HTTPS로만 접속). 기본값은 `false`이며, 모든 하위 도메인에 유효한 HTTPS가 있을 때만 켜세요 |
| `ANONYMOUS_READ` | 로그인하지 않은 사람도 위키 전체를 읽을 수 있게 합니다. 기본값은 `false` |
| `CHECK_UPDATES` | 대시보드에서 ghcr.io의 새 버전을 확인합니다. 기본값은 `false`이므로 오프라인 설치는 외부에 접속하지 않습니다 |
| `UPDATE_CHECK_IMAGE` | 업데이트 확인이 태그를 읽는 이미지. 기본값은 `pttcodingman/justwiki` |
| `VIEW_DEDUP_MINUTES` | 같은 사람이 이 시간(분) 안에 같은 페이지를 다시 보면 한 번으로 셉니다. 기본값은 `30` |
| `DATA_DIR` / `DB_PATH` / `MEDIA_DIR` | 데이터 폴더, 데이터베이스, 미디어가 있는 위치. Docker 이미지는 `/app/data`로 설정해 두며, 소스에서 실행할 때만 바꾸세요 |

로그인하지 않은 사람이 할 수 있는 일과 할 수 없는 일은 [[permissions|권한과 계정]]에 있습니다.

**SSO (OIDC)**

| 변수 | 의미 |
|------|------|
| `OIDC_ENABLED` | SSO 켜기 |
| `OIDC_PROVIDERS` | 제공할 로그인 방식. 예: `google,github,generic` |
| `OIDC_GOOGLE_CLIENT_ID` / `_SECRET` | Google OAuth 클라이언트 |
| `OIDC_GOOGLE_DISCOVERY` | Google의 디스커버리 URL. 기본값이 Google 공식 주소이며 바꿀 일은 드뭅니다 |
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
| `LDAP_TLS_VERIFY` | LDAP 서버의 인증서를 확인합니다. 기본값은 `true`. 자체 서명 인증서를 쓰는 테스트 서버에서만 끄세요 |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | 조회에 사용할 서비스 계정 |
| `LDAP_USER_BASE` / `LDAP_USER_FILTER` | 사용자를 찾을 위치와 방법 |
| `LDAP_ATTR_EMAIL` / `LDAP_ATTR_DISPLAY_NAME` | 속성 매핑 |
| `LDAP_DEFAULT_ROLE` | 첫 LDAP 로그인 때 만들어지는 계정의 역할. 기본값은 `editor`. 이후 로그인에서는 그룹 동기화가 실행될 때(`LDAP_SYNC_GROUPS`가 켜져 있고 `LDAP_GROUP_BASE`가 설정된 경우)만 역할이 바뀌며, 그렇지 않으면 JustWiki에서 설정한 역할이 유지됩니다 |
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
