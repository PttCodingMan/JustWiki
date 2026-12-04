# Mermaid 図

`mermaid` タグを付けたコードブロックは、[Mermaid](https://mermaid.js.org/) によって図として描画されます。フローチャート、シーケンス図、データモデル、スケジュールなどを、すべてテキストで書けます。エディタで `/mermaid` と入力すると挿入できます。このページの例はすべてその場で描画されています。上に示したソースと見比べてください。

図は wiki の配色とフォントを使い、テーマやライト／ダークを切り替えると描き直されます。Mermaid のテーマを指定する必要はありません。

:::tip
Markdown のアウトラインをマインドマップ、組織図、タイムライン、フィッシュボーンとして描くなら、`mindmap` ブロックのほうが簡単です。[[mindmap|マインドマップ]]を参照してください。
:::

## 図の書き方

1 行目に図の種類を書き、続く行で図の中身を書きます：

````
```mermaid
flowchart LR
    A[執筆] --> B[レビュー] --> C[公開]
```
````

```mermaid
flowchart LR
    A[執筆] --> B[レビュー] --> C[公開]
```

ソースに誤りがあると、図の代わりに `Mermaid error:` と理由が表示されます。

## フローチャート（flowchart）

`flowchart` の後に向きを書きます：`TD`（上から下）、`LR`（左から右）、`BT`、`RL`。`graph` は同じ図の古い名前です。

- ノードの形：`[四角]`、`(角丸)`、`{分岐}`、`([カプセル])`、`[(データベース)]`、`((円))`
- 線：`-->` 矢印、`---` 直線、`-.->` 点線、`==>` 太線、`-->|テキスト|` ラベル付き
- `subgraph タイトル` … `end` でノードのまとまりを枠で囲みます

````
```mermaid
flowchart TD
    A([リクエスト]) --> B{ログイン済み？}
    B -->|はい| C[ページを読み込む]
    B -->|いいえ| D[ログインページ]
    D -.-> B
    subgraph バックエンド
        C --> E[(データベース)]
    end
```
````

```mermaid
flowchart TD
    A([リクエスト]) --> B{ログイン済み？}
    B -->|はい| C[ページを読み込む]
    B -->|いいえ| D[ログインページ]
    D -.-> B
    subgraph バックエンド
        C --> E[(データベース)]
    end
```

## シーケンス図（sequence）

参加者どうしのメッセージを、時間順に上から下へ並べます。`->>` は呼び出し、`-->>` は応答、`-)` は応答を待たないメッセージです。`alt` / `else` / `end` と `loop` / `end` で条件と繰り返しを囲み、`Note over` で注記を付けます。

````
```mermaid
sequenceDiagram
    actor ユーザー
    participant Wiki
    participant DB as データベース
    ユーザー->>Wiki: ページを保存
    Wiki->>DB: 新しい版を書き込む
    DB-->>Wiki: OK
    alt ウォッチしている人がいる
        Wiki-)ユーザー: 通知を送る
    end
    Note over ユーザー,Wiki: エディタに「保存しました」と表示
```
````

```mermaid
sequenceDiagram
    actor ユーザー
    participant Wiki
    participant DB as データベース
    ユーザー->>Wiki: ページを保存
    Wiki->>DB: 新しい版を書き込む
    DB-->>Wiki: OK
    alt ウォッチしている人がいる
        Wiki-)ユーザー: 通知を送る
    end
    Note over ユーザー,Wiki: エディタに「保存しました」と表示
```

## クラス図（class）

クラスのフィールドとメソッド、そしてクラス間の関係：`<|--` 継承、`*--` 構成、`o--` 集約、`-->` 関連。関係の両側に引用符で書いたテキストは多重度です。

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
    Page "1" *-- "many" Version : 履歴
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
    Page "1" *-- "many" Version : 履歴
    Page <|-- Template
```

## 状態遷移図（state）

あるものが通る状態と、状態を変えるきっかけ。`[*]` は開始または終了です。

````
```mermaid
stateDiagram-v2
    [*] --> 下書き
    下書き --> 公開中 : 公開
    公開中 --> 下書き : 編集
    公開中 --> ゴミ箱 : 削除
    ゴミ箱 --> 下書き : 復元
    ゴミ箱 --> [*] : 完全に削除
```
````

```mermaid
stateDiagram-v2
    [*] --> 下書き
    下書き --> 公開中 : 公開
    公開中 --> 下書き : 編集
    公開中 --> ゴミ箱 : 削除
    ゴミ箱 --> 下書き : 復元
    ゴミ箱 --> [*] : 完全に削除
```

## ER 図（er）

テーブル、カラム、テーブル間の関係。線の両端の記号が数を表します：`||` ちょうど 1、`o|` 0 または 1、`}|` 1 以上、`}o` 0 以上。

````
```mermaid
erDiagram
    USER ||--o{ PAGE : 書く
    PAGE ||--|{ VERSION : 持つ
    PAGE }o--o{ TAG : タグ付け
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
    USER ||--o{ PAGE : 書く
    PAGE ||--|{ VERSION : 持つ
    PAGE }o--o{ TAG : タグ付け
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

## ガントチャート（gantt）

スケジュール表。タスクの各行は `名前 : オプション` と書きます。省略できる状態（`done`、`active`、`crit`）、省略できる id、開始日または `after <id>`、最後に期間または終了日の順です。`milestone` は 1 時点を示します。

````
```mermaid
gantt
    title ドキュメント移行
    dateFormat YYYY-MM-DD
    section 準備
    ページの棚卸し :done, a1, 2026-01-05, 5d
    構成を決める   :active, a2, after a1, 3d
    section 移行
    内容を取り込む :a3, after a2, 7d
    リンクを直す   :crit, a4, after a3, 4d
    section 公開
    告知           :milestone, after a4, 0d
```
````

```mermaid
gantt
    title ドキュメント移行
    dateFormat YYYY-MM-DD
    section 準備
    ページの棚卸し :done, a1, 2026-01-05, 5d
    構成を決める   :active, a2, after a1, 3d
    section 移行
    内容を取り込む :a3, after a2, 7d
    リンクを直す   :crit, a4, after a3, 4d
    section 公開
    告知           :milestone, after a4, 0d
```

## 円グラフ（pie）

各行は引用符で囲んだラベルと値です。扇の大きさは合計に対する割合で決まります。`pie` の後に `showData` を付けると値も表示されます。

````
```mermaid
pie title スペースごとのページ数
    "開発" : 42
    "プロダクト" : 23
    "サポート" : 18
    "人事" : 7
```
````

```mermaid
pie title スペースごとのページ数
    "開発" : 42
    "プロダクト" : 23
    "サポート" : 18
    "人事" : 7
```

## マインドマップ（mindmap）

Mermaid 独自のマインドマップです。インデントで階層を決め、ノードの形はフローチャートと同じ書き方です。

````
```mermaid
mindmap
  root((Wiki))
    執筆
      エディタ
      リッチコンテンツ
    整理
      タグ
      テンプレート
    チーム
      権限
```
````

```mermaid
mindmap
  root((Wiki))
    執筆
      エディタ
      リッチコンテンツ
    整理
      タグ
      テンプレート
    チーム
      権限
```

## タイムライン（timeline）

期間を左から右に並べます。各行は `期間 : 出来事` と書き、同じ行に `: 出来事` を足すと同じ期間の下に重なります。

````
```mermaid
timeline
    title プロダクトロードマップ
    Q1 : ユーザーインタビュー
    Q2 : プロトタイプ : ユーザビリティテスト
    Q3 : ベータ
    Q4 : リリース
```
````

```mermaid
timeline
    title プロダクトロードマップ
    Q1 : ユーザーインタビュー
    Q2 : プロトタイプ : ユーザビリティテスト
    Q3 : ベータ
    Q4 : リリース
```

## その他の図

Mermaid はほかにも、カスタマージャーニー（`journey`）、git の履歴（`gitGraph`）、要求図（`requirementDiagram`）、4 象限チャート（`quadrantChart`）、XY チャート（`xychart`）、サンキー図（`sankey`）、ブロック図（`block`）、アーキテクチャ図（`architecture-beta`）、カンバン（`kanban`）、パケット図（`packet`）、ツリーマップ（`treemap`）などを描けます。書き方は [Mermaid のドキュメント](https://mermaid.js.org/intro/)を参照してください。

## レイアウト（layout）

フローチャート、状態遷移図、クラス図、ER 図、要求図、Mermaid のマインドマップは、ノードを配置するアルゴリズムを変えられます。図のいちばん上に `config` ブロックを書いて指定します：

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

| レイアウト | ノードの置き方 | 向いている図 |
|---|---|---|
| `dagre` | 流れの向きに沿って層ごとに並べる。状態遷移図、クラス図、ER 図、要求図の既定 | ほとんどの図 |
| `elk` | これも層ごとに並べるが、交差を減らすことにより力を入れ、線を直角に曲げる。フローチャートの既定 | フローチャート、特にノードが多い、線が絡んだもの |
| `elk.mrtree` | ルートから伸びる木として並べる | 親が 1 つずつの階層 |
| `elk.stress` | 2 つのノードの距離を、その間の経路の長さに近づける。主な向きはない | 向きのない線（`---`）でつないだネットワーク |
| `elk.force` | ばねのように、線がノードを引き寄せ、ノードどうしは反発する | 小さなネットワーク、まとまりを見つける |
| `elk.sporeOverlap` | 重なったノードを離すだけで、たいてい窮屈になる | 選ぶことはまれ |
| `cose-bilkent` | ばねのように、枝を中心のまわりに広げる。Mermaid のマインドマップの既定 | Mermaid のマインドマップ |
| `swimlane` | フローチャートの最上位の `subgraph` をそれぞれレーンにする | チームやシステムをまたぐ流れ |

使えない組み合わせもあります：

- `elk` と `elk.*` はフローチャート、状態遷移図、クラス図、ER 図、要求図で使えますが、Mermaid のマインドマップではエラーになります。
- `cose-bilkent` は Mermaid のマインドマップ専用で、ほかの図ではエラーになります。
- シーケンス図、ガントチャート、円グラフ、タイムラインなどほかの種類は配置が決まっていて、`layout` を無視します。

### dagre と elk

同じフローチャートを既定のレイアウト（フローチャートは `elk`）で：

```mermaid
flowchart LR
    Editor[エディタ] --> API
    Editor --> Search[検索]
    API --> DB[(データベース)]
    API --> Search
    API --> Queue[キュー]
    Queue --> Mailer[メール送信]
    Queue --> Search
    Search --> DB
    Mailer --> DB
```

`layout: dagre` にすると：

```mermaid
---
config:
  layout: dagre
---
flowchart LR
    Editor[エディタ] --> API
    Editor --> Search[検索]
    API --> DB[(データベース)]
    API --> Search
    API --> Queue[キュー]
    Queue --> Mailer[メール送信]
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
    subgraph 執筆者
        A[下書きを書く] --> B[レビューを依頼]
        F[修正する]
    end
    subgraph レビュアー
        C{承認？}
    end
    subgraph Wiki
        D[公開] --> E[ウォッチャーに通知]
    end
    B --> C
    C -->|はい| D
    C -->|いいえ| F
    F --> B
```
````

```mermaid
---
config:
  layout: swimlane
---
flowchart LR
    subgraph 執筆者
        A[下書きを書く] --> B[レビューを依頼]
        F[修正する]
    end
    subgraph レビュアー
        C{承認？}
    end
    subgraph Wiki
        D[公開] --> E[ウォッチャーに通知]
    end
    B --> C
    C -->|はい| D
    C -->|いいえ| F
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
    Home[ホーム] --> Guides[ガイド]
    Home --> Reference[リファレンス]
    Guides --> Install[インストール]
    Guides --> Editor[エディタ]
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
    Home[ホーム] --> Guides[ガイド]
    Home --> Reference[リファレンス]
    Guides --> Install[インストール]
    Guides --> Editor[エディタ]
    Reference --> API
    Reference --> CLI
```

### elk.stress

始まりも終わりもない、向きのない線（`---`）：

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

### Mermaid のマインドマップを dagre で描く

上のマインドマップを、中心から広げる代わりに上から下への木として描きます：

````
```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    執筆
      エディタ
      リッチコンテンツ
    整理
      タグ
      テンプレート
    チーム
      権限
```
````

```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    執筆
      エディタ
      リッチコンテンツ
    整理
      タグ
      テンプレート
    チーム
      権限
```
