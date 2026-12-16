# 備份與還原

JustWiki 存的所有東西都在 `data` 資料夾裡：SQLite 資料庫和媒體檔（見 [[install|安裝與部署]] 的「資料與備份」）。管理員在 **管理 → 備份與還原** 可以找到下列選項。

## 不透過 JustWiki 讀取資料

JustWiki 存的內容，不打開 JustWiki 也讀得到，要換工具時也能整份帶走：

- **資料庫**：`just-wiki.db` 是一般的 SQLite 檔，用 `sqlite3` 指令或 DB Browser for SQLite 就能開，頁面的 Markdown 原文在 `pages` 資料表的 `content_md` 欄位。服務執行中時，請開 **下載備份** 那個 `.zip` 裡的副本，不要直接開正在使用的檔案。
- **一頁一個 Markdown 檔**：下方 Git 備份的 `pages/` 資料夾收著每一頁，檔案開頭寫著標題、父頁、標籤和更新時間。只要一部分頁面時，可以用 `jw clone` 拉成資料夾（見 [[developer|開發者指南]] 的「命令列同步（jw）」），或在頁面上按 **下載 .md**（見 [[browse|搜尋與瀏覽]] 的「匯出單頁」）。
- **誰改了什麼**：每次儲存都會留下一個版本，任兩版都能比較（見 [[collaboration|協作]] 的「版本歷史」）；側邊欄的 **最近變更** 列出誰在什麼時候建立、更新或刪除了哪一頁。在 Git 備份的儲存庫裡比較兩個 commit，也看得出這兩次備份之間每頁改了哪幾行。
- **帶到別處**：Git 備份的 `just-wiki.sql` 是整個資料庫的 SQL 文字檔，歷史版本、留言和權限都在裡面。旁邊的 `restore.py` 只用 Python 標準函式庫，不必安裝 JustWiki，就能把它轉回含 SQLite 資料庫和媒體檔的 `.zip`。

## 從網頁操作

**下載備份** 會得到一個包含資料庫與所有媒體檔的 `.zip`。

**還原** 上傳備份的 `.zip`，會 **取代目前所有資料**。

要做匯入這類大動作之前，先下載一份備份，出錯時才退得回來。

## 在伺服器上操作

直接複製 `data` 資料夾就是完整備份。用原始碼執行時，`make backup` 會把資料庫複製到 `backup/` 並加上時間戳。

:::warning
JustWiki 使用 SQLite 的 WAL 模式。在伺服器上直接複製資料庫檔案時，請先停止服務，或連同 `just-wiki.db-wal` 一起複製；網頁上的 **下載備份** 會自動處理這件事。
:::

搬到新機器時，放好 `.env`、`docker-compose.yml` 與 `data` 資料夾再啟動即可。

## 自動備份

預設每 24 小時備份一次、保留最近 7 份，存在 `data/backups/`。格式和 **下載備份** 的 `.zip` 相同，可以直接拿來還原。你可以：

- 開關自動備份，調整間隔與保留份數
- 更改備份資料夾（伺服器上的絕對路徑），儲存前會先確認可以寫入
- 按 **立即備份** 馬上產生一份，或從備份紀錄下載任何一份

超過保留份數時，只會刪掉 JustWiki 自己命名的備份檔（`just-wiki-backup-….zip`），同一個資料夾裡的其他檔案不會被動到。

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

## 升級前備份

升級到新版、啟動時有資料庫遷移要執行，會先在備份資料夾留一份 `just-wiki-before-<新版號>-<時間>.zip`，再開始遷移。這份不受保留份數限制，不會被自動刪除；寫不出來時不會遷移，服務也不會啟動，log 會寫明原因與處理方式。要退回舊版時，把 image 換回原本的版本，再用這份備份還原（步驟見 [[install|安裝與部署]] 的「升級」）。

## 備份到 S3、MinIO 或 FTP

用 [rclone](https://rclone.org/) 把雲端儲存或 FTP 掛載成伺服器上的資料夾，再把備份資料夾指過去即可，JustWiki 不用另外設定。rclone 也支援 SFTP、WebDAV 等其他服務。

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

## Git 備份

每隔一段時間把整個網站推送到一個 git 儲存庫，備份就放在另一台機器上。在 **Git 備份** 填入儲存庫的 HTTPS 網址、分支和可以推送的存取 token。內容有變動才會新增 commit，沒變動時不會推送。儲存庫裡有：

- `just-wiki.sql`：整個資料庫的 SQL 文字檔，包含頁面、歷史版本、帳號、權限、留言與設定
- `media/`：所有媒體檔
- `pages/`：每一頁的 Markdown，方便直接在 GitHub、Gitea 上閱讀；還原時用不到

:::warning
儲存庫裡有密碼雜湊、API token 雜湊、SSO 密鑰，以及用 `SECRET_KEY` 加密的兩步驟驗證金鑰，**務必設為私人**。Git 備份的存取 token 本身不會寫進備份。
:::

從 git 還原：clone 儲存庫，在裡面執行 `python3 restore.py`，會產生 `just-wiki-backup.zip`；再用 **還原** 上傳，最後到 Git 備份重新填一次存取 token，同步目標的 token 也要各自重新填。還原到 `SECRET_KEY` 不同的伺服器時，所有人的驗證器驗證碼都會失效（見 [[admin|管理員指南]] 的 `SECRET_KEY`）。

## 同步目標

定期把一部分頁面推到 git 儲存庫，給唯讀的鏡像站讀取。到 **同步目標** 新增目標，選擇要推送哪些頁面：某一頁和它底下的頁面，或所有公開頁面；再填入儲存庫的 HTTPS 網址、分支和存取 token。每個目標推到自己的儲存庫和分支，內容有變動才會新增 commit。

儲存庫裡是一頁一個 Markdown 檔，格式和 `jw` 命令列工具相同，另外有這些頁面用到的媒體檔；格式的細節見 [docs/sync-format.md](https://github.com/PttCodingMan/JustWiki/blob/main/docs/sync-format.md)。設了自己權限的頁面，連同它底下的頁面，一律不會推出去；目標會列出這些頁面，讓你知道哪些沒有推。帳號、權限、留言和歷史版本都只留在這個站上。

目標也可以改成用公開頁面建出靜態網站，不推頁面檔，見 [[static-site|發布成靜態網站]]。

:::warning
推出去的內容會留在儲存庫的歷史裡。如果有頁面不該推出去，例如原本公開、後來改成限制的頁面，請在目標上按 **重建歷史**：分支會換成只有一個 commit，內容是現在要推送的頁面。之前別人 clone 或 fork 的副本仍然留著舊內容。
:::
