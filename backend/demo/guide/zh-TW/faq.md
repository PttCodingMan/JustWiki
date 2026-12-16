# 常見問題

## 可以只用 Cloudflare 免費方案部署嗎？

完整的 wiki 不行。JustWiki 是一個要一直執行的程式，資料存在硬碟上的 SQLite 檔和媒體資料夾裡。Cloudflare 免費方案的 Workers 只在收到請求時跑一小段程式，沒有硬碟，每個請求也只有 10 ms 的 CPU 時間，放不下 JustWiki。

不過 Cloudflare 免費方案可以負責機器以外的部分，有兩種搭配方式。

### 自己的機器加 Cloudflare Tunnel：功能完整

照 [[install|安裝與部署]] 把 JustWiki 跑在自己的機器上，舊電腦、NAS、樹莓派或便宜的 VPS 都可以，映像檔有 amd64 和 arm64 兩種。再用免費的 [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/) 把網域接到 `http://localhost:3000`：不需要固定 IP，路由器也不用開 port，HTTPS 由 Cloudflare 處理。

`.env` 照安裝與部署的「用網域對外開放」設定。最後一行只有開了 Cloudflare Web Analytics 才需要（見 [[admin|管理員指南]]）：

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
CSP_EXTRA_SCRIPT_SRC=https://static.cloudflareinsights.com
```

經過 Cloudflare 免費方案的請求有兩個限制：

- **單一請求最大 [100 MB](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)。** 把 **上傳檔案大小上限** 調到 100 MB 時，接近這個大小的檔案會被擋下。超過 100 MB 的備份 `.zip` 也沒辦法從網頁 **還原**（見 [[backup|備份與還原]]），要改在跑 JustWiki 的那台機器上開 `http://localhost:3000` 還原。從別台電腦操作時，可以用 `ssh -L 3000:localhost:3000 <主機>` 把這個 port 轉過來。這個網址也要加進 `ALLOWED_ORIGINS`。
- **伺服器要在 [125 秒](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)內開始回應。** 匯入很大的 Notion 或 Markdown 壓縮檔時可能逾時，可以拆成幾批匯入。

### 發布成靜態網站放到 Cloudflare Pages：只能閱讀

只想讓別人讀公開頁面時，可以把它們 [[static-site|發布成靜態網站]]，推到 GitHub 儲存庫，再讓 Cloudflare Pages 連結那個分支，不需要設定 build 指令。讀者讀的是靜態檔案，JustWiki 只要在你寫作和發布時開著就好；網站上沒有登入、編輯和留言。

Cloudflare Pages 免費方案的[限制](https://developers.cloudflare.com/pages/platform/limits/)是每個網站最多 20,000 個檔案、單一檔案最大 25 MiB。每一頁大約佔 10 個檔案，加上頁面用到的圖片，大約可以放一千多頁。
