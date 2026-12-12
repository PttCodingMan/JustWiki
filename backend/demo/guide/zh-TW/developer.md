# 開發者指南

## 技術堆疊

| 層級 | 技術 |
|------|------|
| 後端 | Python 3.11+、FastAPI、aiosqlite、Pydantic |
| 前端 | React 19、Vite、Tailwind CSS 4、Zustand |
| 編輯器 | Milkdown（ProseMirror） |
| 資料庫 | SQLite 單一檔案（WAL 模式、FTS5 全文索引） |
| 部署 | 單一 Docker image，FastAPI 同時提供 API 與前端 |

## 本地開發

需求：Python 3.11+、Node.js 20+、[uv](https://docs.astral.sh/uv/)。

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
make setup   # 安裝後端與前端依賴、建立 .env
make dev     # 後端 http://localhost:8000 + 前端 http://localhost:5173
```

開發時開 http://localhost:5173，Vite 會把 `/api` 轉給後端。

## Makefile 指令

| 指令 | 說明 |
|------|------|
| `make setup` | 首次設定（安裝依賴、建立 .env） |
| `make dev` | 同時啟動後端與前端 |
| `make dev-backend` | 只啟動後端（uvicorn --reload，port 8000） |
| `make dev-frontend` | 只啟動前端（Vite，port 5173） |
| `make build` | 建置前端 production 版本 |
| `make test` | 執行所有後端與前端測試 |
| `make test-backend` / `make test-frontend` | 只跑後端（pytest）或前端（vitest）測試 |
| `make lint` | 前端 lint |
| `make backup` | 依時間戳備份 SQLite 資料庫 |
| `make clean` | 清除資料庫、媒體檔與前端 dist |
| `make docker-up` / `make docker-down` | 啟動 / 停止 Docker Compose |

## 專案結構

```
JustWiki/
├── backend/            # FastAPI
│   ├── app/
│   │   ├── main.py     # 建立 app、middleware、掛載 router
│   │   ├── routers/    # 每個領域一個檔案：pages、search、media、acl…
│   │   ├── services/   # 搜尋索引、wikilink、ACL、通知、OIDC、LDAP…
│   │   └── seed/       # 新安裝的那封信（welcome/）與預設範本（Markdown）
│   ├── demo/           # 只給線上 demo 用的說明文件（guide/）
│   ├── scripts/        # build_static_demo.py 等工具腳本
│   └── tests/
├── frontend/           # React SPA（Vite）
│   └── src/
│       ├── components/ # Editor（Milkdown）、Viewer（markdown-it）、Layout…
│       ├── pages/
│       ├── store/      # Zustand
│       └── lib/markdown.js  # 檢視端的 Markdown 管線
├── docs/
│   └── images/         # README 用的截圖
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## REST API

所有功能都有對應的 REST API，介面用的也是同一組。互動式 API 文件在你自己的站上：`https://你的網址/docs`（管理者設定 `EXPOSE_API_DOCS=false` 時不提供）。

### API 金鑰

在 **個人檔案 → API 金鑰** 建立個人金鑰（`jwk_` 開頭），可設定到期天數或永不過期。金鑰明文只在建立當下顯示一次，權限等同你本人，不用時請撤銷。viewer 帳號不能建立金鑰。改密碼，或管理員重設密碼、停用帳號時，所有金鑰會和登入狀態一起撤銷。

建立時可選 **讀寫** 或 **唯讀**。唯讀金鑰只能發 `GET` 等讀取請求，任何修改都會回 **403**；只是要讓 AI 工具查資料時，建議用唯讀金鑰。

在 **限定範圍** 選一個頁面，這把金鑰就只能編輯該頁和它底下的子頁面，REST 和 MCP 都一樣：不能建立頂層頁面，也不能把頁面搬出這個子樹。其他頁面仍讀得到，能讀哪些照你的權限；它也不會以管理員身分操作，就算你本人是管理員。把該頁從回收桶永久刪除，這把金鑰就會被撤銷。

請求時放在 `Authorization` 標頭：

```bash
curl -H "Authorization: Bearer jwk_xxxxxxxx" https://wiki.example.com/api/pages/tree
```

### 常用端點

| 方法 | 路徑 | 說明 |
|------|------|------|
| `GET` | `/api/pages/tree` | 頁面樹 |
| `GET` | `/api/pages/{slug}` | 讀取頁面（含 `content_md` 與 `version`） |
| `POST` | `/api/pages` | 建立頁面：`title`、`content_md`、`parent_id`、`template_id`… |
| `PUT` | `/api/pages/{slug}` | 更新頁面 |
| `PATCH` | `/api/pages/{slug}/move` | 搬移頁面 |
| `DELETE` | `/api/pages/{slug}` | 刪除頁面（移到回收桶） |
| `GET` | `/api/search?q=關鍵字&tag=標籤` | 全文搜尋 |

### 更新頁面要帶 base_version

修改 `title` 或 `content_md` 時，必須在 body 帶上你讀到的版本號 `base_version`：

```bash
curl -X PUT https://wiki.example.com/api/pages/aB3xK9pQ \
  -H "Authorization: Bearer jwk_xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"content_md": "# 新內容", "base_version": 7}'
```

如果這段期間頁面已被別人改過，會回 **409**：

```json
{ "detail": { "error": "conflict", "your_version": 7, "current_version": 8 } }
```

這時請重新讀取最新內容、合併後再送出。沒帶 `base_version` 會回 `base_version_required`。

## MCP

接上 AI 工具、工具清單與安裝 skill 見 [[mcp|AI 工具（MCP）]]。

## 命令列同步（jw）

`jw` 把頁面存成電腦上一個資料夾裡的 Markdown 檔。你可以用任何編輯器或腳本修改，在 git 裡檢查改了什麼，再推回 wiki。它透過 API token 呼叫 REST API，能讀能改的範圍和你本人一樣。

用 [uv](https://docs.astral.sh/uv/) 安裝，需要 Python 3.11 以上；合併兩邊的修改時會用到 git：

```bash
uv tool install "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli"
```

用兩個環境變數指定要連的 wiki，再 clone：

```bash
export JW_URL=https://wiki.example.com
export JW_TOKEN=jwk_xxxxxxxx      # 讀寫權限的 token
jw clone --subtree aB3xK9pQ docs  # 只拉這一頁和它底下的頁面
cd docs
```

不加 `--subtree` 會拉下你讀得到的所有頁面。每頁存成 `<slug>.md`，標題和父頁寫在 front matter；`.jw/state.json` 記錄上次同步時每頁的版本。

| 指令 | 作用 |
|------|------|
| `jw status` | 列出本機改過、站上改過，以及新增的頁面 |
| `jw diff [檔案]` | 顯示上次同步後你在本機改了什麼 |
| `jw pull` | 拉下站上的修改，和你的修改合併 |
| `jw push` | 送出你的修改。這段期間站上也改過的頁面會列為衝突，不會覆蓋 |
| `jw push --allow-delete` | 另外把你刪掉檔案的頁面移到垃圾桶 |
| `jw open <檔案>` | 在瀏覽器開啟這一頁 |

- 要新增頁面，就加一個 `.md` 檔，在 front matter 寫上 `title:` 和 `parent:`。`jw push` 建立頁面後，會把檔名改成新頁面的 slug。
- 要搬移頁面，改它的 `parent`。排列順序和公開分享在網頁上設定，`jw` 會顯示但不會推送。
- 用相對路徑連結的圖片，例如 `![](img/flow.png)`，push 時會自動上傳。
- 兩邊改到同幾行時，`jw pull` 會在檔案裡寫入 `<<<<<<<` 衝突標記。留下你要的內容、刪掉標記後再 `jw push`。還有衝突沒解決時，`jw push` 和 `jw pull` 會以狀態碼 1 結束，腳本和 CI 會在這裡停下。
- 用 `jw` 推送的修改也會通知關注這頁的人並觸發 webhook，跟在網頁上編輯一樣。

### 用 git repo 管理文件

把工作區連同 `.jw/state.json` 一起 commit，文件就能跟程式碼一樣走 pull request 流程。每次合併後執行 `jw push`，再把更新過的 `state.json` commit 回去。用 GitHub Actions 的話：

```yaml
on:
  push:
    branches: [main]
permissions:
  contents: write
concurrency: wiki-sync
jobs:
  push:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: astral-sh/setup-uv@v6
      - run: uvx --from "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli" jw push
        env:
          JW_URL: https://wiki.example.com
          JW_TOKEN: ${{ secrets.JW_TOKEN }}
      - run: |
          git config user.name "jw"
          git config user.email "jw@users.noreply.github.com"
          git add -A
          git diff --cached --quiet || (git commit -m "Record page versions after jw push" && git push)
```

如果上次同步後有人在網頁上改了其中某頁，這個 job 會在那一頁失敗，其他頁照常推送。這時在自己電腦上執行 `jw pull`，commit 合併結果，再開一個 pull request。

檔案格式的說明在 repo 裡的 `docs/sync-format.md`。

## 這份說明文件與線上 demo

這份說明文件只放在[線上 demo](https://codingman.cc/JustWiki/)，不會種進安裝好的 wiki，內容以最新版為準。原始 Markdown 在 repo 的 `backend/demo/guide/`。新安裝的 wiki 只會為每種介面語言建立一封信（`backend/app/seed/welcome/`），它是一般頁面，團隊可以直接改寫或刪掉。

demo 是把真正的前端以 demo 模式建置（`VITE_DEMO=true`），再由 `backend/scripts/build_static_demo.py` 啟動一個暫時的 JustWiki，寫入那封信和說明文件（信是根頁，說明文件掛在底下），把介面會呼叫的每個讀取 API 回應存成 JSON。前端改從這些 JSON 讀資料，所以能放在 GitHub Pages 這種純靜態主機上，每次 push 到 main 都會自動更新。demo 的首頁是 JustWiki 導覽。
