# AI 工具（MCP）

JustWiki 在 `/mcp` 提供 [MCP](https://modelcontextprotocol.io/) 伺服器（Streamable HTTP）。接上之後，Claude Code、Cursor 等 AI 工具就能搜尋、閱讀 wiki，也能建立和修改頁面，例如「查一下我們的部署流程」「把今天的會議紀錄整理成一頁」。

## 1. 建立 API 金鑰

在 **個人檔案 → API 金鑰** 建立個人金鑰（`jwk_` 開頭）。明文只在建立當下顯示一次，請立刻複製。

| 權限 | AI 工具能做的事 |
|------|-----------------|
| **唯讀** | 搜尋、閱讀頁面 |
| **讀寫** | 另外還能建立、修改頁面 |

只要讓 AI 查資料時，用唯讀金鑰就好。金鑰可設定到期天數，不用時請撤銷。viewer 帳號不能建立金鑰，所以無法使用 MCP。

## 2. 接上 AI 工具

以 Claude Code 為例：

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

網址換成你的 wiki，路徑固定是 `/mcp`，結尾不要加 `/`。用 `claude mcp list` 可以確認是否連上。

其他客戶端在 MCP 設定裡填入網址 `https://wiki.example.com/mcp`，並加上同樣的 `Authorization` 標頭。目前只支援能自訂標頭的客戶端，還不支援 OAuth 登入。

## 3. 安裝 JustWiki skill（Claude Code）

repo 附了一個 agent skill，教 Claude Code 正確使用 wiki：用 slug 寫頁面連結、編輯前先讀版本、遇到衝突重新讀取，以及 MCP 做不到的事（標籤、刪除、搬移、版本歷史、媒體）改用 REST API。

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
| `search_pages` | 全文搜尋，回傳頁面與命中片段 |
| `read_page` | 讀取頁面的 Markdown 內容與版本號 |
| `list_child_pages` | 列出某頁的子頁面；不給 slug 則列出最上層頁面 |
| `get_backlinks` | 列出連到某頁的頁面 |
| `create_page` | 建立頁面，可指定父頁面 |
| `update_page` | 取代頁面的標題或整份內容 |
| `edit_page` | 把頁面中唯一出現的一段文字換成新文字 |

後三個寫入工具需要讀寫金鑰。

## 權限與版本

- 工具以金鑰擁有者的身分執行，只看得到他有權閱讀的頁面。設了[[permissions|頁面權限]]而清單上沒有你的頁面，在任何工具裡都不會出現。
- `update_page` 與 `edit_page` 要帶讀取時的版本號 `base_version`，期間頁面被別人改過就會拒絕。AI 必須重新讀取再改一次，所以不會蓋掉別人的修改。
- 每次修改都會留下版本歷史，也會照常通知訂閱者，AI 改錯了可以像平常一樣還原。
- 透過 MCP 讀取頁面不會計入瀏覽次數。

## MCP 做不到的事

標籤、刪除、搬移、版本歷史與還原、上傳媒體都沒有 MCP 工具。請在網頁介面操作，或用同一把金鑰呼叫 REST API（見 [[developer|開發者指南]]）；上面的 skill 會教 Claude 怎麼做。
