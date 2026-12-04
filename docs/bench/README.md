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
