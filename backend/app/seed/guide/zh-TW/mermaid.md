# Mermaid 圖表

用 `mermaid` 標記的程式碼區塊會由 [Mermaid](https://mermaid.js.org/) 畫成圖表：流程圖、循序圖、資料模型、時程表等等，全部用文字描述。在編輯器輸入 `/mermaid` 就能插入一個。這頁的每個範例都是即時渲染的，可以和上方的原始碼對照。

圖表會套用 wiki 的配色與字型，切換主題或深淺色時也會重畫，不需要另外設定 Mermaid 的主題。

:::tip
想把 Markdown 大綱畫成心智圖、組織圖、時間軸或魚骨圖，用 `mindmap` 區塊比較簡單，請看 [[mindmap|心智圖]]。
:::

## 寫一張圖

第一行寫圖表類型，之後的每一行描述圖的內容：

````
```mermaid
flowchart LR
    A[撰寫] --> B[審閱] --> C[發布]
```
````

```mermaid
flowchart LR
    A[撰寫] --> B[審閱] --> C[發布]
```

原始碼有錯時，區塊會顯示 `Mermaid error:` 和原因，不會畫出圖。

## 流程圖（flowchart）

`flowchart` 後面接方向：`TD`（由上到下）、`LR`（由左到右）、`BT` 或 `RL`。`graph` 是同一種圖的舊名稱。

- 節點形狀：`[方框]`、`(圓角)`、`{判斷}`、`([膠囊])`、`[(資料庫)]`、`((圓形))`
- 連線：`-->` 箭頭、`---` 直線、`-.->` 虛線、`==>` 粗線、`-->|文字|` 加上標籤
- `subgraph 標題` … `end` 會把一組節點框起來

````
```mermaid
flowchart TD
    A([請求]) --> B{已登入？}
    B -->|是| C[載入頁面]
    B -->|否| D[登入頁]
    D -.-> B
    subgraph 後端
        C --> E[(資料庫)]
    end
```
````

```mermaid
flowchart TD
    A([請求]) --> B{已登入？}
    B -->|是| C[載入頁面]
    B -->|否| D[登入頁]
    D -.-> B
    subgraph 後端
        C --> E[(資料庫)]
    end
```

## 循序圖（sequence）

參與者之間的訊息，由上往下依時間排列。`->>` 是呼叫、`-->>` 是回應、`-)` 是不等回應的訊息。`alt` / `else` / `end` 與 `loop` / `end` 框出條件與重複，`Note over` 加上註記。

````
```mermaid
sequenceDiagram
    actor 使用者
    participant Wiki
    participant DB as 資料庫
    使用者->>Wiki: 儲存頁面
    Wiki->>DB: 寫入新版本
    DB-->>Wiki: 完成
    alt 頁面有人訂閱
        Wiki-)使用者: 發送通知
    end
    Note over 使用者,Wiki: 編輯器顯示「已儲存」
```
````

```mermaid
sequenceDiagram
    actor 使用者
    participant Wiki
    participant DB as 資料庫
    使用者->>Wiki: 儲存頁面
    Wiki->>DB: 寫入新版本
    DB-->>Wiki: 完成
    alt 頁面有人訂閱
        Wiki-)使用者: 發送通知
    end
    Note over 使用者,Wiki: 編輯器顯示「已儲存」
```

## 類別圖（class）

類別的欄位、方法，以及彼此的關係：`<|--` 繼承、`*--` 組成、`o--` 擁有、`-->` 使用。關係兩側用引號包住的文字是數量。

````
```mermaid
classDiagram
    class Page {
        +str slug
        +str title
        +render() str
    }
    class Version {
        +int number
        +datetime created_at
    }
    class Template
    Page "1" *-- "many" Version : 歷史版本
    Page <|-- Template
```
````

```mermaid
classDiagram
    class Page {
        +str slug
        +str title
        +render() str
    }
    class Version {
        +int number
        +datetime created_at
    }
    class Template
    Page "1" *-- "many" Version : 歷史版本
    Page <|-- Template
```

## 狀態圖（state）

一個東西會經過哪些狀態，以及什麼事件讓它轉換。`[*]` 是起點或終點。

````
```mermaid
stateDiagram-v2
    [*] --> 草稿
    草稿 --> 已發布 : 發布
    已發布 --> 草稿 : 編輯
    已發布 --> 垃圾桶 : 刪除
    垃圾桶 --> 草稿 : 還原
    垃圾桶 --> [*] : 永久刪除
```
````

```mermaid
stateDiagram-v2
    [*] --> 草稿
    草稿 --> 已發布 : 發布
    已發布 --> 草稿 : 編輯
    已發布 --> 垃圾桶 : 刪除
    垃圾桶 --> 草稿 : 還原
    垃圾桶 --> [*] : 永久刪除
```

## 實體關係圖（ER）

資料表、欄位，以及資料表之間的關係。線兩端的符號表示數量：`||` 剛好一個、`o|` 零或一個、`}|` 一個以上、`}o` 零個以上。

````
```mermaid
erDiagram
    USER ||--o{ PAGE : 撰寫
    PAGE ||--|{ VERSION : 擁有
    PAGE }o--o{ TAG : 標記
    USER {
        int id PK
        string username
    }
    PAGE {
        int id PK
        string slug
        int author_id FK
    }
```
````

```mermaid
erDiagram
    USER ||--o{ PAGE : 撰寫
    PAGE ||--|{ VERSION : 擁有
    PAGE }o--o{ TAG : 標記
    USER {
        int id PK
        string username
    }
    PAGE {
        int id PK
        string slug
        int author_id FK
    }
```

## 甘特圖（gantt）

時程表。每一行任務寫成 `名稱 : 選項`：可選的狀態（`done`、`active`、`crit`）、可選的 id，接著是開始日期或 `after <id>`，最後是長度或結束日期。`milestone` 標出單一時間點。

````
```mermaid
gantt
    title 文件搬遷
    dateFormat YYYY-MM-DD
    section 準備
    盤點頁面  :done, a1, 2026-01-05, 5d
    規劃結構  :active, a2, after a1, 3d
    section 搬移
    匯入內容  :a3, after a2, 7d
    修正連結  :crit, a4, after a3, 4d
    section 上線
    公告      :milestone, after a4, 0d
```
````

```mermaid
gantt
    title 文件搬遷
    dateFormat YYYY-MM-DD
    section 準備
    盤點頁面  :done, a1, 2026-01-05, 5d
    規劃結構  :active, a2, after a1, 3d
    section 搬移
    匯入內容  :a3, after a2, 7d
    修正連結  :crit, a4, after a3, 4d
    section 上線
    公告      :milestone, after a4, 0d
```

## 圓餅圖（pie）

每一行是加引號的標籤和數值，扇形大小依佔總數的比例決定。在 `pie` 後面加上 `showData` 會一併顯示數值。

````
```mermaid
pie title 各空間的頁面數
    "工程" : 42
    "產品" : 23
    "客服" : 18
    "人資" : 7
```
````

```mermaid
pie title 各空間的頁面數
    "工程" : 42
    "產品" : 23
    "客服" : 18
    "人資" : 7
```

## 心智圖（mindmap）

Mermaid 自己的心智圖：用縮排決定層級，節點形狀的寫法和流程圖相同。

````
```mermaid
mindmap
  root((Wiki))
    撰寫
      編輯器
      豐富內容
    整理
      標籤
      範本
    團隊
      權限
```
````

```mermaid
mindmap
  root((Wiki))
    撰寫
      編輯器
      豐富內容
    整理
      標籤
      範本
    團隊
      權限
```

## 時間軸（timeline）

時期由左到右排列。每一行寫成 `時期 : 事件`，同一行再加 `: 事件` 會疊在同一個時期下面。

````
```mermaid
timeline
    title 產品路線圖
    Q1 : 使用者訪談
    Q2 : 原型 : 易用性測試
    Q3 : Beta
    Q4 : 上線
```
````

```mermaid
timeline
    title 產品路線圖
    Q1 : 使用者訪談
    Q2 : 原型 : 易用性測試
    Q3 : Beta
    Q4 : 上線
```

## 其他圖表類型

Mermaid 還能畫使用者旅程（`journey`）、git 歷史（`gitGraph`）、需求圖（`requirementDiagram`）、象限圖（`quadrantChart`）、XY 圖（`xychart`）、桑基圖（`sankey`）、方塊圖（`block`）、架構圖（`architecture-beta`）、看板（`kanban`）、封包圖（`packet`）、樹狀矩形圖（`treemap`）等等。各自的寫法請看 [Mermaid 文件](https://mermaid.js.org/intro/)。

## 版面配置（layout）

流程圖、狀態圖、類別圖、實體關係圖、需求圖和 Mermaid 心智圖可以換一種演算法來擺放節點。在圖的最上方加一個 `config` 區塊設定：

````
```mermaid
---
config:
  layout: elk
---
flowchart LR
    A --> B
```
````

| 版面 | 節點怎麼擺 | 適合 |
|---|---|---|
| `dagre` | 沿著流程方向分層排列。狀態圖、類別圖、實體關係圖和需求圖的預設 | 大部分的圖 |
| `elk` | 也是分層排列，但會更努力減少交叉，連線走直角。流程圖的預設 | 流程圖，尤其是節點多或連線糾結的 |
| `elk.mrtree` | 從根節點往外長成一棵樹 | 每個節點只有一個上層的階層 |
| `elk.stress` | 讓兩個節點的距離接近它們之間路徑的長度，沒有主要方向 | 用無方向連線（`---`）的網路 |
| `elk.force` | 像彈簧：連線把節點拉近，所有節點互相推開 | 小型網路、找出群聚 |
| `elk.sporeOverlap` | 只把重疊的節點推開，結果通常很擠 | 很少是正確選擇 |
| `cose-bilkent` | 像彈簧，分支繞著中心散開。Mermaid 心智圖的預設 | Mermaid 心智圖 |
| `swimlane` | 流程圖最上層的每個 `subgraph` 變成一條泳道 | 在不同團隊或系統之間來回的流程 |

不是每種組合都能用：

- `elk` 和 `elk.*` 可以用在流程圖、狀態圖、類別圖、實體關係圖和需求圖，用在 Mermaid 心智圖會顯示錯誤。
- `cose-bilkent` 只能用在 Mermaid 心智圖，其他圖用它會顯示錯誤。
- 其他圖表類型，例如循序圖、甘特圖、圓餅圖、時間軸，排列方式固定，會忽略 `layout`。

### dagre 與 elk

同一張流程圖，用預設版面（流程圖預設是 `elk`）：

```mermaid
flowchart LR
    Editor[編輯器] --> API
    Editor --> Search[搜尋]
    API --> DB[(資料庫)]
    API --> Search
    API --> Queue[佇列]
    Queue --> Mailer[寄信]
    Queue --> Search
    Search --> DB
    Mailer --> DB
```

改用 `layout: dagre`：

```mermaid
---
config:
  layout: dagre
---
flowchart LR
    Editor[編輯器] --> API
    Editor --> Search[搜尋]
    API --> DB[(資料庫)]
    API --> Search
    API --> Queue[佇列]
    Queue --> Mailer[寄信]
    Queue --> Search
    Search --> DB
    Mailer --> DB
```

### swimlane

````
```mermaid
---
config:
  layout: swimlane
---
flowchart LR
    subgraph 作者
        A[撰寫草稿] --> B[送出審閱]
        F[修改]
    end
    subgraph 審閱者
        C{核准？}
    end
    subgraph Wiki
        D[發布] --> E[通知訂閱者]
    end
    B --> C
    C -->|是| D
    C -->|否| F
    F --> B
```
````

```mermaid
---
config:
  layout: swimlane
---
flowchart LR
    subgraph 作者
        A[撰寫草稿] --> B[送出審閱]
        F[修改]
    end
    subgraph 審閱者
        C{核准？}
    end
    subgraph Wiki
        D[發布] --> E[通知訂閱者]
    end
    B --> C
    C -->|是| D
    C -->|否| F
    F --> B
```

### elk.mrtree

````
```mermaid
---
config:
  layout: elk.mrtree
---
flowchart TD
    Home[首頁] --> Guides[指南]
    Home --> Reference[參考]
    Guides --> Install[安裝]
    Guides --> Editor[編輯器]
    Reference --> API
    Reference --> CLI
```
````

```mermaid
---
config:
  layout: elk.mrtree
---
flowchart TD
    Home[首頁] --> Guides[指南]
    Home --> Reference[參考]
    Guides --> Install[安裝]
    Guides --> Editor[編輯器]
    Reference --> API
    Reference --> CLI
```

### elk.stress

沒有起點和終點的無方向連線（`---`）：

````
```mermaid
---
config:
  layout: elk.stress
---
flowchart LR
    Alice --- Bob
    Alice --- Carol
    Bob --- Carol
    Carol --- Dave
    Dave --- Erin
    Dave --- Frank
    Erin --- Frank
    Frank --- Grace
```
````

```mermaid
---
config:
  layout: elk.stress
---
flowchart LR
    Alice --- Bob
    Alice --- Carol
    Bob --- Carol
    Carol --- Dave
    Dave --- Erin
    Dave --- Frank
    Erin --- Frank
    Frank --- Grace
```

### 用 dagre 畫 Mermaid 心智圖

上面那張心智圖改成由上往下的樹狀，而不是繞著中心散開：

````
```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    撰寫
      編輯器
      豐富內容
    整理
      標籤
      範本
    團隊
      權限
```
````

```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    撰寫
      編輯器
      豐富內容
    整理
      標籤
      範本
    團隊
      權限
```
