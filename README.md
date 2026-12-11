# JustWiki

一套輕量、自架式的小團隊 Wiki。Markdown 優先，所有資料就是一個 SQLite 檔加一個媒體目錄，不需要外部資料庫；1 vCPU / 512 MB 的 VM 或樹莓派就能跑。

<p align="center">
  <img src="docs/images/hero.png" alt="JustWiki 主介面：左側頁面樹、右側目錄、中央 Markdown 檢視" width="100%">
</p>

<p align="center">
  <strong>中文</strong> · <a href="README.en.md">English</a>
</p>

**📖 說明文件與線上 demo：<https://codingman.cc/JustWiki/>**

功能介紹、使用教學、權限、SSO、MCP 與管理功能都寫在說明文件裡，它本身就是一個唯讀的 JustWiki。這份 README 只講怎麼部署。

## 快速開始（Docker Compose）

需求：Docker 與 Docker Compose。

```bash
mkdir justwiki && cd justwiki
curl -fsSLO https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/.env.example -o .env
```

編輯 `.env`，至少改掉這兩項：

```bash
# 產生隨機金鑰：python3 -c "import secrets; print(secrets.token_urlsafe(32))"
SECRET_KEY=<隨機字串>
ADMIN_PASS=<強密碼>
```

啟動：

```bash
docker compose up -d
```

開啟 <http://localhost:3000>，用 `admin` 與你設定的 `ADMIN_PASS` 登入。

> [!IMPORTANT]
> `SECRET_KEY` 還是預設值、或管理員還在用預設密碼時，容器會**拒絕啟動**，原因會印在 log 裡（`docker compose logs justwiki`）。

## 不用 Compose：docker run

JustWiki 是單一 image（`ghcr.io/pttcodingman/justwiki`），API 與前端由同一個容器提供：

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY=<隨機字串> -e ADMIN_PASS=<強密碼> \
  -e PUBLIC_BASE_URL=http://localhost:3000 \
  ghcr.io/pttcodingman/justwiki:latest
```

容器內監聽 8000 port，健康檢查端點是 `/api/health`。

## 對外開放

從其他機器或用網域連進來時，還要設定三件事：

1. **走 HTTPS** — 在前面放一個 TLS reverse proxy（Caddy、Traefik、nginx…），否則登入 cookie 會以明文傳送
2. **對外網址加進允許來源** — 沒加的話，從該網址送出的編輯、留言等寫入請求都會被 CSRF 檢查擋下（403）
3. **信任 proxy** — 讓登入速率限制以真正的客戶端 IP 計算

`.env`：

```bash
PUBLIC_BASE_URL_DOCKER=https://wiki.example.com   # 用 docker run 時改設 PUBLIC_BASE_URL
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
```

對外網址是 `https://` 開頭時，安全 cookie 會自動開啟（等同 `COOKIE_SECURE=true`）。

Caddy 範例（自動申請憑證）：

```
wiki.example.com {
    reverse_proxy localhost:3000
}
```

nginx 範例：

```nginx
server {
    listen 443 ssl;
    server_name wiki.example.com;
    # ssl_certificate / ssl_certificate_key ...

    # 媒體上傳最大 100 MB；網頁還原備份最大 500 MB
    client_max_body_size 510m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> [!NOTE]
> 留言即時同步用的是長時間開著的 Server-Sent Events 連線。JustWiki 會在回應加上 `X-Accel-Buffering: no`，所以上面的 Caddy 和 nginx 設定不用改；換成其他 reverse proxy 或 CDN 時，要確認它不會緩衝 `text/event-stream` 回應，不然別人的留言要重新整理才看得到。

> [!NOTE]
> 只在內網使用、直接以 `http://<主機 IP>:3000` 連線時，同樣要把這個網址加進 `ALLOWED_ORIGINS`（多個用逗號分隔），否則無法編輯；`TRUST_PROXY` 維持 `false`。

## 設定

所有設定都在 `.env`，修改後執行 `docker compose up -d` 重建容器生效。完整選項與註解見 [.env.example](.env.example)。

| 變數 | 說明 | 預設值 |
| ---- | ---- | ------ |
| `SECRET_KEY` | Session 簽章金鑰，也用來加密兩步驟驗證金鑰，**必須更換**；之後再換掉的話，已綁定的驗證器都會失效，要用復原碼登入或請管理員重設 | `change-me-...` |
| `ADMIN_USER` / `ADMIN_PASS` | 第一個管理員帳號；`ADMIN_PASS` **必須更換** | `admin` / `admin` |
| `PUBLIC_BASE_URL_DOCKER` | 對外網址（Compose） | `http://localhost:3000` |
| `ALLOWED_ORIGINS` | 允許送出寫入請求的來源，逗號分隔 | 只有 localhost |
| `TRUST_PROXY` | 前面有 reverse proxy 時設 `true` | `false` |
| `TRUST_PROXY_HEADER` | 開啟 `TRUST_PROXY` 時從哪個標頭讀客戶端 IP：`x-forwarded-for` 或 `x-real-ip`。只讀這一個標頭，proxy 必須覆寫或附加它（nginx：`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` 或 `proxy_set_header X-Real-IP $remote_addr;`） | `x-forwarded-for` |
| `CSP_EXTRA_SCRIPT_SRC` | 額外允許載入的腳本來源，空白分隔，只接受 `https://` 主機；用在代理伺服器會注入腳本的情況，例如 Cloudflare Web Analytics 要設 `https://static.cloudflareinsights.com` | 不加 |
| `EXPOSE_API_DOCS` | 公開 API 文件（`/docs`、`/redoc`）與 `/openapi.json`；對外的站台不需要時可設 `false` | `true` |
| `COOKIE_SECURE` | 強制安全 cookie（對外網址為 https 時自動開啟） | `false` |
| `HSTS_INCLUDE_SUBDOMAINS` | HTTPS 時 HSTS 一併套用到所有子網域（一年內瀏覽器對子網域只走 HTTPS），確定子網域都有有效 HTTPS 才開 | `false` |
| `ANONYMOUS_READ` | 未登入也能閱讀整個 wiki | `false` |
| `OIDC_ENABLED` / `LDAP_ENABLED` | 啟用 SSO / LDAP 登入（需要 HTTPS） | `false` |
| `CHECK_UPDATES` | 儀表板向 ghcr.io 檢查新版本 | `false` |
| `SMTP_HOST` 等 `SMTP_*` | 寄信伺服器；設定後可開啟 Email 摘要（見 `.env.example`） | 不寄信 |
| `TZ` | 伺服器時區，決定摘要寄送時間 | `UTC` |

SSO 與 LDAP 的詳細設定請看說明文件的 [管理員指南](https://codingman.cc/JustWiki/page/mjfkfJ8l)。

## 資料與備份

所有資料都在 `./data`：

```
data/
├── just-wiki.db   # SQLite 資料庫（WAL 模式，旁邊可能有 -wal / -shm 檔）
├── media/         # 上傳的圖片與檔案
└── backups/       # 自動備份（預設位置）
```

- **自動備份** — 預設每 24 小時一份、保留 7 份，存在 `data/backups/`；間隔、份數與資料夾都在 管理 → 備份與還原 設定。要放到另一顆磁碟時，把它掛進容器再把資料夾指過去
- **從網頁** — 管理 → 備份與還原 → 下載備份，會得到包含資料庫與媒體的 `.zip`；同一頁也能上傳 `.zip` 還原
- **從主機** — 停止容器後複製整個 `data/`；不停機的話，`-wal` 檔要一起複製
- **搬家** — 在新機器放好 `docker-compose.yml`、`.env` 與 `data/`，執行 `docker compose up -d`

## 升級

```bash
docker compose pull
docker compose up -d
```

資料庫結構會在啟動時自動遷移，不需要手動操作。有遷移要執行時，會先在備份資料夾（預設 `data/backups/`）留一份 `just-wiki-before-<新版號>-<時間>.zip`，格式和「下載備份」相同，不會被自動備份的保留份數刪掉。這份備份寫不出來就不遷移、不啟動，log 會寫明原因與處理方式。

**升級後要退回舊版**：不支援直接降版，新版遷移過的資料庫舊版讀不懂，要用升級前的備份還原：

1. `docker compose down`
2. 在 `docker-compose.yml` 把 `image` 改回原本的版本，例如 `ghcr.io/pttcodingman/justwiki:0.1.11`
3. 把 `data/` 裡的 `just-wiki.db`、`just-wiki.db-wal`、`just-wiki.db-shm` 和 `media/` 移到別處，再解壓縮備份：`unzip data/backups/just-wiki-before-….zip -d data/`
4. `docker compose up -d`

升級之後才新增或修改的資料不在這份備份裡。

> **從舊版（backend + frontend 兩個 image）升級**：換成新版 `docker-compose.yml` 後執行 `docker compose up -d --remove-orphans`。資料目錄 `./data` 與對外 port 3000 都不變；舊版 compose 會強制開啟 `TRUST_PROXY`，新版不會，前面有 proxy 的話請自行在 `.env` 設定。

## 版本規則

版號採用 [Semantic Versioning](https://semver.org/lang/zh-TW/)：`主版號.次版號.修訂號`。修訂號只修 bug，次版號加功能，主版號才可能有不相容的變更；每一版的變更記錄在 [CHANGELOG.md](CHANGELOG.md)。Image 同時發佈 `1.0.0`、`1.0` 與 `latest`，想只收某一版的修正就釘在 `1.0`。

1.x 期間不會破壞：

- **REST API**：`/api/` 下已有的路徑、參數與回應欄位不會移除或改變意義，只會新增
- **MCP 工具**：`/mcp` 已有的工具名稱、參數與回傳格式
- **資料庫自動遷移**：任何 1.x 版本都能直接升級到之後的 1.x，啟動時自動遷移，不需要手動步驟
- **備份格式**：1.x 產生的備份 `.zip`（下載備份、自動備份、升級前備份）都能用之後的 1.x 還原
- **環境變數**：已有的設定名稱與意義不變；要淘汰的會先在 CHANGELOG 公告，並繼續支援到下一個主版號

**不支援降版**：新版遷移過的資料庫舊版讀不懂。要回到舊版，請用升級前留下的備份還原（見上方「升級」）。

## 不做的事

JustWiki 是給小團隊在一台主機上自架用的。下面這些不會加進這個專案，開功能需求前可以先看一下：

- **多台主機或多個 worker 水平擴展**：資料是單一 SQLite 檔，誰正在編輯、兩步驟驗證登入到一半的狀態、留言即時同步都存在記憶體裡，所以只跑一個 worker。
- **多個站台互相同步、各自都能編輯**：同步目標只會把一部分頁面單向推送到 git repo。
- **官方的編輯器外掛、瀏覽器擴充套件或聊天機器人**：VS Code 擴充套件、網頁剪存工具、在 Slack 裡查 wiki 的機器人，用 REST API 或 MCP 加上個人 API token 就做得出來，適合做成獨立專案。

## 從原始碼建置

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # 依上方說明修改
docker compose up -d --build
```

本地開發、測試與專案結構請看說明文件的 [開發者指南](https://codingman.cc/JustWiki/page/7Jx7n0Zl)。

## 授權

本專案以 [MIT License](LICENSE) 授權釋出。
