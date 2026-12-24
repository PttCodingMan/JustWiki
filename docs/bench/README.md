# JustWiki vs Wiki.js 3 實測

兩套各架一份，灌進同一批 1000 頁（繁中、日、韓、英各 250 頁），量 image 大小、常駐記憶體、冷啟動時間、容器數，以及非英文搜尋的命中率。

## 結果（2026-12-02）

版本：JustWiki `ghcr.io/pttcodingman/justwiki:latest`（2026-12-01 build）、Wiki.js 3.7.0（`ghcr.io/requarks/wiki:3`，2026-11-29 build）加 `postgres:17-alpine`，兩邊都用預設設定。機器：4 vCPU / 16 GB 的 Linux VM。

| | JustWiki | Wiki.js 3 |
|---|---|---|
| 容器數 | 1 | 2（Wiki.js + PostgreSQL） |
| Image 下載大小（壓縮） | 84 MB | 820 MB + 118 MB |
| Image 解壓後 | 340 MB | 3,467 MB + 424 MB |
| 常駐記憶體，空資料 | 75 MiB | 385–417 MiB |
| 常駐記憶體，1000 頁、搜尋後 | 87 MiB | 569–763 MiB |
| 冷啟動，全新安裝（中位數） | 2.3 秒 | 5.1–5.4 秒 |
| 重啟，已有資料（中位數） | 2.7–2.8 秒 | 4.1–4.3 秒 |
| 透過 API 逐頁建立 1000 頁 | 5.1 秒 | 38–40 秒 |

數字是兩次完整測試的範圍；記憶體取自 `docker stats`（不含 page cache），Wiki.js 的數字是兩個容器相加。

### 搜尋命中率（找到 / 應該找到）

| | JustWiki（已發布版） | JustWiki（含多詞修正） | Wiki.js 3 |
|---|---|---|---|
| 繁中 | 204/204，精確率 88% | 204/204，精確率 100% | 0/204 |
| 日文 | 219/219，精確率 78% | 219/219，精確率 100% | 0/219 |
| 韓文 | 221/221，精確率 79% | 221/221，精確率 100% | 134/221 |
| 英文 | 229/229，精確率 81% | 229/229，精確率 100% | 229/229 |

- **Wiki.js 3**：用 PostgreSQL 的 tsvector；中日韓語系沒有對應的斷詞字典，會退回 `simple`，標點之間整段連續的中日文被當成一個詞（例如「上週單一登入出了一點狀況」整句是一個 lexeme），所以搜「單一登入」找不到。韓文則是「배포를」和「배포」被當成不同的詞。搜尋框的標題建議（ILIKE）只看標題，大約找回 20%。在 PostgreSQL 裝 CJK 擴充（pg_bigm、PGroonga、zhparser）再到管理後台改字典或許能改善，這裡沒有測。
- **JustWiki 已發布版**：單一關鍵字全部命中；多個用空白隔開的關鍵字是「任一個符合就算」，所以精確率被拉低（例如「部署 伺服器」回 28 筆，只有 1 筆兩個詞都有，而且排在第 23 名）。修正後先要求所有關鍵字都出現，找不到才退回任一個符合。

## 怎麼跑

需要 Docker、Python 3 和 `requests`。會用到 3100、3200 兩個 port，以及名為 `jw`、`wj-app`、`wj-pg` 的容器和 `bench` 網路（跑完會刪掉）。

```bash
docker pull ghcr.io/pttcodingman/justwiki:latest
docker pull ghcr.io/requarks/wiki:3
docker pull postgres:17-alpine
```

```bash
python3 docs/bench/run.py results.json
```

```bash
python3 docs/bench/report.py results.json
```

- 只跑其中一套：`--only jw` 或 `--only wj`
- 換 image：設定 `JW_IMG`、`WJ_IMG`、`PG_IMG` 環境變數
- 測本機改過的程式碼而不重 build image：`JW_EXTRA="-v $PWD/backend/app/services/search.py:/app/app/services/search.py:ro"`，`results-2026-12-02-search-fix.json` 就是這樣跑的

## 測試方法

- `corpus.py`：用固定亂數種子產生語料。每個語言有 12 句日常句子和 8 個關鍵字；關鍵字自然地寫進句子裡（中日文前後沒有空白、韓文後面接助詞），約三成放進標題。每頁 3–5 段。
- 「應該找到的頁」＝標題或內文含有查詢字串的頁（英文用整個單字比對；多個關鍵字時要全部都有）。每語言 8 組查詢：整個詞、詞的一部分（如「權限」對「權限設定」），以及兩個關鍵字。
- JustWiki 第一次啟動會自帶說明文件頁，這些頁的搜尋結果不計分。
- Wiki.js 的頁面透過 REST API 建立，`render` 帶入對應的 HTML（編輯器平常也是送 HTML），預設語系 `en`；中日韓語系本來就會用 `simple` 字典，斷詞行為相同。
- 冷啟動：從 `docker run`（Wiki.js 為兩個容器）到 `/api/health` 或 `/_api/bootstrap` 回 200，各量 3 次。
- 語料是程式產生的，不是真實的 wiki 內容；冷啟動和記憶體會因機器而異。

## 小主機長時間測試

模擬小團隊在 512 MB 記憶體、1 顆 CPU 的機器上連續使用 2 小時，確認記憶體不會持續上升、不會被 OOM 終止、沒有 5xx，一般頁面讀取的 p95 在 500 ms 內（1.0 版的驗收條件）。

```bash
docker pull ghcr.io/pttcodingman/justwiki:beta
python3 docs/bench/soak.py soak-results.json --minutes 120
python3 docs/bench/soak_report.py soak-results.json
```

`soak-results-2026-12-02.json` 與 `soak-results-2026-12-03.json` 是 1.0 驗收時對 `beta` image（55a0896）跑的兩次結果；第一次有 3 個草稿請求沒拿到回應（當時還沒記錄例外），第二次加上例外記錄後沒有再出現。

1.5.0 發布前（`beta`，a4f5804）再跑一次，結果在 `baselines/2026-12-23-1.5.0-2b6c3e4/soak.json`，也寫進了說明站的「安裝與部署」：30,564 個請求沒有 5xx，頁面讀取 p95 5.8 ms，記憶體 90.8–105.2 MiB，後半段每小時上升 2.4 MiB。第 41 分鐘有 1 個存草稿的請求沒拿到回應。推測是 uvicorn 預設會關掉閒置 5 秒的連線，剛好撞上新送出的請求：另外用同一個 image 實測，閒置 4.995 秒以內的連線都有回應，剛好 5 秒時 40 次有 29 次被關掉。編輯器存草稿失敗時會在 5 秒後重試。

改了目錄樹、關係圖和搜尋的讀取方式之後（ab02395），隔天用新的 image 重跑，結果在 `baselines/2026-12-24-1.5.0-ab02395/soak.json`：頁面讀取 p95 一樣是 5.8 ms，沒有 5xx，記憶體 89.5–105.2 MiB，後半段每小時上升 2.2 MiB。同樣有 1 個存草稿的請求沒拿到回應，這次在第 98 分鐘。

- `soak.py`：以 `--memory 512m --cpus 1` 啟動 image（`JW_IMG` 可換），建立 300 頁（繁中、日、韓、英）和 6 個使用者，開啟每小時一次的自動備份，然後每個使用者隨機瀏覽、看樹狀目錄、搜尋、編輯（每段文字後自動存草稿，每 20 秒送一次「編輯中」心跳）、留言、上傳圖片、看通知，每個動作之間停 1–4 秒。每 30 秒記錄一次 `docker stats` 的記憶體，並記下每個請求的狀態碼與時間；沒拿到回應的請求連同例外一起記錄。
- `soak_report.py`：輸出通過與否（OOM／重啟、5xx、頁面讀取 p95、後半段記憶體趨勢不超過 5 MiB/h）、每 10 分鐘的記憶體，以及各類請求的次數與延遲；有任何一項不通過就以非 0 結束。
- 會用到 3300 port，以及名為 `jw-soak` 的容器與 volume（跑完會刪掉）。

## 壓力測試

逐級增加同時在線的人數，每個模擬使用者做完一個動作馬上做下一個，不停頓，看單核心的實例在多少人時延遲超過 500 ms、會不會出錯，以及多人同時存同一頁時樂觀鎖是否守得住。

### 結果（2026-12-04）

版本：`beta`（49b15ec，1.1.0 發布前）。跑在本機原始碼上，沒有用 image，但和 image 一樣是單一 worker、跑 build 好的前端，並用 `taskset` 綁在 1 顆 CPU 上。機器：12 核心、32 GB 的 Linux。先建 300 頁（繁中、日、韓、英）和 400 個編輯者，每一級跑 60 秒。

| 同時使用者 | 每秒請求數 | p50 | p95 | 頁面讀取 p95 | 5xx／沒拿到回應 |
|---|---|---|---|---|---|
| 5 | 367 | 8 ms | 38 ms | 38 ms | 0 |
| 10 | 346 | 22 ms | 75 ms | 83 ms | 0 |
| 25 | 324 | 71 ms | 142 ms | 153 ms | 0 |
| 50 | 307 | 158 ms | 255 ms | 269 ms | 0 |
| 100 | 292 | 343 ms | 459 ms | 478 ms | 0 |
| 200 | 284 | 712 ms | 873 ms | 890 ms | 0 |
| 400 | 290 | 1,410 ms | 1,650 ms | 1,670 ms | 0 |

- 從 5 人開始，伺服器 CPU 就維持在 95–99%，每秒能處理的請求數停在 290–370 之間。人再多，請求只是排隊等，延遲照人數等比例變長，到 400 人都沒有 5xx，也沒有請求逾時。各種請求（讀頁、搜尋、存檔、上傳等）的延遲差不多，沒有特別慢的。
- 頁面讀取 p95 在 100 人以內低於 500 ms。真實使用者每個動作之間會停幾秒，能撐的人數比這多很多。
- 存檔的 409 是兩個人剛好改到同一頁，屬於預期行為。
- 同時存同一頁：10、50、200 人拿同一個版本號一起送出，每次都只有 1 個成功，其他都回 409。頁面版本只加 1，內容就是成功那一筆。
- 跑完後 `/api/health` 正常，`PRAGMA integrity_check` 回 `ok`。常駐記憶體（RSS）從灌完資料的 101 MiB 漲到 400 人時的 161 MiB。

### 怎麼跑

需要 `make setup` 裝好的 backend venv，以及先跑過 `make build`。

```bash
docs/bench/stress_server.sh /tmp/jw-stress 8790 11
```

```bash
PID=$(pgrep -f "uvicorn app.main:app --host 127.0.0.1 --port 8790" | head -1)
backend/.venv/bin/python docs/bench/stress.py http://localhost:8790 "$PID" stress-results.json \
  --db /tmp/jw-stress/just-wiki.db --levels 5,10,25,50,100,200,400
```

- `stress_server.sh`：參數依序是資料目錄（會先清空）、port、要綁的 CPU 編號。因為登入每個 IP 每分鐘只能試 5 次，它會設 `TRUST_PROXY=true`，讓每個模擬使用者用不同的 `X-Forwarded-For` 登入。只能拿來測試，正式環境不要這樣設。
- `stress.py`：動作比例和 `soak.py` 一樣（瀏覽、目錄樹、搜尋、編輯含草稿、留言、上傳、通知），只是動作之間不停頓。每 2 秒記錄一次伺服器的 RSS 和 CPU，每一級印出一行摘要；最後測同時存同一頁，給了 `--db` 的話再跑 `integrity_check`。完整數字寫進輸出的 JSON，`stress-results-2026-12-04.json` 就是上表那一次。

## 流暢度

在瀏覽器裡實際操作，錄 Chrome 的 performance trace，算動畫、捲動和打字時掉了幾幀。每個情境在幾種 CPU 降速倍數下各跑幾次，取中位數。測試在 `frontend/e2e/bench/`，和一般的瀏覽器測試分開。

CI 的瀏覽器測試 job 最後會快速跑一遍（每個情境一次、不降速、headless，約 1 分鐘），只確認改了 UI 之後情境還操作得了；CI 的機器每次不同又沒有 GPU，那裡的數字不能當基準。

```bash
make bench-smooth
```

- 預設開視窗跑系統裝的 Chrome（`channel: 'chrome'`），畫面 1280×800、2 倍像素（MacBook Air 的螢幕），CPU 降速 1×、4×、6×，每種跑 5 次，十一個情境共 165 次，在 MacBook Air（M3）上大約 12 分鐘。量的時候接電源、關掉其他程式。
- headless 的 Chrome 沒有 GPU，blur、filter 這類效果會被放大很多，所以基準要在有螢幕的實體機器上量。沒有螢幕的機器（容器、CI）加 `BENCH_HEADLESS=1`，量到的數字只能證明測試跑得動。
- 環境變數：`BENCH_RUNS`（次數）、`BENCH_THROTTLES`（例如 `1,4`）、`BENCH_DPR`（像素倍數）、`BENCH_CHANNEL`（`chrome`、`chrome-beta` 或 `chromium`）、`BENCH_PAGES`（灌幾頁，預設 300）。
- 資料：`seed_ui.py` 用和 `stress.py` 一樣的語料建 300 頁，排成三層樹（每 100 頁一個最上層頁面、每 10 頁一個第二層，其餘掛在第二層底下），每頁連到兩個先建好的頁面；再由另一個使用者建一頁重頁面（12 節、約 200 段、10 段程式碼、18 個 KaTeX 公式、3 張 mermaid 圖、5 張圖片），第一段上有一則行內留言。內建導覽會先刪掉，不然 `/` 會轉去導覽頁，看不到頁面清單。
- 大量頁面：`BENCH_PAGES=10000 make bench-smooth` 用同樣的方式灌 10000 頁（約 1 分鐘），只跑 `graph-view` 和 `sidebar-tree` 這兩個會隨頁數變慢的情境，其他情境的資料量固定在 300 頁。結果的 `env.pages` 記著頁數，放進基準資料夾時命名為 `smoothness-10000.json`。

| 情境 | 量的是 |
|---|---|
| `open-heavy-page` | 從首頁站內換到重頁面：`enter` 進場動畫和 mermaid、KaTeX、程式碼高亮同時跑 |
| `skeleton` | 頁面清單晚 1.5 秒回來，骨架畫面的 `shimmer`（每一幀都要重畫背景） |
| `search-modal` | 打開搜尋框（全螢幕 `backdrop-blur` 疊在點格紙上）、打字、關掉 |
| `confirm-modal` | 刪除留言的確認對話框：共用 Modal 的遮罩淡入和 `pop` |
| `comment-flash` | 點正文的留言標記（`thread-flash`），再點留言裡的引文捲回正文（`anchor-flash`） |
| `thanks-stamp` | 按「道謝」：感謝印章的 SVG filter 和轉場 |
| `toc-drawer-mobile` | 390×844 的畫面打開目錄抽屜（`toc-slide-up`） |
| `editor-typing` | 在重頁面的編輯器中段打一句話；打字沒有動畫，主要看 INP 和 long animation frame |
| `graph-view` | 從首頁站內換到關係圖，讓力導向排版跑 3 秒，再用滾輪放大、拖曳平移 |
| `sidebar-tree` | 展開側欄目錄樹裡 5 個收合的節點，再用滾輪捲過整棵樹 |
| `scroll-heavy-page` | 用滑鼠滾輪捲過重頁面 |

每次的指標：

- `dropped_pct`：有東西在動（動畫、捲動、rAF）的幀裡，沒有準時畫出來的比例。判斷方式和 Chrome 自己算流暢度一樣，看 trace 裡每個 vsync 的 `PipelineReporter`，只有影響流暢度的幀沒畫好才算。
- `longest_frame_ms`、`frames_over_33ms`、`frames_over_50ms`：兩次畫好之間隔了多久；連續掉 k 幀，下一幀就算 (k+1) 個 vsync。
- `loaf_count`、`loaf_blocking_ms`、`longest_loaf_ms`：Long Animation Frames API 量到的主執行緒卡頓。
- `inp_ms`：操作期間最慢的一次互動（按鍵、點擊到畫面更新）。
- `duration_ms`：整個操作花了多久。

結果在 `frontend/test-results/bench/`：`smoothness.jsonl` 是每一次的原始數字，`smoothness.json` 是取完中位數、附上環境資訊的結果，`traces/` 是每個情境、每個降速倍數最後一次的 trace（`.json.gz`，可以直接拖進 Chrome DevTools 的 Performance 面板）。下次執行會先清掉這個資料夾，要留下來當基準的話，把 `smoothness.json` 複製到 `docs/bench/baselines/<日期>-<版本>-<commit>/`。

## API 延遲與資料量

`backend/scripts/bench.py` 直接寫 DB 灌一個 wiki（三層樹、受限的子樹、API token、每頁 3 個反向連結，加上一頁約 200 段、50 個 wikilink、有 300 個版本的長頁面），起一個 uvicorn，用 10 個連線同時送請求，量每個情境的 p50、p95 和每秒請求數，也量用已有資料重啟要多久（3 次取中位數）、資料庫大小和伺服器的 RSS。跑完會刪掉資料目錄。伺服器用執行這個腳本的 Python，要用部署時的版本（Docker image 是 3.12）。

```bash
backend/.venv/bin/python backend/scripts/bench.py --pages 3000 --json latency-3000.json
backend/.venv/bin/python backend/scripts/bench.py --pages 10000 --json latency-10000.json
```

- 情境：讀頁（編輯者、admin、API token）、目錄樹（快取熱、快取冷、admin）、關係圖、搜尋（隨機詞、每頁都有的詞、每 1000 頁才有一次的詞）、長頁面的版本列表與 v1 對 v300 的 diff、連續存長頁面 50 次。`--only` 接正規表示式，只跑名稱符合的情境。
- p95 是 10 個連線同時送的結果，單一 worker 一次處理一個請求，所以包含排隊的時間；「目錄樹（快取冷）」和「存長頁面」一次只送一個，比較接近單一請求要花多久。
- 灌資料：3000 頁約 5 秒，10000 頁約 50 秒。

### 結果（2026-12-12）

版本：a1bbe0e（1.3.0 之後的 beta），Python 3.12.9。機器：MacBook Air（M3，8 核心，24 GB）。3000 頁是 5 次的中位數，10000 頁跑 1 次。

| 情境 | 3000 頁 p50 | 3000 頁 p95 | 10000 頁 p50 | 10000 頁 p95 | p95 倍數 |
|---|---|---|---|---|---|
| 讀頁（編輯者） | 7 ms | 9 ms | 7 ms | 8 ms | 0.9× |
| 讀頁（admin） | 6 ms | 11 ms | 6 ms | 10 ms | 1.0× |
| 目錄樹（編輯者，快取熱） | 490 ms | 770 ms | 1,747 ms | 2,784 ms | 3.6× |
| 目錄樹（編輯者，快取冷，一次一個） | 21 ms | 22 ms | 69 ms | 113 ms | 5.1× |
| 目錄樹（admin） | 682 ms | 964 ms | 2,222 ms | 3,075 ms | 3.2× |
| 關係圖（編輯者） | 1,487 ms | 2,466 ms | 4,826 ms | 8,022 ms | 3.3× |
| 關係圖（admin） | 1,705 ms | 2,725 ms | 5,308 ms | 9,344 ms | 3.4× |
| 搜尋隨機詞（編輯者） | 100 ms | 168 ms | 215 ms | 315 ms | 1.9× |
| 搜尋隨機詞（admin） | 261 ms | 353 ms | 798 ms | 1,012 ms | 2.9× |
| 搜尋每頁都有的詞 | 203 ms | 283 ms | 737 ms | 1,165 ms | 4.1× |
| 搜尋很少出現的詞 | 6 ms | 9 ms | 8 ms | 11 ms | 1.2× |
| 長頁面版本列表 | 35 ms | 46 ms | 36 ms | 43 ms | 0.9× |
| 長頁面 v1 對 v300 的 diff | 40 ms | 76 ms | 42 ms | 80 ms | 1.0× |
| 存長頁面（一次一個） | 26 ms | 29 ms | 33 ms | 37 ms | 1.3× |

| | 3000 頁 | 10000 頁 |
|---|---|---|
| 用已有資料重啟 | 0.76 秒 | 0.76 秒 |
| 資料庫（含 FTS 索引） | 64 MiB | 151 MiB |
| 伺服器 RSS 最高 | 202 MiB | 329 MiB |

同一天、同一台機器、同一個 commit 跑 10000 頁的流暢度（`BENCH_PAGES=10000`，各 5 次的中位數）：

| 情境 | CPU | 300 頁：掉幀／最長一幀 | 10000 頁：掉幀／最長一幀 | 10000 頁 long animation frame 總阻塞 |
|---|---|---|---|---|
| `graph-view` | 1× | 0.3% / 33 ms | 71% / 250 ms | 0.9 秒 |
| `graph-view` | 4× | 3.2% / 67 ms | 95% / 1,467 ms | 19.6 秒 |
| `graph-view` | 6× | 9.2% / 117 ms | 97% / 2,417 ms | 26.9 秒 |
| `sidebar-tree` | 1× | 0.7% / 33 ms | 0% / 17 ms | 0 秒 |
| `sidebar-tree` | 4× | 0.8% / 33 ms | 30% / 133 ms | 0.2 秒 |
| `sidebar-tree` | 6× | 0.8% / 33 ms | 42% / 200 ms | 0.5 秒 |

### 已知瓶頸

頁數從 3000 增加到 10000（3.3 倍）時，下面幾項的 p95 超過 500 ms，或成長明顯比頁數快：

- 目錄樹 `/api/pages/tree`：一次一個請求時，p95 從 22 ms 變成 113 ms（5.1 倍），成長比頁數快。10 個連線同時要時，p95 是 2.8 秒（編輯者）和 3.1 秒（admin）。
- 關係圖 `/api/pages/graph`：成長和頁數差不多（3.3–3.4 倍），但 10000 頁時 p95 已經是 8–9 秒，一次請求約 0.5 秒。瀏覽器畫關係圖也很慢：CPU 不降速時掉幀 71%、最長一幀 250 ms；降速 4×、6× 時最長一幀 1.5–2.4 秒。
- 搜尋每頁都有的詞：p95 從 283 ms 變成 1,165 ms（4.1 倍）。admin 搜尋隨機詞也超過 1 秒（1,012 ms）。
- 側欄目錄樹：CPU 不降速時沒有問題，但降速 4×、6× 時，10000 頁掉幀 30–42%，300 頁時不到 1%。

讀頁、版本列表、diff、少見詞搜尋和重啟時間，在兩種頁數下都差不多。

## 環境資訊與比對

`stress.py`、`soak.py`、流暢度測試和 `bench.py` 的結果都附一個 `env` 區塊（`env.py` 產生）：commit、VERSION、機器型號、CPU、核心數、記憶體、作業系統、Python 版本；壓力測試另外記伺服器綁在哪幾顆 CPU，長時間測試記 image 的 ID，流暢度記 Chrome 版本、畫面大小、像素倍數和頁數，`bench.py` 記頁數、請求數和連線數。

```bash
make bench-compare BASE=舊的結果或基準資料夾 NEW=新的結果
```

- `compare.py` 認得四種結果檔，也可以給一個基準資料夾，裡面每個認得的 JSON 檔都會讀（例如 `stress.json`、`soak.json`、`smoothness.json`、`smoothness-10000.json`、`latency-3000.json`）。同一種結果、同樣頁數的兩邊都有才比。輸出 Markdown 表格，可以直接貼進 PR。
- 有退步就以 1 結束；兩邊的 CPU、核心數、記憶體或 Chrome 版本不同，數字不能比，以 2 結束（確定要比加 `--force`）。沒有 `env` 的舊結果只會提醒。
- 壓力測試和長時間測試的門檻：延遲 p95 慢 15% 以上且至少 5 ms、每秒請求數少 10% 以上、出現 5xx 或沒拿到回應、記憶體每小時上升超過 5 MiB。
- 流暢度的門檻：掉幀比例多 5 個百分點以上、最長一幀慢 20% 以上且超過 50 ms、INP 慢 30% 以上且超過 100 ms。
- `bench.py` 的門檻：p95 慢 30% 以上且至少 5 ms、每秒請求數少 20% 以上、重啟慢 15% 以上。
- 壓力測試的門檻驗過一次：2026-12-11 在同一台機器、同一個 commit（d502442）連跑 3 次，結果如下表。100 人以內各項差距都在 5% 以內，200 人以上延遲最多差 10%、每秒請求數最多差 6%，都沒碰到門檻；3 次兩兩互比都是「沒有退步」，把其中一次的延遲加 20%、每秒請求數減 12% 則會被抓出來。長時間測試的門檻還沒驗過，仍是估計。

| 同時使用者 | 每秒請求數（3 次） | p95（3 次） | 頁面讀取 p95（3 次） |
|---|---|---|---|
| 5 | 788 / 791 / 797 | 11 / 11 / 11 ms | 10 / 9 / 9 ms |
| 10 | 735 / 740 / 742 | 27 / 27 / 27 ms | 22 / 22 / 22 ms |
| 25 | 675 / 679 / 682 | 57 / 57 / 56 ms | 56 / 55 / 55 ms |
| 50 | 623 / 622 / 621 | 111 / 112 / 113 ms | 110 / 112 / 116 ms |
| 100 | 586 / 583 / 585 | 212 / 211 / 215 ms | 214 / 214 / 217 ms |
| 200 | 552 / 536 / 522 | 425 / 452 / 467 ms | 428 / 458 / 469 ms |
| 400 | 529 / 503 / 501 | 870 / 929 / 936 ms | 871 / 930 / 939 ms |

3 次都沒有 5xx、沒拿到回應或非預期的 4xx，同時存同一頁每次都只有 1 筆成功，跑完 `integrity_check` 都是 `ok`。第 2 次存成第一份基準：`baselines/2026-12-11-1.3.0-d502442/stress.json`（1.3.0 之後的 beta）。上面 2026-12-04 那次的結果沒有環境資訊，不能拿來比。

流暢度和 `bench.py` 的門檻在 2026-12-12 驗過：MacBook Air（M3），流暢度 300 頁連跑 3 次，`bench.py` 3000 頁連跑 5 次（都是 a1bbe0e）；10000 頁的流暢度和 `bench.py` 各再補跑 2 次，湊成 3 次（1ea7675，只多了文件和門檻的改動）。同一情境、同一降速倍數的中位數裡：

| 指標 | 同版本最大差距（預設頁數） | 同版本最大差距（10000 頁） | 門檻 |
|---|---|---|---|
| 掉幀比例 | 4.2 個百分點（`editor-typing` 6×：9.7% / 12% / 13.8%） | 2.1 個百分點（`sidebar-tree` 4×） | 5 個百分點 |
| 最長一幀 | 常在 16.7 和 33.3 ms 之間差一個 vsync；超過 50 ms 的最多差 12.5% | 12.5%（`sidebar-tree` 4×：133 / 150 ms） | 20%，且超過 50 ms |
| INP | 超過 100 ms 的最多差 18%（`confirm-modal` 4×：88 / 96 / 104 ms） | 4% | 30%，且超過 100 ms |
| `bench.py` p95 | 25%（目錄樹、關係圖這類要排隊的情境） | 27%（版本列表） | 30%，且至少 5 ms |
| `bench.py` 每秒請求數 | 13% | 12% | 20% |
| 用已有資料重啟 | 3% | 1% | 15% |

原本最長一幀的門檻是「超過 33 ms」，16.7 跳到 33.3 ms 就會誤判，所以改成 50 ms（60 Hz 下連掉三幀）。調整後，每一組同版本的結果兩兩互比都是「沒有退步」。`bench.py` 的 p95 離門檻只剩 3–5 個百分點，比對結果只差一點點就被判退步時，先重跑一次再下結論。刻意加入退步時抓得到：讀頁的 API 多等 30 ms，3 種讀頁的 p95 和每秒請求數都被判為退步；在每個情境的頁面裡加一段每幀佔用主執行緒 20 ms 的 requestAnimationFrame 迴圈，11 個情境都被判為掉幀比例退步，其中 6 個的最長一幀也被判為退步。這兩個驗證用的改動都沒有 commit。

「目錄樹（快取冷）」只有 30 個樣本，p95 取的是第 3 慢的那個。伺服器大約每 13 個請求會停頓一次、多花 55 ms 左右，30 個裡碰到 2 次時 p95 是 32 ms，碰到 3 次就變成 77 ms。2026-12-24 用 f9ec08c 和 ab02395 交替各跑 3 次，兩版的停頓間隔和長度都一樣。這一項被判退步時，先看 p50 和每秒請求數有沒有跟著變；`baselines/2026-12-24-1.5.0-ab02395/latency-3000.json` 就是碰到 3 次的結果。

第 1 次的結果存成基準：`baselines/2026-12-12-1.3.0-a1bbe0e/`，裡面有 `smoothness.json`、`smoothness-10000.json`、`latency-3000.json`、`latency-10000.json`。

## 每版發布前

beta 合進 main 之前，在同一台機器上跑完下面幾項，結果放進 `baselines/<日期>-<版本>-<commit>/`，和上一版的基準比對後，把比對表貼進 release PR。

1. `make test-e2e-full`：瀏覽器測試和端到端 API 測試全部跑一遍，包括平常 CI 會略過、標了 `@full` 的版面比對。每次都從空的資料庫開始，不會碰到 wiki-beta 或正式站。
2. `make bench-baseline`：壓力測試，寫出 `stress.json`。有沒 commit 的改動時會拒絕執行，免得量到的數字對不回 commit。伺服器預設綁最後一顆 CPU，可以用 `BENCH_CPU`、`BENCH_PORT` 換。
3. 長時間測試：要 docker，在有 docker 的機器上跑 `soak.py`，輸出改名為 `soak.json` 放進同一個資料夾。
4. 流暢度：要有螢幕的實體機器，跑 `make bench-smooth`，把 `frontend/test-results/bench/smoothness.json` 複製進同一個資料夾；再跑 `BENCH_PAGES=10000 make bench-smooth`，把結果存成 `smoothness-10000.json`。
5. API 延遲：用部署時的 Python 版本跑 `backend/scripts/bench.py --pages 3000 --json <資料夾>/latency-3000.json`，以及 `--pages 10000 --json <資料夾>/latency-10000.json`。
6. `make bench-compare BASE=docs/bench/baselines/<上一版> NEW=docs/bench/baselines/<這一版>`。

每一項都要和上一版在同一台機器上量。機器換了，`bench-compare` 會以 2 結束；這時先用新機器重量上一版，把那份當作新的比對基準。
