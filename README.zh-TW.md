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

**想知道 JustWiki 能做什麼、跟 Outline、Wiki.js、BookStack 差在哪，先看[線上 demo](https://justwiki.cc/)。** 使用說明、權限、SSO、MCP 與管理功能也都寫在那裡，它本身就是一個唯讀的 JustWiki。

這份 README 只講怎麼裝起來，以及怎麼參與開發。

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
