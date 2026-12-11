# 管理員指南

這頁給負責維運 JustWiki 的管理員。安裝與部署步驟請看 [[install|安裝與部署]]；這裡說明裝好之後的日常管理。

管理員從側邊欄的 **管理** 進入以下功能。

## 網站設定

| 設定 | 說明 |
|------|------|
| 網站名稱 | 顯示在左上角與瀏覽器分頁 |
| 首頁 slug | 造訪 `/` 時導向的頁面；留空則顯示頁面列表 |
| 登入頁標題 / 副標題 | 登入畫面上的文字 |
| 公開頁面頁尾 | 匿名公開頁面底部的文字 |
| 登入有效期 | 登入後保持有效的天數（1–365），只影響之後的新登入 |
| 持續使用時自動延長登入 | 開啟後只要定期使用就不必重新登入 |
| 上傳檔案大小上限 | 單一媒體檔案上限（1–100 MB，預設 20） |
| 密碼最短長度 | 建立使用者、重設與修改密碼時套用（8–128） |
| 強制使用兩步驟驗證 | 不強制、只有管理員，或所有人。適用於密碼和 LDAP 登入；被要求但還沒設定的人，登入後會先被帶去設定。SSO 交給身分提供者自己的驗證 |

欄位留空會還原為內建預設值。

## 使用者

- **新增使用者** — 建立本機帳號並設定角色（admin / editor / viewer，見 [[permissions|權限與帳號]]）
- **以 Email 邀請** — 先用 email 建立帳號，對方用 Google / GitHub / 公司 SSO 登入時以 email 配對。系統不會寄信：你也會拿到一條 72 小時內有效的一次性連結，轉交給對方就能改用密碼登入。尚未登入過的使用者旁有 **設密碼連結**，可重新產生，舊連結隨即失效。啟用 LDAP 時不提供連結
- **停用** — 立即登出並禁止登入，頁面與歷史紀錄保留，之後可重新啟用
- **刪除** — 已刪除的帳號會列在「已刪除」分頁
- **重設兩步驟驗證** — 給手機和復原碼都弄丟的人用：清掉對方的兩步驟驗證並登出所有裝置，下次登入只需要密碼
- 重設密碼、停用帳號都會讓該使用者所有裝置上的登入失效

## 群組

建立群組、加入成員，之後可以在頁面權限裡整組授權。用 LDAP 時可以設定 `LDAP_SYNC_GROUPS=true` 從目錄同步群組。如果某些頁面的權限只列了這個群組，要先替那些頁面設定其他權限才能刪除群組，否則刪除後那些頁面會變成所有人都看得到。

## 範本

新增、編輯、刪除全站共用的頁面範本。內建四個：會議記錄、技術文件、問題排除、ADR。

## 媒體庫

- **圖片與檔案** — 列出所有上傳檔案、大小、被哪些頁面使用；可複製 Markdown 片段貼到別頁
- 勾選 **只顯示未使用** 可以只列出沒有頁面用到的檔案。標示 **未使用** 的檔案可以安全刪除；還被頁面引用的檔案無法刪除

## Webhook

頁面有變動時向外部網址 POST 一則 JSON，可接到 Slack、Discord、自動化流程等。可訂閱的事件：

| 事件 | 時機 |
|------|------|
| `page.created` | 頁面建立 |
| `page.updated` | 頁面更新 |
| `page.deleted` | 頁面刪除 |
| `page.review_due` | 頁面到了複查期限 |

送出的內容格式：

```json
{
  "event": "page.updated",
  "page": { "id": 12, "slug": "aB3xK9pQ", "title": "上線流程", "version": 7, "updated_at": "..." },
  "actor": { "id": 3, "username": "alice" },
  "changes": { }
}
```

為了安全，Webhook 網址不能指向內網或 localhost 位址。

## Email

在 `.env` 設定 SMTP（見下方「伺服器設定參考」）並重新啟動後，管理頁會出現 **Email** 區塊：

- **摘要寄送時間**：每日摘要在每天這個整點寄出，每週摘要在週一的同一時間寄出，時區依伺服器的 `TZ`
- **寄送測試信**：寄一封信到你個人設定中的 email，失敗時會直接顯示錯誤原因

摘要預設不寄，每個人在 **個人設定** 自行開啟。

## 備份與還原

**自動備份**：預設每 24 小時備份一次、保留最近 7 份，存在 `data/backups/`。格式和「下載備份」的 `.zip` 相同，可以直接拿來還原。在 管理 → 備份與還原 可以：

- 開關自動備份，調整間隔與保留份數
- 更改備份資料夾（伺服器上的絕對路徑），儲存前會先確認可以寫入
- 按 **立即備份** 馬上產生一份，或從備份紀錄下載任何一份

超過保留份數時，只會刪掉 JustWiki 自己命名的備份檔（`just-wiki-backup-….zip`），同一個資料夾裡的其他檔案不會被動到。

**升級前備份**：升級到新版、啟動時有資料庫遷移要執行，會先在備份資料夾留一份 `just-wiki-before-<新版號>-<時間>.zip`，再開始遷移。這份不受保留份數限制，不會被自動刪除；寫不出來時不會遷移，服務也不會啟動，log 會寫明原因與處理方式。要退回舊版時，把 image 換回原本的版本，再用這份備份還原（步驟見 [[install|安裝與部署]] 的「升級」）。

:::tip
備份和資料庫在同一顆磁碟上時，磁碟壞掉會一起遺失，管理頁會顯示提醒。把另一顆硬碟或 NAS 掛進容器，再把備份資料夾指過去：

```yaml
services:
  justwiki:
    volumes:
      - ./data:/app/data
      - /mnt/nas/justwiki-backups:/backups
```

重建容器後，到管理頁把備份資料夾改成 `/backups`。備份資料夾沒有掛在 volume 上時，管理頁也會提醒：這種資料夾在重建容器後就會消失。
:::

**備份到 S3、MinIO 或 FTP**：用 [rclone](https://rclone.org/) 把雲端儲存或 FTP 掛載成伺服器上的資料夾，再把備份資料夾指過去即可，JustWiki 不用另外設定。rclone 也支援 SFTP、WebDAV 等其他服務。

1. 用 `rclone config` 建立遠端，例如名為 `minio`、類型 S3 的遠端。
2. 掛載時一定要加 `--vfs-cache-mode writes`：

   ```bash
   rclone mount minio:justwiki-backups /mnt/justwiki-backups \
     --vfs-cache-mode writes --allow-other --daemon
   ```

3. 用 Docker 時，照上方的方式把 `/mnt/justwiki-backups` 掛進容器，再到管理頁把備份資料夾改成 `/backups`。

:::warning
- 沒加 `--vfs-cache-mode writes` 時，備份會以「disk I/O error」失敗：寫備份時需要在檔案中來回寫入，rclone 預設不支援。
- 備份完成後，rclone 會在幾秒內於背景上傳。這段時間不要卸載或停止 rclone：雲端上的檔案仍會是完整的，但這台機器之後可能讀到空的快取，導致下載和還原失敗。發生時先卸載，刪掉 rclone 的快取資料夾（預設是 `~/.cache/rclone/vfs` 與 `~/.cache/rclone/vfsMeta`），再重新掛載。
- Docker 以 root 執行，要加 `--allow-other`（`/etc/fuse.conf` 需開啟 `user_allow_other`）或用 root 掛載，容器才看得到內容；也要先掛載，再啟動容器。
:::

**Git 備份**：每隔一段時間把整個網站推送到一個 git 儲存庫，備份就放在另一台機器上。在 管理 → 備份與還原 → Git 備份 填入儲存庫的 HTTPS 網址、分支和可以推送的存取 token。內容有變動才會新增 commit，沒變動時不會推送。儲存庫裡有：

- `just-wiki.sql`：整個資料庫的 SQL 文字檔，包含頁面、歷史版本、帳號、權限、留言與設定
- `media/`：所有媒體檔
- `pages/`：每一頁的 Markdown，方便直接在 GitHub、Gitea 上閱讀；還原時用不到

:::warning
儲存庫裡有密碼雜湊、API token 雜湊、SSO 密鑰，以及用 `SECRET_KEY` 加密的兩步驟驗證金鑰，**務必設為私人**。Git 備份的存取 token 本身不會寫進備份。
:::

從 git 還原：clone 儲存庫，在裡面執行 `python3 restore.py`，會產生 `just-wiki-backup.zip`；再用下方的「從網頁還原」上傳，最後到 Git 備份重新填一次存取 token，同步目標的 token 也要各自重新填。還原到 `SECRET_KEY` 不同的伺服器時，所有人的驗證器驗證碼都會失效，要用復原碼登入，或請管理員重設兩步驟驗證。

**同步目標**：定期把一部分頁面推到 git 儲存庫，給唯讀的鏡像站讀取。到「管理 → 備份與還原 → 同步目標」新增目標，選擇要推送哪些頁面：某一頁和它底下的頁面，或所有公開頁面；再填入儲存庫的 HTTPS 網址、分支和存取 token。每個目標推到自己的儲存庫和分支，內容有變動才會新增 commit。儲存庫裡有：

- `<slug>.md`：一頁一個檔案，格式和 `jw` 命令列工具相同：front matter 寫標題、父頁和排序，接著是頁面的 Markdown
- `media/`：只有這些頁面用到的檔案
- `justwiki-sync.json`：格式版號，以及這個目標涵蓋哪些頁面

設了自己權限的頁面，連同它底下的頁面，一律不會推出去；目標會列出這些頁面，讓你知道哪些沒有推。帳號、權限、留言和歷史版本都只留在這個站上。

:::warning
推出去的內容會留在儲存庫的歷史裡。如果有頁面不該推出去，例如原本公開、後來改成限制的頁面，請在目標上按「重建歷史」：分支會換成只有一個 commit，內容是現在要推送的頁面。之前別人 clone 或 fork 的副本仍然留著舊內容。
:::

**從網頁備份**：管理 → 備份與還原 → **下載備份**，會得到一個包含資料庫與所有媒體檔的 `.zip`。

**從網頁還原**：上傳之前下載的 `.zip`，會 **取代目前所有資料**。

**從伺服器備份**：所有資料都在 `data/` 目錄（`just-wiki.db` 加上 `media/`），直接複製這個目錄就是完整備份。用原始碼執行時，`make backup` 會把資料庫複製到 `backup/` 並加上時間戳。

:::warning
JustWiki 使用 SQLite 的 WAL 模式。在伺服器上直接複製資料庫檔案時，請先停止服務，或連同 `just-wiki.db-wal` 一起複製；網頁上的「下載備份」會自動處理這件事。
:::

## 從其他工具匯入

管理 → **從 Markdown 匯入** 可以把 Markdown 資料夾、Obsidian、HackMD、Wiki.js 與 Notion 的內容搬進來。各來源怎麼匯出、會轉換哪些內容、怎麼保留 Wiki.js 的舊網址，見 [[migrate|從其他工具搬家]]。

## 網站匯出

管理 → **匯出靜態網站 (.zip)** 會把整個 wiki 轉成靜態 HTML 網站，解壓後用瀏覽器就能離線閱讀，適合封存或交付。

## 儀表板

側邊欄的 **儀表板** 顯示：

- 儲存空間：資料庫、媒體與磁碟剩餘容量
- 頁面數、使用者數
- 目前版本與是否有新版（預設不對外連線檢查；在 `.env` 設 `CHECK_UPDATES=true` 才會向 ghcr.io 查詢最新版）
- 執行環境與 SQLite 版本

## 回收桶

被刪除的頁面都在 **回收桶**。原作者或管理員可以還原；只有管理員能永久刪除。

## 伺服器設定參考

以下設定都寫在伺服器的 `.env`，改完重新啟動才會生效。完整清單與註解見 repo 裡的 [.env.example](https://github.com/PttCodingMan/JustWiki/blob/main/.env.example)。

**一般**

| 變數 | 說明 |
|------|------|
| `SECRET_KEY` | 登入憑證的簽章金鑰，也用來加密兩步驟驗證的金鑰，**必須更換**。之後再換掉的話，已綁定的驗證器都會失效，要用復原碼登入或請管理員重設 |
| `ADMIN_USER` / `ADMIN_PASS` | 第一個管理員帳號，預設 `admin` / `admin`；`ADMIN_PASS` **必須更換** |
| `PUBLIC_BASE_URL` | 對外網址，預設 `http://localhost:3000` |
| `ALLOWED_ORIGINS` | 允許送出寫入請求的來源，逗號分隔；預設只有 localhost |
| `TRUST_PROXY` | 前面有 reverse proxy 時設 `true`，預設 `false` |
| `TRUST_PROXY_HEADER` | 開啟 `TRUST_PROXY` 時從哪個標頭讀客戶端 IP：`x-forwarded-for`（預設）或 `x-real-ip`。只讀這一個標頭，proxy 必須覆寫或附加它 |
| `CSP_EXTRA_SCRIPT_SRC` | 額外允許載入的腳本來源，空白分隔，只接受 `https://` 主機；用在 proxy 會注入腳本的情況，例如 Cloudflare Web Analytics 要設 `https://static.cloudflareinsights.com` |
| `EXPOSE_API_DOCS` | 公開 API 文件（`/docs`、`/redoc`）與 `/openapi.json`，預設 `true`；對外的站台不需要時可設 `false` |
| `COOKIE_SECURE` | 強制安全 cookie，預設 `false`；對外網址是 https 時會自動開啟 |
| `HSTS_INCLUDE_SUBDOMAINS` | HTTPS 時讓 HSTS 一併套用到所有子網域（一年內瀏覽器對子網域只走 HTTPS），預設 `false`；確定子網域都有有效 HTTPS 才開 |
| `ANONYMOUS_READ` | 未登入也能閱讀整個 wiki，預設 `false` |
| `CHECK_UPDATES` | 儀表板向 ghcr.io 檢查新版本，預設 `false` |

**SSO（OIDC）**

| 變數 | 說明 |
|------|------|
| `OIDC_ENABLED` | 啟用 SSO |
| `OIDC_PROVIDERS` | 要提供的登入方式，例如 `google,github,generic` |
| `OIDC_GOOGLE_CLIENT_ID` / `_SECRET` | Google OAuth 用戶端 |
| `OIDC_GITHUB_CLIENT_ID` / `_SECRET` | GitHub OAuth App |
| `OIDC_GENERIC_NAME` / `_CLIENT_ID` / `_CLIENT_SECRET` / `_DISCOVERY` | 其他 OIDC 服務（Keycloak、Authentik、Okta…） |
| `OIDC_ALLOW_SIGNUP` | 首次登入自動建立帳號（預設關閉，只有被邀請的人能登入） |
| `OIDC_ALLOWED_EMAILS` / `OIDC_ALLOWED_EMAIL_DOMAINS` / `OIDC_REQUIRED_GROUPS` | 限制誰可以登入 |
| `OIDC_DEFAULT_ROLE` | 自動建立的帳號角色，預設 `editor` |

在 IdP 註冊的 Redirect URI 是 `{對外網址}/api/auth/oauth/{google|github|generic}/callback`。

**LDAP / Active Directory**

| 變數 | 說明 |
|------|------|
| `LDAP_ENABLED` | 啟用 LDAP 登入 |
| `LDAP_SERVER` | 必須是 `ldaps://`，不接受明文 `ldap://` |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | 查詢用的服務帳號 |
| `LDAP_USER_BASE` / `LDAP_USER_FILTER` | 使用者搜尋範圍與條件 |
| `LDAP_ATTR_EMAIL` / `LDAP_ATTR_DISPLAY_NAME` | 屬性對應 |
| `LDAP_SYNC_GROUPS` / `LDAP_GROUP_BASE` / `LDAP_GROUP_FILTER` | 同步群組 |
| `LDAP_ADMIN_GROUPS` | 屬於這些群組的人自動成為管理員 |

:::info
啟用 OIDC 或 LDAP 時，網站必須走 HTTPS（`COOKIE_SECURE=true` 或對外網址是 `https://`），否則服務會拒絕啟動。
:::

**Email**

| 變數 | 說明 |
|------|------|
| `SMTP_HOST` / `SMTP_PORT` | 寄信伺服器；沒設 `SMTP_HOST` 時 Email 功能整個關閉 |
| `SMTP_USER` / `SMTP_PASSWORD` | 登入帳號密碼，不需要登入就留空 |
| `SMTP_FROM` | 寄件人地址，預設同 `SMTP_USER` |
| `SMTP_TLS` | `starttls`（預設，通常搭配 587）、`ssl`（465）或 `none` |
| `TZ` | 伺服器時區，例如 `Asia/Taipei`，決定摘要寄送時間 |

**匿名瀏覽** 見 [[permissions|權限與帳號]]；透過 MCP 串接 AI 工具見 [[mcp|AI 工具（MCP）]]。
