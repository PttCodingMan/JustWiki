# 豐富內容

除了一般文字，JustWiki 頁面還能放提示框、圖表、數學公式和架構圖。這頁每個範例都是真的在渲染，可以對照下方的原始語法。

![提示框與 Mermaid 的渲染效果](/api/media/rich-content.png)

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

## 心智圖區塊

用 `mindmap` 標記的程式碼區塊會在文章中畫成心智圖，用 Markdown 標題或項目清單排出層級。只有一個 `#` 標題時它就是中心節點，否則中心節點顯示「Mindmap」。節點裡可以放媒體庫的圖片（`![說明](/api/media/...)`），點圖片會放大。語言標記後面可以接版面，每一種的實際樣子請看 [[zh-mindmap|心智圖範例]]：

- `lr`：由左到右（預設）
- `rl`：由右到左
- `both`：中心在中間，第一層分支依原文順序分到兩側，前段放右側、後段放左側
- `tree`：樹狀圖，中心在左上，每一層往下、往右縮排，像檔案總管；圖不會變很寬，適合手機和窄欄
- `org`：組織圖，中心在最上面，每一層排成一列往下展開，父節點對齊在子節點的正上方
- `brace`：括號圖，排法同 `lr`，但每個父節點用一個大括號框住它所有的子節點
- `timeline`：時間軸，中心在主軸最左邊，第一層節點是事件，依原文順序沿主軸上下交錯排列；不解析日期，間距也不照時間比例
- `fishbone`：魚骨圖，中心是右邊的魚頭，第一層是沿主骨上下交錯的大骨，第二層是接在大骨上的小骨
- `radial`：放射狀

````
```mindmap radial
# 發布流程
## 開發
### 寫測試
### 實作
## 審查
## 上線
```
````

```mindmap radial
# 發布流程
## 開發
### 寫測試
### 實作
## 審查
## 上線
```

在編輯器打 `/mindmap` 會開啟心智圖編輯視窗，左邊寫內容、右邊即時預覽，Tab／Shift+Tab 可以調整清單縮排。心智圖在編輯器裡也會直接畫出來，點一下就能再次開啟編輯視窗。更大的例子請看 [[zh-mindmap|心智圖範例]]。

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

需要自由繪圖（系統架構、網路拓撲、UI 流程）時，在編輯器輸入 `/drawio` 會開啟內建的 Draw.io 編輯器。存檔後頁面裡會出現 `::drawio[id]` 語法，檢視時渲染成圖。之後點擊圖表就能再次開啟編輯器修改，不用另外管理圖檔。

所有圖表都列在 **管理 → 媒體庫 → 圖表**，可以看出每張圖被哪些頁面使用。

## 程式碼區塊

在三個反引號後面加上語言名稱就有語法高亮：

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
