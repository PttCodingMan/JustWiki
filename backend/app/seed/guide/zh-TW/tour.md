# JustWiki 導覽

![JustWiki](/api/media/logo.png)

JustWiki 是一套**輕量、自架**的團隊 Wiki。所有資料就是*一個 SQLite 檔*加一個媒體資料夾，一台 1 vCPU / 512 MB 的小主機或樹莓派就跑得動。

部署清單：~~PostgreSQL~~ ~~Redis~~ ~~MinIO~~，一個 Docker 容器就夠了。

這一頁把 JustWiki 支援的每一種寫法都用了一次，每一段底下都有連到詳細說明的子頁面。想看這頁的原始 Markdown，可以在 **⋯ 更多操作** 選 **複製 Markdown**。

## 為什麼選 JustWiki

| 比較對象 | JustWiki 的不同 |
|----------|-----------------|
| Outline | 不用 PostgreSQL、Redis、MinIO，也不用 4 CPU / 8 GB 的機器 |
| Wiki.js | 不用 PostgreSQL，一個容器、約六分之一的記憶體；中日文關鍵字夾在沒有空白的句子裡、韓文單字後面接著助詞，都搜得到，Wiki.js v3 預設的搜尋會漏掉 |
| BookStack | 頁面可以無限巢狀，不是 Book → Chapter → Page 三層到底 |
| Notion、Obsidian | 自架，資料在自己的機器上，並有完整的多人協作 |

## 文字、清單與引用

在編輯器輸入 `/` 就能插入標題、清單、表格和圖表，打字時看到的就是最後的排版，底層存的仍是純 Markdown。

寫出第一頁只要三步：

1. 按 `Ctrl+N` 新增頁面，可以套用會議記錄、ADR 等範本
2. 輸入內容，或打 `/` 叫出插入選單
3. 按 **儲存**，頁面就出現在左側的頁面樹

上線前的檢查清單：

- [x] 換掉 `SECRET_KEY` 與管理員密碼
- [x] 在前面放一個 HTTPS reverse proxy
- [ ] 把對外網址加進 `ALLOWED_ORIGINS`

> 文件寫進 wiki、彼此連得起來、搜尋得到，才會有人讀。

寫法與編輯器的其他功能：[[editor|編輯器]]

## 連結與嵌入

用兩個方括號連到別的頁面，例如 [[quick-start|快速上手]]；被連到的頁面底部會自動列出「被引用於」。一般網址也可以，例如 [GitHub 上的 JustWiki](https://github.com/PttCodingMan/JustWiki)。

在連結前面加一個驚嘆號，就把整頁內容嵌進來。下面這張表是從 [[shortcuts|鍵盤快捷鍵]] 嵌入的，原頁更新時這裡也會跟著變：

![[shortcuts|鍵盤快捷鍵]]

連結、反向連結與 @提及：[[links|連結與嵌入]]

## 提示框

:::info
所有內容都是 Markdown，隨時可以匯出成 Markdown、HTML 或 PDF 帶走。
:::

:::tip
連結指向頁面的短代碼，改標題或搬移位置都不會讓連結失效。
:::

:::warning
草稿只有你自己看得到，按下儲存之前，別人看到的仍是舊版本。
:::

:::danger
永久刪除後無法復原。刪除的頁面會先進回收桶，確定不要了再清掉。
:::

:::sticky
第一次來？  
先把這頁讀完，  
其他慢慢來 :)
:::

想在段落旁邊留一句話給讀者，可以貼一張便利貼。它會斜斜地貼在文字旁，像有人隨手寫下的提醒。

## 程式碼

在三個反引號後面加上語言名稱，就有語法高亮：

```bash
docker run -d --name justwiki -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY="<隨機字串>" -e ADMIN_PASS="<強密碼>" \
  ghcr.io/pttcodingman/justwiki:latest
```

## 數學式

頁首的閱讀時間是這樣估的：$w$ 是英文字數，$c$ 是中日韓文字數，結果以分鐘計，最少一分鐘。

$$
t = \max\left(1,\ \operatorname{round}\left(\frac{w}{230} + \frac{c}{450}\right)\right)
$$

## 圖表

儲存一頁時，背後會發生這些事：

```mermaid
graph LR
    A[儲存頁面] --> B[寫入版本歷史]
    A --> C[更新搜尋索引]
    A --> D[解析頁面連結]
    D --> E[反向連結與關係圖]
    A --> F[通知訂閱的人]
```

提示框、便利貼、程式碼、數學式、Mermaid 與 Draw.io：[[rich-content|豐富內容]]；圖表類型與版面配置：[[mermaid|Mermaid 圖表]]

## 心智圖

把 Markdown 大綱寫在 `mindmap` 區塊裡，就會畫成心智圖：

```mindmap both
# 一份好文件
## 寫清楚
### 一頁一個主題
### 標題說出重點
## 連起來
### 連到相關頁面
### 共用段落用嵌入
## 找得到
### 加上標籤
### 放進對的分支
## 不過時
### 設定定期複查
### 過時就移到回收桶
```

## 時間軸

大綱換個版面名稱，就變成時間軸：

```mindmap timeline
# 導入第一週
## 第 1 天：部署
### docker compose up -d
## 第 2 天：搬家
### 匯入 Obsidian、HackMD 筆記
## 第 3 天：開帳號
### 接上 Google 登入
### 設定群組權限
## 第 4 天：整理
### 建立頁面樹與範本
## 第 5 天：接上 AI
### 用 MCP 讓 Claude 讀寫 wiki
```

## 魚骨圖

整理問題的成因：

```mindmap fishbone
# 找不到那一頁
## 標題
### 標題太籠統
### 只寫縮寫
## 結構
### 放錯分支
### 沒人連過去
## 權限
### 沒有閱讀權限
## 時效
### 內容早已過時
```

## 組織圖

頁面樹可以無限巢狀，常見的分法是頂層分大類、底下分主題：

```mindmap org
# 團隊 Wiki
## 產品
### 規格
### 決策紀錄
## 工程
### 架構
### 維運手冊
## 營運
### 客服問答
```

九種版面與完整寫法：[[mindmap|心智圖]]；頁面樹、標籤與範本：[[organize|整理頁面]]
