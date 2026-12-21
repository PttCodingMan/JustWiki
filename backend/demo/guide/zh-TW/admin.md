# 管理員指南

這頁給負責維運 JustWiki 的管理員。安裝與部署步驟請看 [[install|安裝與部署]]；這裡說明裝好之後的日常管理。

管理員從側邊欄的 **管理** 進入以下功能。

## 網站設定

| 設定 | 說明 |
|------|------|
| 網站名稱 | 顯示在左上角與瀏覽器分頁 |
| 首頁 | 造訪 `/` 時開啟的頁面，填入頁面網址中的代碼（`/page/<代碼>`）。留空時 `/` 會開啟訪客語言的歡迎信，歡迎信刪除後則顯示頁面列表 |
| 登入頁標題 / 副標題 | 登入畫面上的文字 |
| 公開頁面頁尾 | 匿名公開頁面底部的文字 |
| 預設語言 | 沒有用語言選單選過語言的人看到的介面語言。維持**依瀏覽器語言**時，每個人看到的是自己瀏覽器的語言 |
| 登入有效期 | 登入後保持有效的天數（1–365），只影響之後的新登入 |
| 持續使用時自動延長登入 | 開啟後只要定期使用就不必重新登入 |
| 上傳檔案大小上限 | 單一媒體檔案上限（1–100 MB，預設 20） |
| 密碼最短長度 | 建立使用者、重設與修改密碼時套用（8–128） |
| 強制使用兩步驟驗證 | 不強制、只有管理員，或所有人。適用於密碼和 LDAP 登入；被要求但還沒設定的人，登入後會先被帶去設定。SSO 交給身分提供者自己的驗證。 |

欄位留空會還原為內建預設值。兩步驟驗證的設定方式見 [[profile|個人設定]]。

## 使用者

- **新增使用者** — 建立本機帳號並設定角色（admin / editor / viewer，見 [[permissions|權限與帳號]]）
- **以 Email 邀請** — 先用 email 建立帳號，對方用 Google / GitHub / 公司 SSO 登入時以 email 配對。系統不會寄信：你也會拿到一條 72 小時內有效的一次性連結，轉交給對方就能改用密碼登入。尚未登入過的使用者旁有 **設密碼連結**，可重新產生，舊連結隨即失效。啟用 LDAP 時不提供連結
- **停用** — 立即登出並禁止登入，頁面與歷史紀錄保留，之後可重新啟用
- **刪除** — 釋出使用者名稱，並保留對方的頁面與作者紀錄。已刪除的帳號會列在「已刪除」分頁，按 **還原** 可以救回來；如果使用者名稱後來被別人用掉，要另選一個新的
- **確認電子郵件** — 帳號的 email 還沒確認時才會出現，例如本人在個人設定裡改過 email。SSO 只有在 email 已確認時，才會用它把登入連到既有帳號；管理員設定的 email、邀請建立的帳號和 LDAP 帳號一開始就是已確認的
- **重設兩步驟驗證** — 給手機和復原碼都弄丟的人用：清掉對方的兩步驟驗證並登出所有裝置，下次登入只需要密碼；對方之後可以在 [[profile|個人設定]] 重新設定
- 重設密碼、停用帳號都會讓該使用者所有裝置上的登入失效

## 群組

建立群組、加入成員，之後可以在頁面權限裡整組授權。用 LDAP 時可以設定 `LDAP_SYNC_GROUPS=true` 從目錄同步群組。如果某些頁面的權限只列了這個群組，要先替那些頁面設定其他權限才能刪除群組，否則刪除後那些頁面會變成所有人都看得到。

## 範本

新增、編輯、刪除全站共用的頁面範本。內建的四個列在 [[organize|整理頁面]]。

## 媒體庫

- 列出所有上傳檔案、大小、被哪些頁面使用；可複製 Markdown 片段貼到別頁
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

## 內建問答

JustWiki 可以用你自己架的語言模型，根據 wiki 的頁面回答問題。這個功能是給必須離線運作、搭配本機小模型的 wiki 用的；Claude Code、Cursor 這類雲端 AI 工具請改走 [[mcp|MCP]]。沒有設定就不會啟用，介面上也看不到任何入口。

啟用方式：先啟動一個提供 OpenAI 相容介面的模型服務，例如 llama.cpp 的 `llama-server -m model.gguf -c 8192 --port 8080`，在 `.env` 設定 `ASK_BASE_URL=http://127.0.0.1:8080/v1` 後重新啟動。側欄最上方會多一個**問答**。

- 每一題只做一輪：JustWiki 從提問者讀得到的頁面裡找出和問題相關的段落，模型再根據這些段落寫一次回答。wiki 的其他內容和 wiki 以外的資料都不會送給模型
- 回答附有編號的註。每一則註寫明那句話根據哪一頁的哪一節，點下去會開到那一節
- 頁面裡沒有答案時，回覆會直接說找不到，不會硬答，並提供搜尋的連結
- 回答是模型寫的，可能出錯。照著做之前，請先看它引用的頁面
- 模型服務沒有啟動時，問答頁會說明狀況並顯示 `ASK_START_HINT`；閱讀和搜尋不受影響
- 未登入的訪客要能提問，wiki 必須開放訪客瀏覽（`ANONYMOUS_READ=true`），而且站台設定裡的**允許訪客問答**要打開。這個選項預設關閉，因為每一題都會占用模型

`ASK_CONTEXT_CHARS`、`ASK_HISTORY_CHARS` 加上回答的長度，要在啟動模型服務時指定的 context 長度（上面的 `-c`）以內；超過的部分小模型會直接丟掉，不會報錯。

## 備份與還原

下載與還原備份、自動備份、升級前的備份、備份到 S3 或 git 儲存庫，以及把頁面推到鏡像站的同步目標，都寫在 [[backup|備份與還原]]。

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

以下設定都寫在伺服器的 `.env`，改完重新啟動才會生效。每個設定都在這裡說明；[.env.example](https://github.com/PttCodingMan/JustWiki/blob/main/.env.example) 是同一組設定加上註解，可以直接複製使用。

**一般**

| 變數 | 說明 |
|------|------|
| `SECRET_KEY` | 登入憑證的簽章金鑰，也用來加密兩步驟驗證的金鑰，**必須更換**。之後再換掉的話，已綁定的驗證器都會失效，要用復原碼登入或請管理員重設 |
| `ADMIN_USER` / `ADMIN_PASS` | 第一個管理員帳號，預設 `admin` / `admin`；`ADMIN_PASS` **必須更換** |
| `PUBLIC_BASE_URL` | 大家開啟 wiki 用的網址，用在 SSO 轉址與連結。預設的 `http://localhost:8000` 只適合開發伺服器；用 Docker 時請設成你實際使用的網址，例如 `http://localhost:3000` 或 `https://wiki.example.com` |
| `PUBLIC_BASE_URL_DOCKER` | 只在使用 repo 附的 `docker-compose.yml` 時需要，它會用這個值設定 `PUBLIC_BASE_URL`；預設 `http://localhost:3000` |
| `ALLOWED_ORIGINS` | 允許送出寫入請求的來源，逗號分隔；預設只有 localhost |
| `TRUST_PROXY` | 前面有 reverse proxy 時設 `true`，登入速率限制才會看到訪客的真實 IP；預設 `false`。沒有 proxy 時請維持關閉，否則客戶端可以偽造 IP |
| `TRUST_PROXY_HEADER` | 開啟 `TRUST_PROXY` 時從哪個標頭讀客戶端 IP：`x-forwarded-for`（預設）或 `x-real-ip`。只讀這一個標頭，proxy 必須覆寫或附加它 |
| `TRUST_PROXY_HOPS` | 讀取 `X-Forwarded-For` 時，JustWiki 前面有幾層可信任的 proxy，預設 `1`；只有串接多層 proxy 時才需要調高 |
| `CSP_EXTRA_SCRIPT_SRC` | 額外允許載入的腳本來源，空白分隔，只接受 `https://` 主機；用在 proxy 會注入腳本的情況，例如 Cloudflare Web Analytics 要設 `https://static.cloudflareinsights.com` |
| `EXPOSE_API_DOCS` | 公開 API 文件（`/docs`、`/redoc`）與 `/openapi.json`，預設 `true`；對外的站台不需要時可設 `false` |
| `COOKIE_SECURE` | 強制安全 cookie，預設 `false`；對外網址是 https 時會自動開啟 |
| `HSTS_INCLUDE_SUBDOMAINS` | HTTPS 時讓 HSTS 一併套用到所有子網域（一年內瀏覽器對子網域只走 HTTPS），預設 `false`；確定子網域都有有效 HTTPS 才開 |
| `ANONYMOUS_READ` | 未登入也能閱讀整個 wiki，預設 `false` |
| `CHECK_UPDATES` | 儀表板向 ghcr.io 檢查新版本，預設 `false`，所以離線安裝不會對外連線 |
| `UPDATE_CHECK_IMAGE` | 檢查新版時讀取哪個 image 的 tag，預設 `pttcodingman/justwiki` |
| `VIEW_DEDUP_MINUTES` | 同一個人在這段分鐘數內重複瀏覽同一頁只算一次，預設 `30` |
| `DATA_DIR` / `DB_PATH` / `MEDIA_DIR` | 資料資料夾、資料庫與媒體檔的位置。Docker image 已設成 `/app/data`；只有用原始碼執行時才需要改 |

未登入的訪客能做什麼、不能做什麼，見 [[permissions|權限與帳號]]。

**SSO（OIDC）**

| 變數 | 說明 |
|------|------|
| `OIDC_ENABLED` | 啟用 SSO |
| `OIDC_PROVIDERS` | 要提供的登入方式，例如 `google,github,generic` |
| `OIDC_GOOGLE_CLIENT_ID` / `_SECRET` | Google OAuth 用戶端 |
| `OIDC_GOOGLE_DISCOVERY` | Google 的 discovery 網址，預設就是 Google 官方的，很少需要改 |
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
| `LDAP_TLS_VERIFY` | 檢查 LDAP 伺服器的憑證，預設 `true`；只有測試用、自簽憑證的伺服器才關閉 |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | 查詢用的服務帳號 |
| `LDAP_USER_BASE` / `LDAP_USER_FILTER` | 使用者搜尋範圍與條件 |
| `LDAP_ATTR_EMAIL` / `LDAP_ATTR_DISPLAY_NAME` | 屬性對應 |
| `LDAP_DEFAULT_ROLE` | 第一次用 LDAP 登入時建立的帳號角色，預設 `editor`。之後登入只有在群組同步運作時（開啟 `LDAP_SYNC_GROUPS` 並設定 `LDAP_GROUP_BASE`）才會改角色，否則維持你在 JustWiki 設定的角色 |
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

**內建問答**

| 變數 | 說明 |
|------|------|
| `ASK_BASE_URL` | OpenAI 相容模型服務的位址，例如 `http://127.0.0.1:8080/v1`；留空（預設）就不啟用 |
| `ASK_MODEL` / `ASK_API_KEY` | 模型名稱與金鑰，服務需要時才填；`llama-server` 不看名稱 |
| `ASK_CONTEXT_CHARS` / `ASK_PASSAGE_CHARS` / `ASK_MAX_PASSAGES` | 每一題放進提示的頁面文字：總字數（3000）、單一段落上限（800）、段落數上限（8） |
| `ASK_HISTORY_CHARS` | 一併送出的先前問答字數（600）；`0` 表示不送 |
| `ASK_MAX_TOKENS` / `ASK_TEMPERATURE` | 回答長度上限（700 個 token）與取樣溫度（0.2） |
| `ASK_TIMEOUT_SECONDS` | 等模型送出下一段文字的秒數（120） |
| `ASK_RATE_LIMIT_PER_MINUTE` | 每位使用者（訪客依 IP）每分鐘可問的題數（10）；`0` 表示不限。每人同時只能有一則回答在產生 |
| `ASK_EXTRA_BODY` | 併入模型服務請求的 JSON，例如 `{"chat_template_kwargs": {"enable_thinking": false}}` |
| `ASK_START_HINT` | 模型服務沒有啟動時，問答頁顯示的啟動方式說明 |

**匿名瀏覽** 見 [[permissions|權限與帳號]]；透過 MCP 串接 AI 工具見 [[mcp|AI 工具（MCP）]]。
