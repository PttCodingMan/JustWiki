# AI 工具（MCP）

JustWiki 在 `/mcp` 提供 [MCP](https://modelcontextprotocol.io/) 伺服器（Streamable HTTP）。接上之後，Claude Code、Cursor 等 AI 工具就能搜尋、閱讀 wiki，也能建立和修改頁面，例如「查一下我們的部署流程」「把今天的會議紀錄整理成一頁」。

## 1. 建立 API 金鑰

在 **個人檔案 → API 金鑰** 建立個人金鑰；金鑰怎麼運作見 [[developer|開發者指南]] 的「API 金鑰」。給 AI 工具用時：

- **唯讀** 金鑰讓它搜尋、閱讀；**讀寫** 還能建立、修改頁面。只是要讓它查資料時，唯讀就夠了
- **限定範圍** 讓它只能待在某一頁和它的子頁面裡，代理就不會動到 wiki 的其他部分
- viewer 帳號不能建立金鑰，所以無法使用 MCP

## 2. 接上 AI 工具

以 Claude Code 為例：

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

網址換成你的 wiki，路徑固定是 `/mcp`，結尾不要加 `/`。用 `claude mcp list` 可以確認是否連上。

其他客戶端在 MCP 設定裡填入網址 `https://wiki.example.com/mcp`，並加上同樣的 `Authorization` 標頭。目前只支援能自訂標頭的客戶端，還不支援 OAuth 登入。

## 3. 安裝 JustWiki skill（Claude Code）

repo 附了一個 agent skill，教 Claude Code 正確使用 wiki：用 slug 寫頁面連結、編輯前先讀版本、遇到衝突重新讀取，以及 MCP 做不到的事（從垃圾桶還原、上傳超過 1 MB 的檔案）改用 REST API。

安裝給所有專案使用：

```bash
mkdir -p ~/.claude/skills/justwiki
curl -fsSL https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/skills/justwiki/SKILL.md \
  -o ~/.claude/skills/justwiki/SKILL.md
```

只想在某個專案使用時，改放到該專案的 `.claude/skills/justwiki/`。開一個新的 Claude Code 對話，輸入 `/skills`，清單裡出現 `justwiki` 就代表裝好了。要更新時再執行一次同樣的指令。

要讓 Claude 使用 REST API，啟動 Claude Code 前先把 wiki 網址和金鑰設成環境變數：

```bash
export JW_URL="https://wiki.example.com"
export JW_TOKEN="jwk_xxxxxxxx"
```

## 提供的工具

| 工具 | 說明 |
|------|------|
| `search_pages` | 全文搜尋，回傳頁面、命中片段和上層頁面的標題 |
| `find_passages` | 找出和問題相關的段落，附上所在頁面與標題 |
| `read_page` | 讀取頁面的 Markdown 內容、版本號與標籤；用 `section` 可以只讀某個標題和它底下的內容 |
| `get_page_outline` | 列出頁面的標題和每一節的長度 |
| `list_child_pages` | 列出某頁的子頁面；不給 slug 則列出最上層頁面 |
| `get_backlinks` | 列出連到某頁的頁面 |
| `find_orphan_pages` | 列出沒有其他頁面連到的頁面，可用 `under` 只查某頁底下 |
| `find_broken_links` | 列出指向不存在或已在垃圾桶頁面的連結，可用 `under` 只查某頁底下 |
| `list_page_versions` | 列出頁面的舊版本 |
| `read_page_version` | 讀取某個舊版本的標題與內容 |
| `diff_page_versions` | 比較兩個版本的差異，可以包含目前版本 |
| `list_tags` | 列出所有使用中的標籤和各自的頁面數 |
| `list_comments` | 列出頁面的留言與回覆，以及各討論串是否已解決 |
| `list_due_reviews` | 列出定期審閱已逾期或快到期的頁面 |
| `read_media` | 讀取媒體檔：圖片以圖片回傳，SVG 和文字檔以文字回傳，PDF 以檔案回傳 |
| `create_page` | 建立頁面，可指定父頁面 |
| `update_page` | 取代頁面的標題或整份內容 |
| `edit_page` | 把頁面中唯一出現的一段文字換成新文字 |
| `set_page_tags` | 以一組新的標籤取代頁面原本的標籤 |
| `move_page` | 把頁面連同子頁面搬到另一個父頁面底下，或搬到最上層 |
| `revert_page` | 還原到某個舊版本，還原後成為新版本 |
| `delete_page` | 把頁面連同子頁面移到垃圾桶；只有建立者或管理員可以刪除 |
| `add_comment` | 在頁面留言，或回覆某個討論串 |
| `resolve_comment` | 把討論串標為已解決，或重新打開 |
| `verify_page` | 把定期審閱的頁面標記為已確認 |
| `upload_media` | 上傳 1 MB 以內的圖片、PDF 或文字檔，回傳可以貼進頁面的 Markdown |

最後十一個寫入工具需要讀寫金鑰。

## 權限與版本

- 工具以金鑰擁有者的身分執行，只看得到他有權閱讀的頁面。設了[[permissions|頁面權限]]而清單上沒有你的頁面，在任何工具裡都不會出現，`find_orphan_pages` 和 `find_broken_links` 也只依你看得到的頁面判斷。
- `update_page` 與 `edit_page` 要帶讀取時的版本號 `base_version`，期間頁面被別人改過就會拒絕。AI 必須重新讀取再改一次，所以不會蓋掉別人的修改。
- 用 `section` 讀到的只是頁面的一部分，`update_page` 取代的卻是整頁內容。AI 要改某一節時應該用 `edit_page`，頁面的其他部分不會動到。
- 每次修改都會留下版本歷史，也會照常通知訂閱者，AI 改錯了可以像平常一樣還原。AI 自己要回到舊版時用 `revert_page`，效果和版本歷史的還原按鈕相同；`diff_page_versions` 可以比較兩個版本改了什麼。
- `delete_page` 和刪除按鈕一樣，把頁面連同子頁面移到垃圾桶：只有頁面建立者或管理員可以刪除，刪掉的頁面可以在網頁介面的垃圾桶還原。
- 用 `upload_media` 上傳的檔案，在有頁面連結到它之前只有上傳者看得到；之後和在編輯器上傳的檔案一樣，看得到該頁面的人就看得到。
- 透過 MCP 讀取頁面不會計入瀏覽次數。

## 替 AI 開專用帳號

讓 AI 用自己的帳號，在版本歷史和最近變更裡就分得出哪些是 AI 改的；不想再讓它使用時，停用這個帳號，它的金鑰也會一起失效。

1. 在[[admin|管理員指南]]的「使用者」新增一個 editor 帳號，例如 `ai-bot`，顯示名稱可以註明是 AI。
2. 用這個帳號登入建立 API 金鑰，**限定範圍** 選 AI 負責的頁面樹最上層，再把金鑰交給 AI 工具。

這把金鑰只能編輯這棵頁面樹，不能建立最上層頁面，也不能把頁面移到樹外；其他頁面照這個帳號的權限唯讀。如果這棵樹設了[[permissions|頁面權限]]，要給這個帳號（或它所在的群組）寫入權限。限定範圍的金鑰一律沒有管理員權限，帳號是 admin 也一樣。

## 讓 AI 維護知識庫（LLM Wiki）

LLM Wiki 是讓 AI 持續整理一份 wiki 的做法：AI 讀新資料時更新相關頁面，回答問題時查 wiki，並定期檢查連結。在 JustWiki 可以這樣安排：

- **結構**：開一個最上層頁面當入口和目錄，底下放「來源」（原始資料，只新增不修改）、整理出來的主題頁，以及一頁「紀錄」，記下每次整理了什麼。
- **加入資料**：用 `create_page` 把原文存到「來源」底下，用 `search_pages`、`read_page` 找出相關的主題頁並用 `edit_page` 更新，最後在紀錄頁補一行。
- **回答問題**：用 `find_passages` 找相關段落，再用 `search_pages`、`get_backlinks` 找其他頁面；值得留下的答案存成新頁面。
- **定期檢查**：在入口頁上執行 `find_orphan_pages` 和 `find_broken_links`（`under` 填入口頁的 slug），補上缺的連結；需要重新分類時用 `set_page_tags`、`move_page`。

這套規則寫進 AI 的指示檔（例如專案裡的 `CLAUDE.md` 或 `AGENTS.md`），AI 每次都會照同樣的結構整理。

## MCP 做不到的事

從垃圾桶還原頁面沒有 MCP 工具，`upload_media` 也只收 1 MB 以內的檔案。請在網頁介面操作，或用同一把金鑰呼叫 REST API（見 [[developer|開發者指南]]）；上面的 skill 會教 Claude 怎麼做。
