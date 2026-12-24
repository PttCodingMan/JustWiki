# 安裝與部署

JustWiki 是單一個 Docker image，網頁與 API 由同一個容器提供，所有資料都放在掛載進去的 `data` 資料夾。

## 前置需求

- **Docker**：用 Compose 部署時另外需要 Docker Compose
- **CPU 架構**：image 提供 `linux/amd64` 與 `linux/arm64`，Docker 會自動挑選符合的版本
  - `amd64`：一般的 Intel、AMD 伺服器與電腦
  - `arm64`：樹莓派 4、5（需安裝 64 位元系統）、ARM 雲端主機、Apple Silicon 的 Mac（透過 Docker Desktop）
  - 不支援 32 位元的 ARM 系統
- **硬體**：1 vCPU、512 MB 記憶體就夠用

### 在這個規格下的實測

1.5.0 發布前，我們把容器限制在 1 顆 CPU、512 MB 記憶體，連續跑了 2 小時。wiki 有 300 頁，6 個模擬使用者每隔 1 到 4 秒做一個動作：瀏覽、搜尋、編輯、留言或上傳圖片。自動備份每小時跑一次。

| 項目 | 結果 |
| --- | --- |
| 請求總數 | 30,564 |
| 伺服器錯誤（5xx） | 0 |
| 重啟或記憶體不足 | 0 |
| 頁面讀取時間（p95） | 5.8 ms |
| 記憶體用量 | 91 到 105 MiB |

有 1 個自動存草稿的請求因為連線中斷而沒有收到回應；編輯器遇到這種情況，5 秒後會自動重試。測試機的處理器是 Intel Core i5-12400，在較慢的機器上，讀取時間會比較長。測試方法和原始數據在 [GitHub](https://github.com/PttCodingMan/JustWiki/blob/main/docs/bench/README.md)。

## 準備設定檔

建立一個資料夾，之後的檔案與資料都放在這裡：

```bash
mkdir justwiki && cd justwiki
```

在裡面建立 `.env`：

```bash
SECRET_KEY=<隨機字串>
ADMIN_PASS=<強密碼>
PUBLIC_BASE_URL=http://localhost:3000
```

`SECRET_KEY` 用來簽署登入憑證，可以用 `openssl rand -hex 32` 產生。第一次啟動時會用 `admin` 與 `ADMIN_PASS` 建立管理員帳號。

:::info
`SECRET_KEY` 還是預設值、或管理員密碼還是 `admin` 時，JustWiki 會拒絕啟動，原因會印在容器的 log 裡。
:::

## 用 Docker Compose

在同一個資料夾建立 `docker-compose.yml`：

```yaml
services:
  justwiki:
    image: ghcr.io/pttcodingman/justwiki:latest
    ports:
      - "3000:8000"
    volumes:
      - ./data:/app/data
    env_file: .env
    restart: unless-stopped
```

啟動：

```bash
docker compose up -d
```

打開 <http://localhost:3000>，用 `admin` 與你設定的 `ADMIN_PASS` 登入。看不到畫面時，用 `docker compose logs justwiki` 查看原因。

## 用 docker run

不想用 Compose，也可以用同一份 `.env` 直接啟動容器：

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data --env-file .env \
  ghcr.io/pttcodingman/justwiki:latest
```

看 log 用 `docker logs justwiki`。容器內監聽 8000 port，健康檢查端點是 `/api/health`。

## 升級

資料庫結構會在啟動時自動升級，不需要手動操作。有遷移要執行時，會先在備份資料夾（預設 `data/backups/`）留一份 `just-wiki-before-<新版號>-<時間>.zip` 再升級，見 [[backup|備份與還原]]。

用 Compose：

```bash
docker compose pull
docker compose up -d
```

用 docker run：先拉新版、移除舊容器，再用原本的指令啟動，資料都在 `data` 裡不會受影響。

```bash
docker pull ghcr.io/pttcodingman/justwiki:latest
docker rm -f justwiki
```

從舊版（backend 與 frontend 兩個 image）升級時，把 `docker-compose.yml` 換成上面這份只有一個服務的版本，再執行 `docker compose up -d --remove-orphans`。資料目錄和對外的 3000 port 都不變；舊版的 compose 會強制開啟 `TRUST_PROXY`，新版不會，前面有 proxy 的話要自己在 `.env` 加上 `TRUST_PROXY=true`。

### 版本規則

版號採用 [Semantic Versioning](https://semver.org/lang/zh-TW/)：`主版號.次版號.修訂號`。修訂號只修 bug，次版號加功能，主版號才可能有不相容的變更；每一版的變更記錄在 [CHANGELOG](https://github.com/PttCodingMan/JustWiki/blob/main/CHANGELOG.md)。Image 同時發佈 `1.0.0`、`1.0` 與 `latest`，想只收某一版的修正就釘在 `1.0`。

1.x 期間不會破壞：

- **REST API**：`/api/` 下已有的路徑、參數與回應欄位不會移除或改變意義，只會新增
- **MCP 工具**：`/mcp` 已有的工具名稱、參數與回傳格式
- **資料庫自動遷移**：任何 1.x 版本都能直接升級到之後的 1.x，啟動時自動遷移，不需要手動步驟
- **備份格式**：1.x 產生的備份 `.zip`（下載備份、自動備份、升級前備份）都能用之後的 1.x 還原
- **環境變數**：已有的設定名稱與意義不變；要淘汰的會先在 CHANGELOG 公告，並繼續支援到下一個主版號

### 退回舊版

不支援直接降版：新版升級過的資料庫，舊版讀不懂。要用升級前留下的備份還原：

1. 停止服務：`docker compose down`
2. 把 `docker-compose.yml` 的 `image` 改回原本的版本，例如 `ghcr.io/pttcodingman/justwiki:0.1.11`
3. 把 `data/` 裡的 `just-wiki.db`、`just-wiki.db-wal`、`just-wiki.db-shm` 和 `media/` 移到別處，再解壓縮備份：`unzip data/backups/just-wiki-before-….zip -d data/`
4. 啟動：`docker compose up -d`

升級之後才新增或修改的資料不在這份備份裡。

## 資料與備份

所有資料都在 `data` 資料夾：

| 路徑 | 內容 |
|------|------|
| `data/just-wiki.db` | SQLite 資料庫，旁邊可能有 `-wal`、`-shm` 檔 |
| `data/media/` | 上傳的圖片與檔案 |
| `data/backups/` | 自動備份（預設位置，可在管理頁更改） |

備份、還原與搬到新機器的做法見 [[backup|備份與還原]]。

## 用網域對外開放

:::warning
從其他機器或用網域連進來時，還要做三件事：

1. **走 HTTPS**：在前面放一個 TLS reverse proxy（Caddy、Traefik、nginx 等），否則登入 cookie 會以明文傳送
2. **設定對外網址**：在 `.env` 把 `PUBLIC_BASE_URL` 改成對外網址，並把同一個網址加進 `ALLOWED_ORIGINS`，否則編輯、留言等寫入請求會被擋下
3. **信任 proxy**：在 `.env` 加上 `TRUST_PROXY=true`，讓登入速率限制以真正的訪客 IP 計算
:::

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
```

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

留言即時同步用的是長時間開著的 Server-Sent Events 連線。JustWiki 會在回應加上 `X-Accel-Buffering: no`，所以上面的 Caddy 和 nginx 設定不用改；換成其他 reverse proxy 或 CDN 時，要確認它不會緩衝 `text/event-stream` 回應，不然別人的留言要重新整理才看得到。

只在內網使用、直接用 `http://<主機 IP>:3000` 連線時，同樣要把這個網址加進 `ALLOWED_ORIGINS`（多個用逗號分隔），否則無法編輯；`TRUST_PROXY` 維持 `false`。

修改 `.env` 後重新執行 `docker compose up -d`（或移除容器後重新 `docker run`）才會生效。每個設定的作用（包含 SSO 與 LDAP）見 [[admin|管理員指南]] 的「伺服器設定參考」。
