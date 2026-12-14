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

**想知道 JustWiki 能做什麼，先看[線上 demo](https://justwiki.cc/)。** 使用說明、權限、SSO、MCP 與管理功能也都寫在那裡，它本身就是一個唯讀的 JustWiki。

這份 README 講 JustWiki 跟其他工具的差別、怎麼裝起來，以及怎麼參與開發。

## 跟其他工具比較

| 比較對象 | JustWiki 的不同 |
|----------|-----------------|
| HackMD | 圖片存在自己的主機，就是自己的圖床：每頁都能引用，單張預設 20 MB，管理員可調到 100 MB。HackMD 的圖片跟著當初上傳它的那篇筆記走，沒辦法當成獨立的圖床：那篇刪掉或改成私人，別篇引用的圖就破了；免費版單張也只能 1 MB |
| Obsidian | 一樣是 Markdown 和雙向連結，vault 也能連同連結和圖片匯入。內容放在一台伺服器上，大家開瀏覽器就能讀寫，不用每個人訂 Sync；每頁可以指定哪些使用者、群組能看、能改，Obsidian 共享的 vault 裡每個人權限都一樣；要給外面的人看，把頁面設成公開就好，不用另買 Publish |
| Notion | 自架，資料在自己的機器上；內容是 Markdown，隨時能匯出帶走 |
| Outline | 不用 PostgreSQL、Redis、MinIO，也不用 4 CPU / 8 GB 的機器 |
| Wiki.js | 不用 PostgreSQL，一個容器、約六分之一的記憶體；中日文關鍵字夾在沒有空白的句子裡、韓文單字後面接著助詞，都搜得到，Wiki.js v3 預設的搜尋會漏掉 |
| BookStack | 頁面最多可以巢狀 50 層，不是 Book → Chapter → Page 三層到底 |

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
