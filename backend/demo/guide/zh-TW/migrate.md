# 從其他工具搬家

Markdown 資料夾、Obsidian、HackMD、Wiki.js 和 Notion 的內容都可以搬進 JustWiki，頁面階層、連結、圖片會跟著過來。只有管理員可以匯入。

## 流程

1. **從原本的工具匯出**：照下面各來源的步驟，拿到一個 `.zip`。HackMD 的單篇筆記可以直接用 `.md`。
2. **上傳**：到 管理 → **從 Markdown 匯入**，選擇檔案。**來源** 用「自動偵測」就好，**匯入到** 選要放在哪個頁面底下。檔案上限 200 MB。
3. **看匯入報告**：完成後會列出新建的頁面和警告，例如找不到目標的連結、不支援的附件。

:::tip
匯入會一次建立很多頁面。先下載一份備份，匯錯了可以還原（見 [[backup|備份與還原]]）。
:::

## 各來源怎麼匯出

### Markdown 資料夾

GitHub wiki、MkDocs、Docusaurus、GitBook，或一般的筆記資料夾，都是把整個資料夾壓成 `.zip`。GitHub wiki 可以先 `git clone https://github.com/<帳號>/<repo>.wiki.git` 再壓縮。

會轉換：資料夾變成父頁面（`index.md` / `README.md` 當資料夾本身的頁面）、相對路徑的 `.md` 連結、圖片與附件、常見的 HTML、`:::note` 等提示區塊。

### Obsidian

把整個 vault 資料夾壓成 `.zip`，連同 `.obsidian/` 一起。JustWiki 靠它認出這是 Obsidian vault，並讀取換行設定。

會轉換：`[[筆記]]` 與別名、`![[圖片]]`、`![[筆記]]` 嵌入、`> [!note]` callout、`#標籤`、`%%註解%%`，換行方式依照 vault 的 Strict line breaks 設定。

### HackMD / HedgeDoc

單篇筆記下載成 `.md` 直接上傳；多篇筆記下載後壓成一個 `.zip`。

會轉換：第一個 H1 當標題、`###### tags:`、`:::success` / `:::spoiler`、`{%youtube %}` 等嵌入、`[TOC]`。

### Wiki.js 2.x

Wiki.js 的內容預設只存在資料庫裡，要先讓它把內容寫成檔案：

1. 管理後台 → **Storage** → **Local File System**，啟用並設定存放路徑，按 **Apply**。
2. 在同一頁執行 **Dump all content to disk**，所有頁面和上傳的檔案會寫到那個路徑。
3. 把那個資料夾壓成 `.zip`。用 Docker 安裝的話，路徑要在掛載的 volume 裡，或用 `docker cp` 複製出來。

已經在用 Git 儲存的話，直接把那個 Git repo 壓成 `.zip` 也可以。

會轉換：頁面路徑變成階層、`title` / `tags` 等資訊、絕對路徑連結與 `/uploads` 圖片、語系資料夾、`{.is-info}` 提示區塊、視覺編輯器的 `.html` 頁面、`diagram` 區塊（轉成 SVG 圖片）。舊網址可以自動轉址，見下面的「保留舊網址」。

### Notion

1. 匯出整個工作區：**Settings → General → Export all workspace content**。只匯出一頁：頁面右上角 **•••** → **Export**，並打開 **Include subpages**。
2. 格式選 **Markdown & CSV**。**Create folders for subpages** 保持開啟，JustWiki 靠資料夾還原頁面階層。
3. 下載的 zip 不用解壓，直接上傳。大型工作區的 zip 裡會再分成 `Part-1`、`Part-2`… 幾個 zip，也一樣直接上傳。

會轉換：頁面階層（標題會去掉 Notion 加在檔名後面的 ID）、頁面之間的連結、指向匯出範圍內頁面的 `notion.so` 連結、圖片、callout。資料庫會變成一頁表格，列出所有屬性，每一列的頁面放在它底下；關聯欄位會變成頁面連結。

## 不會搬過來的東西

- 原本的作者、建立與修改時間、版本歷史。匯入的頁面建立者是執行匯入的管理員，也不會發送通知。
- 留言與頁面權限。
- 找不到目標的連結：保留文字，列在匯入報告裡。
- Notion 資料庫的檢視（篩選、排序、看板）。公式與彙總只留下匯出當下的值，表格之後也不會跟著每一列的頁面更新。

## 保留舊網址

從 Wiki.js 匯入的頁面會記住原本的網址。舊網域改指向 JustWiki 之後，舊連結（例如 `/en/guide/setup`）會自動轉到對應的頁面，書籤和貼在別處的連結都不會失效。

建議的順序：

1. 先在新的網址架好 JustWiki，匯入內容並確認沒問題。
2. 把舊網域改指向 JustWiki，並把 `PUBLIC_BASE_URL` 和 `ALLOWED_ORIGINS` 改成舊網域，見 [[install|安裝與部署]]。
3. 打開幾個舊連結，確認會轉到正確的頁面。

轉址的規則：

- 大小寫、結尾的 `/`、語系前綴（例如 `/en/`）都不影響。
- 只有讀得到該頁的人會被轉址。未登入的訪客會先被帶去登入，登入後再到該頁；讀不到的人看到的和不存在的網址一樣，舊網址不會洩露受限頁面。
- 和 JustWiki 自己的路徑（例如 `/search`、`/admin`）重複的舊網址不會轉址，匯入時會列在報告裡。
- 頁面在回收桶時不轉址，還原後恢復；永久刪除後，轉址也一起刪除。
- 同一份內容重新匯入時，舊網址會改指向最新匯入的頁面。

其他來源的網址在別人的網域上（例如 `notion.so`），沒辦法轉址。

## 匯入之後

- 看完匯入報告的警告，補上找不到的連結或附件。
- 在頁面樹裡拖曳，把頁面放到合適的位置，見 [[organize|整理頁面]]。
- 需要限制誰能看、誰能改的頁面，設定權限，見 [[permissions|權限與帳號]]。
