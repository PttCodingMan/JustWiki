# 豐富內容

除了一般文字，JustWiki 頁面還能放提示框、圖表、數學公式和架構圖。這頁每個範例都是真的在渲染，可以對照下方的原始語法。

## 提示框（Callout）

用 `:::種類` 開頭、`:::` 結尾，中間可以放任何 Markdown：

```
:::info
提示框內容，支援 **Markdown**。
:::
```

:::info
**資訊** — 補充說明、背景知識。
:::

:::tip
**小提示** — 分享捷徑或好用的做法。
:::

:::warning
**警告** — 提醒容易踩到的地方。
:::

:::danger
**危險** — 標記會造成資料遺失或服務中斷的操作。
:::

## 便利貼

想在文字旁邊留一句話，就用 `:::sticky` 貼一張便利貼。它會斜斜地貼在段落旁邊，預設在右邊，寫 `:::sticky left` 就貼到左邊。同一頁有好幾張時，每一張的角度都會不太一樣。

```
:::sticky
改完記得  
跑一次測試！
:::
```

:::sticky
改完記得  
跑一次測試！
:::

便利貼適合放短短一兩句提醒，或像這樣寫給讀者的悄悄話。內容長一點的說明，還是用上面的提示框比較好讀。在手機上，便利貼會改成放在段落之間。

## Mermaid 圖表

用 `mermaid` 標記的程式碼區塊會渲染成圖表，支援 flowchart、sequence、class、state、gantt、pie 等類型。

````
```mermaid
graph LR
    A[撰寫文件] --> B[儲存頁面]
    B --> C[自動建立索引]
    C --> D[搜尋與探索]
```
````

```mermaid
graph LR
    A[撰寫文件] --> B[儲存頁面]
    B --> C[自動建立索引]
    C --> D[搜尋與探索]
```

```mermaid
sequenceDiagram
    participant 使用者
    participant Wiki
    participant 資料庫
    使用者->>Wiki: 編輯頁面
    Wiki->>資料庫: 儲存內容
    資料庫-->>Wiki: 確認
    Wiki-->>使用者: 儲存成功
```

所有圖表類型、版面配置與更多範例：[[mermaid|Mermaid 圖表]]

## 心智圖、時間軸、魚骨圖

用 `mindmap` 標記的程式碼區塊會把 Markdown 大綱畫成圖：心智圖、組織圖、時間軸、魚骨圖等九種結構，寫法與範例請看 [[mindmap|心智圖]]。

## 數學公式（KaTeX）

行內公式用單個錢號：`$E = mc^2$` → $E = mc^2$

區塊公式用兩個錢號：

```
$$
\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}
$$
```

$$
\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}
$$

$$
\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}
$$

## Draw.io 圖表

需要自由繪圖（系統架構、網路拓撲、UI 流程）時，在編輯器輸入 `/drawio` 會開啟內建的 Draw.io 編輯器。存檔後頁面裡會出現 `::drawio[id]` 語法，檢視時渲染成圖。之後點擊圖表就能再次開啟編輯器修改，不用另外管理圖檔。預覽圖是 Draw.io 編輯器存檔時產生的 SVG。透過 API 建立、只有 `xml_data` 的圖表沒有預覽圖，要等有人在頁面編輯器裡開啟並存檔才會出現，所以建立時最好一併送出 `svg_cache`。

所有圖表都列在 **管理 → 媒體庫 → 圖表**，可以看出每張圖被哪些頁面使用。

## 程式碼區塊

在三個反引號後面加上語言名稱就有語法高亮，區塊左上角也會淡淡地標出語言：

````
```python
def hello():
    print("Hello, JustWiki!")
```
````

```python
def hello():
    print("Hello, JustWiki!")
```

```javascript
const greet = () => console.log("Hello!");
```

```bash
docker compose up -d
```
