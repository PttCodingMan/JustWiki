# 開発者ガイド

## 技術スタック

| レイヤー | 技術 |
|----------|------|
| バックエンド | Python 3.11+、FastAPI、aiosqlite、Pydantic |
| フロントエンド | React 19、Vite、Tailwind CSS 4、Zustand |
| エディター | Milkdown（ProseMirror） |
| データベース | 単一の SQLite ファイル（WAL モード、FTS5 全文インデックス） |
| デプロイ | Docker イメージ 1 つ。FastAPI が API とフロントエンドの両方を配信します |

## ローカル開発

必要なもの：Python 3.11+、Node.js 20+、[uv](https://docs.astral.sh/uv/)。

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
make setup   # バックエンドとフロントエンドの依存関係をインストールし、.env を作成
make dev     # バックエンドは http://localhost:8000、フロントエンドは http://localhost:5173
```

開発中は http://localhost:5173 を開きます。Vite が `/api` をバックエンドへプロキシします。

## Makefile のターゲット

| ターゲット | 内容 |
|------------|------|
| `make setup` | 初回セットアップ（依存関係のインストール、.env の作成） |
| `make dev` | バックエンドとフロントエンドを同時に起動 |
| `make dev-backend` | バックエンドのみ（uvicorn --reload、ポート 8000） |
| `make dev-frontend` | フロントエンドのみ（Vite、ポート 5173） |
| `make build` | フロントエンドの本番ビルド |
| `make test` | バックエンドとフロントエンドのすべてのテスト |
| `make test-backend` / `make test-frontend` | バックエンド（pytest）またはフロントエンド（vitest）のテストのみ |
| `make lint` | フロントエンドの lint |
| `make backup` | SQLite データベースのタイムスタンプ付きコピー |
| `make clean` | データベース、メディア、フロントエンドの dist を削除 |
| `make docker-up` / `make docker-down` | Docker Compose の起動 / 停止 |

## プロジェクト構成

```
JustWiki/
├── backend/            # FastAPI
│   ├── app/
│   │   ├── main.py     # アプリの作成、ミドルウェア、ルーターのマウント
│   │   ├── routers/    # ドメインごとに 1 ファイル：pages、search、media、acl…
│   │   ├── services/   # 検索インデックス、Wikiリンク、ACL、通知、OIDC、LDAP…
│   │   └── seed/       # 初回起動時のガイド（guide/）と既定のテンプレート（Markdown）
│   ├── scripts/        # build_static_demo.py などのツール
│   └── tests/
├── frontend/           # React SPA（Vite）
│   └── src/
│       ├── components/ # Editor（Milkdown）、Viewer（markdown-it）、Layout…
│       ├── pages/
│       ├── store/      # Zustand
│       └── lib/markdown.js  # ビューアーの Markdown パイプライン
├── docs/
│   └── images/         # README で使うスクリーンショット
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## REST API

UI の操作はすべて同じ REST API を通っています。対話型の API ドキュメントは、各自のインスタンスの `https://your-host/docs` で提供されます。

### API トークン

**プロフィール → API トークン** で、`jwk_` で始まる個人用トークンを作成できます。有効期限は日数で指定するか、なしにできます。トークンの全体が表示されるのは一度だけで、自分と同じ権限を持ちます。不要になったら失効させてください。viewer アカウントはトークンを作成できません。

作成時に **読み書き** か **読み取り専用** を選びます。読み取り専用のトークンは `GET` などの読み取りしかできず、変更を加えようとすると **403** が返ります。AI ツールに調べものだけをさせるなら、読み取り専用のトークンを渡してください。

トークンは `Authorization` ヘッダーで送ります：

```bash
curl -H "Authorization: Bearer jwk_xxxxxxxx" https://wiki.example.com/api/pages/tree
```

### よく使うエンドポイント

| メソッド | パス | 用途 |
|----------|------|------|
| `GET` | `/api/pages/tree` | ページツリー |
| `GET` | `/api/pages/{slug}` | ページを読む（`content_md` と `version` を含む） |
| `POST` | `/api/pages` | ページを作成：`title`、`content_md`、`parent_id`、`template_id`… |
| `PUT` | `/api/pages/{slug}` | ページを更新 |
| `PATCH` | `/api/pages/{slug}/move` | ページを移動 |
| `DELETE` | `/api/pages/{slug}` | ページを削除（ゴミ箱へ） |
| `GET` | `/api/search?q=term&tag=tag` | 全文検索 |

### 更新には base_version が必要

`title` や `content_md` を変更するときは、読み込んだときのバージョンを `base_version` として送ります：

```bash
curl -X PUT https://wiki.example.com/api/pages/aB3xK9pQ \
  -H "Authorization: Bearer jwk_xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"content_md": "# 新しい内容", "base_version": 7}'
```

その間に誰かがページを変更していた場合は **409** が返ります：

```json
{ "error": "base_version_stale", "your_version": 7, "current_version": 8 }
```

最新の内容を読み直してマージし、もう一度送ってください。`base_version` を省略すると `base_version_required` が返ります。

## MCP

JustWiki は `/mcp` で [MCP](https://modelcontextprotocol.io/)（Streamable HTTP）を提供しているので、Claude Code や Cursor などの AI ツールから Wiki を直接検索して読めます。認証には上記の API トークンを使います。ツールはトークンの所有者として動作し、そのユーザーが閲覧できるページしか見えません。

Claude Code の場合：

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

ほかのクライアントでは、MCP サーバーの URL に `https://wiki.example.com/mcp` を指定し、同じ `Authorization` ヘッダーを追加します。現時点では、カスタムヘッダーを送れるクライアントのみに対応しており、OAuth でのログインには対応していません。

ツール：

| ツール | 内容 |
|--------|------|
| `search_pages` | 全文検索。一致した抜粋とともにページを返します |
| `read_page` | ページの Markdown の内容とバージョン番号 |
| `list_child_pages` | ページの子ページ。slug を指定しなければ最上位のページ |
| `get_backlinks` | あるページにリンクしているページ |
| `create_page` | ページを作成（親ページの指定も可） |
| `update_page` | ページのタイトル、または内容全体を置き換える |
| `edit_page` | ページ内の一意なテキストを 1 か所置き換える |

書き込み用の 3 つのツールには、読み書きのトークンが必要です。`update_page` と `edit_page` は読み込んだときの `base_version` を受け取り、その後ページが変更されていれば拒否されます。REST API と同じ楽観的ロックです。すべての変更はページの履歴に残り、通常どおり購読者に通知されます。

MCP 経由でページを読んでも、閲覧数にはカウントされません。

リポジトリの `skills/justwiki/` は、Claude Code にこれらのツールの上手な使い方（リンクの張り方、安全な編集、タグ・削除・巻き戻しでの REST へのフォールバック）を教えるエージェントスキルです。`~/.claude/skills/` にコピーすると有効になります。

## このガイドとオンラインデモ

このガイドは JustWiki に同梱されています。新しい Wiki には、リポジトリの `backend/app/seed/guide/` にある Markdown から、UI の言語ごとに 1 つずつガイドのツリーが作られます。不要になったら、その言語のガイドのトップページを削除すれば、ツリー全体が一緒にゴミ箱へ移動します。

[オンラインデモ](https://codingman.cc/JustWiki/) でも同じガイドが表示されます。デモは本物のフロントエンドをデモモード（`VITE_DEMO=true`）でビルドしたものです。`backend/scripts/build_static_demo.py` が使い捨ての JustWiki を起動してガイドを書き込み、UI が呼び出す読み取り系 API のレスポンスをすべて JSON として保存します。フロントエンドはサーバーの代わりにそれらのファイルを読むので、GitHub Pages のような静的ホスティングで動作し、main へ push するたびに再デプロイされます。
