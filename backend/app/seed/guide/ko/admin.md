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

그룹을 만들고 구성원을 추가한 뒤, 페이지 권한에서 그룹 전체에 접근 권한을 줄 수 있습니다. LDAP를 쓴다면 `LDAP_SYNC_GROUPS=true`로 디렉터리의 그룹을 동기화합니다. 어떤 페이지의 권한에 이 그룹만 있으면, 그 페이지들에 다른 권한을 먼저 설정해야 그룹을 삭제할 수 있습니다. 그대로 삭제하면 그 페이지들이 모두에게 열리기 때문입니다.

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

**자동 백업**: 기본적으로 24시간마다 백업하고 최근 7개를 `data/backups/`에 보관합니다. **백업 다운로드**의 `.zip`과 같은 형식이라 그대로 복원에 쓸 수 있습니다. 관리 → 백업 및 복원에서 다음을 할 수 있습니다.

- 자동 백업 켜고 끄기, 간격과 보관 개수 변경
- 백업 폴더(서버의 절대 경로) 변경. 저장하기 전에 쓸 수 있는지 확인합니다
- **지금 백업**으로 바로 백업하거나, 목록에서 원하는 백업 다운로드

보관 개수를 넘으면 JustWiki가 직접 이름 붙인 파일(`just-wiki-backup-….zip`)만 삭제하고, 같은 폴더의 다른 파일은 건드리지 않습니다.

**업그레이드 전 백업**: 새 버전이 시작할 때 실행할 데이터베이스 마이그레이션이 있으면, 먼저 백업 폴더에 `just-wiki-before-<새 버전>-<시각>.zip`을 만든 뒤 마이그레이션합니다. 이 파일은 보관 개수에 포함되지 않아 자동으로 삭제되지 않습니다. 만들지 못하면 마이그레이션하지 않고 서버도 시작하지 않으며, 로그에 원인과 해결 방법이 남습니다. 이전 버전으로 돌아가려면 이미지를 원래 버전으로 바꾼 뒤 이 백업으로 복원합니다(절차는 [[install|설치와 배포]]의 "업그레이드").

:::tip
백업이 데이터베이스와 같은 디스크에 있으면 디스크가 고장 날 때 함께 사라지므로 관리 페이지에 안내가 표시됩니다. 다른 디스크나 NAS를 컨테이너에 마운트하고 백업 폴더를 그쪽으로 지정하세요.

```yaml
services:
  justwiki:
    volumes:
      - ./data:/app/data
      - /mnt/nas/justwiki-backups:/backups
```

컨테이너를 다시 만든 뒤 관리 페이지에서 백업 폴더를 `/backups`로 바꿉니다. 폴더가 마운트된 볼륨에 있지 않을 때도, 컨테이너를 다시 만들면 사라지므로 관리 페이지에 안내가 표시됩니다.
:::

**S3, MinIO, FTP로 백업**: [rclone](https://rclone.org/)으로 버킷이나 FTP 서버를 서버의 폴더로 마운트한 뒤, 백업 폴더를 그곳으로 지정하면 됩니다. JustWiki에서 따로 설정할 것은 없습니다. rclone은 SFTP, WebDAV 등 다른 서비스도 지원합니다.

1. `rclone config`로 리모트를 만듭니다. 예: 이름이 `minio`인 S3 리모트.
2. 마운트할 때는 반드시 `--vfs-cache-mode writes`를 붙입니다.

   ```bash
   rclone mount minio:justwiki-backups /mnt/justwiki-backups \
     --vfs-cache-mode writes --allow-other --daemon
   ```

3. Docker를 쓴다면 위의 방법으로 `/mnt/justwiki-backups`를 컨테이너에 마운트한 뒤, 관리 페이지에서 백업 폴더를 `/backups`로 바꿉니다.

:::warning
- `--vfs-cache-mode writes`가 없으면 백업이 "disk I/O error"로 실패합니다. 백업을 쓸 때는 파일 안을 오가며 써야 하는데, rclone은 기본적으로 이를 지원하지 않습니다.
- 백업이 끝나면 rclone은 몇 초 뒤 백그라운드에서 업로드합니다. 그동안 마운트를 해제하거나 rclone을 멈추지 마세요. 버킷의 파일은 온전하지만, 이 서버가 나중에 빈 캐시 파일을 읽어 다운로드와 복원이 실패할 수 있습니다. 그런 경우 마운트를 해제하고 rclone 캐시 폴더(기본값 `~/.cache/rclone/vfs`와 `~/.cache/rclone/vfsMeta`)를 지운 뒤 다시 마운트하세요.
- Docker는 root로 실행되므로 `--allow-other`(`/etc/fuse.conf`에서 `user_allow_other` 활성화 필요)를 붙이거나 root로 마운트해야 컨테이너에서 내용이 보입니다. 컨테이너를 시작하기 전에 마운트하세요.
:::

**Git 백업**: 사이트 전체를 정기적으로 git 저장소에 푸시해 다른 머신에 백업을 둡니다. 관리 → 백업 및 복원 → Git 백업에서 저장소의 HTTPS 주소, 브랜치, 푸시할 수 있는 액세스 토큰을 입력합니다. 변경이 있을 때만 커밋이 추가됩니다. 저장소에는 다음이 들어 있습니다.

- `just-wiki.sql`: 데이터베이스 전체를 담은 SQL 텍스트. 페이지, 이전 버전, 계정, 권한, 댓글, 설정을 포함합니다
- `media/`: 모든 미디어 파일
- `pages/`: 각 페이지의 Markdown. GitHub나 Gitea에서 바로 읽을 수 있으며 복원에는 쓰이지 않습니다

:::warning
저장소에는 비밀번호 해시, API 토큰 해시, SSO 비밀이 들어 있으니 **반드시 비공개로 두세요**. Git 백업의 액세스 토큰 자체는 기록되지 않습니다.
:::

git에서 복원하려면 저장소를 클론하고 그 안에서 `python3 restore.py`를 실행합니다. `just-wiki-backup.zip`이 생기면 아래 "웹 UI에서 복원"으로 업로드하고, 마지막으로 Git 백업에서 액세스 토큰을 다시 입력합니다.

**웹 UI에서 백업**: 관리 → 백업 및 복원 → **백업 다운로드**를 누르면 데이터베이스와 모든 미디어 파일이 담긴 `.zip`을 받습니다.

**웹 UI에서 복원**: 백업 `.zip`을 업로드합니다. **현재 모든 데이터를 대체**하니 주의하세요.

**서버에서 백업**: 모든 데이터는 `data/` 디렉터리(`just-wiki.db`와 `media/`)에 있으므로, 이 디렉터리를 복사하면 완전한 백업이 됩니다. 소스에서 실행 중이라면 `make backup`으로 데이터베이스를 타임스탬프와 함께 `backup/`에 복사할 수 있습니다.

:::warning
JustWiki는 SQLite를 WAL 모드로 사용합니다. 서버에서 데이터베이스 파일을 복사할 때는 먼저 서비스를 멈추거나 `just-wiki.db-wal`도 함께 복사하세요. UI의 **백업 다운로드**는 이 부분을 알아서 처리합니다.
:::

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
