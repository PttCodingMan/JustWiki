<p align="center">
  <img src="docs/images/logo.jpg" alt="JustWiki Logo" width="480">
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>繁體中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

# JustWiki

**Just write. Just wiki.**

一套輕量、可自架的 Wiki，給你和你的夥伴。Markdown 優先，所有資料就是一個 SQLite 檔加一個媒體目錄，不需要外部資料庫；1 vCPU / 512 MB 的 VM 或樹莓派就能跑。

<p align="center">
  <img src="docs/images/hero.png" alt="JustWiki 主介面：左側頁面樹、右側目錄、中央 Markdown 檢視" width="100%">
</p>

**想知道 JustWiki 能做什麼，先看[線上 demo](https://justwiki.cc/)。** 使用說明、權限、SSO、MCP、搭配本機模型的內建問答與管理功能也都寫在那裡，它本身就是一個唯讀的 JustWiki。

<p align="center">
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g"><img src="https://img.youtube.com/vi/lAs0nZg-b9g/maxresdefault.jpg" alt="JustWiki 介紹影片（YouTube）" width="80%"></a><br>
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g">介紹影片（YouTube）</a>
</p>

這份 README 講 JustWiki 跟其他工具的差別、怎麼裝起來，以及怎麼參與開發。

## 跟其他工具比較

| 原本在用 | 卡住你的地方，和 JustWiki 的做法 |
|---|---|
| HackMD | 圖片跟著上傳它的那篇筆記走，那篇一刪或改成私人，所有引用它的筆記都跟著破圖，免費版單張還只能 1 MB。JustWiki 的圖進媒體庫，哪一頁都能用，單張預設 20 MB、可調到 100 MB |
| Obsidian | 團隊共用 vault，每個人都要自己訂 Sync，大家權限都跟擁有者一樣，也沒有地方留言討論。JustWiki 開瀏覽器就能寫，每頁各自設定誰能看、誰能改，還能針對段落留言、@提及 |
| Notion | 資料放在 Notion 的雲上，沒有自架版；要搬走只能匯出，資料庫變成 CSV，檔名後面還多一串 ID。JustWiki 架在你自己的機器上，還能定期把每一頁的 Markdown 推到你的 git repo |
| Outline | 要先架 PostgreSQL 和 Redis，而且沒有帳號密碼登入，得先接好 SSO 或寄信伺服器，同事才登得進來。JustWiki 一個容器就跑起來，帳號密碼直接用，SSO、LDAP 想接再接 |
| Wiki.js | 中文、日文內文用預設搜尋找不到，維護者要你自己幫 PostgreSQL 裝斷詞擴充。同樣 1000 頁[實測](docs/bench/README.md)，JustWiki 中日韓英全部搜得到，記憶體還不到 Wiki.js 的六分之一 |
| BookStack | 只有書架、書、章節、頁面四層，章節不能再分章節，頁面底下也不能再放頁面。JustWiki 的頁面能一路往下分 50 層，子頁面自動沿用上層的權限 |

## 快速開始

需要 Docker：

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY=<隨機字串> -e ADMIN_PASS=<強密碼> \
  -e PUBLIC_BASE_URL=http://localhost:3000 \
  ghcr.io/pttcodingman/justwiki:latest
```

`SECRET_KEY` 可以用 `openssl rand -hex 32` 產生，之後不要再換。開啟 <http://localhost:3000>，用 `admin` 與你設定的 `ADMIN_PASS` 登入。

用 Docker Compose 部署、對外開放、設定、備份、升級與退回舊版，都寫在說明文件的[安裝與部署](https://justwiki.cc/page/dOh2j0Ha)。

## 版本規則

版號採用 [Semantic Versioning](https://semver.org/lang/zh-TW/)，每一版的變更記錄在 [CHANGELOG.md](CHANGELOG.md)。不支援降版；1.x 的相容承諾與退回舊版的方法，見[安裝與部署](https://justwiki.cc/page/dOh2j0Ha)的「升級」。

## 從原始碼建置

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # 至少改掉 SECRET_KEY、ADMIN_PASS；用這份 compose 時，對外網址設在 PUBLIC_BASE_URL_DOCKER
docker compose up -d --build
```

## 參與開發

後端是 Python 3.11+ 的 FastAPI 加一個 SQLite 檔，前端是 React 19、Vite 與 Tailwind CSS 4，編輯器用 Milkdown。架構、各模組的分工與慣例寫在 [CLAUDE.md](CLAUDE.md)。

需要 Python 3.11+、Node.js 20+ 與 [uv](https://docs.astral.sh/uv/)：

```bash
make setup   # 安裝後端與前端依賴、建立 .env
make dev     # 後端 http://localhost:8000，前端 http://localhost:5173（開發時開這個）
make test    # 後端與前端的全部測試
make lint    # 前端 lint
```

其他指令（只跑後端或前端的測試、瀏覽器測試、建置）列在 [Makefile](Makefile)。

使用說明的原始 Markdown 在 `backend/demo/guide/`，只發佈在線上 demo，不會種進安裝好的 wiki；新安裝的 wiki 只有 `backend/app/seed/welcome/` 的那封信。push 到 `main` 後，demo 會自動重新建置。

分支流程：

1. 從 `beta` 切出 `feat/<主題>` 分支
2. 送 PR 前跑 `make test`，改到前端再加跑 `make lint`
3. PR 開到 `beta`，CI 通過才合併；`beta` 之後再透過 PR 併進 `main`

## 授權

本專案以 [MIT License](LICENSE) 授權釋出。
