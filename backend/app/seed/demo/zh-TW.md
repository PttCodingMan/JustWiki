![JustWiki 主畫面：左側頁面樹、中間是頁面內容、右側目錄](/api/media/hero.png)

## 為什麼選 JustWiki

| 比較對象 | JustWiki 的不同 |
|----------|-----------------|
| Outline | 不用 PostgreSQL、Redis、MinIO，也不用 4 CPU / 8 GB 的機器 |
| Wiki.js | 不用 PostgreSQL，一個容器、約六分之一的記憶體；中日文關鍵字夾在沒有空白的句子裡、韓文單字後面接著助詞，都搜得到，Wiki.js v3 預設的搜尋會漏掉 |
| BookStack | 頁面可以無限巢狀，不是 Book → Chapter → Page 三層到底 |
| Notion、Obsidian | 自架，資料在自己的機器上，並有完整的多人協作 |

## 裝好就有

- 輕量自架：一個 Docker 容器，資料就是一個 SQLite 檔加媒體資料夾
- 中日韓搜尋：沒有空白的中日文句子、接著助詞的韓文單字，都切得出關鍵字
- 頁面權限：用使用者和群組決定誰能看、誰能改，子頁面跟著上層走
- AI 讀寫：內建 MCP 伺服器，Claude Code、Cursor 能用你的權限查資料、寫頁面
- 匯入：Markdown 資料夾、Obsidian、HackMD、Wiki.js、Notion 的內容連同階層、連結和圖片一起搬進來
- Git 同步：把一個分支或所有公開頁面定期推到 git repo，給唯讀的鏡像網站用

:::info
本站唯讀，編輯、版本歷史、留言等功能請自架一份來試，部署步驟在 [GitHub](https://github.com/PttCodingMan/JustWiki)。
:::

想知道團隊 wiki 寫起來是什麼感覺，讀讀 [[index|留給你看的]]；想從頭學起，從 [[quick-start|快速上手]] 開始。

---
