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
│   │   └── seed/       # 新しい Wiki に入る手紙（welcome/）と既定のテンプレート（Markdown）
│   ├── demo/           # オンラインデモ専用のドキュメント（guide/）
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

UI の操作はすべて同じ REST API を通っています。対話型の API ドキュメントは、各自のインスタンスの `https://your-host/docs` で提供されます（管理者が `EXPOSE_API_DOCS=false` に設定している場合は提供されません）。

### API トークン

**プロフィール → API トークン** で、`jwk_` で始まる個人用トークンを作成できます。有効期限は日数で指定するか、なしにできます。トークンの全体が表示されるのは一度だけで、自分と同じ権限を持ちます。不要になったら失効させてください。viewer アカウントはトークンを作成できません。パスワードを変更したとき、または管理者がパスワードをリセットしたりアカウントを停止したりしたときは、ログイン状態とともにすべてのトークンが失効します。

作成時に **読み書き** か **読み取り専用** を選びます。読み取り専用のトークンは `GET` などの読み取りしかできず、変更を加えようとすると **403** が返ります。AI ツールに調べものだけをさせるなら、読み取り専用のトークンを渡してください。

**範囲** でページを選ぶと、そのトークンは REST でも MCP でも、そのページと子ページだけを編集できます。最上位のページを作ったり、そのサブツリーの外へページを移したりすることはできません。ほかのページは、あなたの権限で読める範囲なら引き続き読めます。また、あなたが管理者でも、管理者としては動作しません。そのページをゴミ箱から完全に削除すると、トークンは失効します。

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
{ "detail": { "error": "conflict", "your_version": 7, "current_version": 8 } }
```

最新の内容を読み直してマージし、もう一度送ってください。`base_version` を省略すると `base_version_required` が返ります。

## MCP

AI ツールの接続、ツール一覧、スキルのインストールは [[mcp|AI ツール（MCP）]] を参照してください。

## コマンドライン同期（jw）

`jw` はページを手元のフォルダに Markdown ファイルとして置きます。好きなエディタやスクリプトで編集し、git で変更を確認してから wiki に戻せます。API トークンで REST API を呼ぶので、読み書きできる範囲はあなた自身と同じです。

[uv](https://docs.astral.sh/uv/) でインストールします。Python 3.11 以上が必要で、両側の変更をマージするときに git を使います。

```bash
uv tool install "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli"
```

接続先の wiki を 2 つの環境変数で指定してから clone します。

```bash
export JW_URL=https://wiki.example.com
export JW_TOKEN=jwk_xxxxxxxx      # 読み書きできるトークン
jw clone --subtree aB3xK9pQ docs  # このページと配下のページだけ
cd docs
```

`--subtree` を付けなければ、読めるページをすべて取得します。各ページは `<slug>.md` になり、タイトルと親ページは front matter に入ります。`.jw/state.json` には前回の同期時点での各ページのバージョンが記録されます。

| コマンド | 内容 |
|----------|------|
| `jw status` | 手元で変更したページ、サーバーで変更されたページ、新しいページを一覧表示 |
| `jw diff [ファイル]` | 前回の同期以降の手元の変更を表示 |
| `jw pull` | サーバーでの変更を取り込み、手元の変更とマージ |
| `jw push` | 手元の変更を送信。その間にサーバーでも変更されたページは衝突として報告し、上書きしません |
| `jw push --allow-delete` | ファイルを削除したページもゴミ箱へ移動 |
| `jw open <ファイル>` | そのページをブラウザで開く |

- ページを作るには、front matter に `title:` と `parent:` を書いた `.md` ファイルを追加します。`jw push` がページを作り、ファイル名をその slug に変えます。
- ページを移動するには `parent` を変えます。並び順と公開設定は Web 画面で変更します。`jw` は表示しますが送信しません。
- `![](img/flow.png)` のように相対パスでリンクした画像は、push 時にアップロードされます。
- 両側で同じ行を変更した場合、`jw pull` はファイルに `<<<<<<<` の衝突マーカーを書き込みます。残したい内容を選んでマーカーを消し、`jw push` してください。衝突が残っている間、`jw push` と `jw pull` は終了コード 1 で終わるので、スクリプトや CI はそこで止まります。
- `jw` で送った変更も、ブラウザでの編集と同じようにウォッチしている人へ通知され、Webhook も送られます。

### git リポジトリでドキュメントを管理する

ワークスペースを `.jw/state.json` ごと commit すれば、ドキュメントもコードと同じように pull request で扱えます。マージのたびに `jw push` を実行し、更新された `state.json` を commit します。GitHub Actions なら次のとおりです。

```yaml
on:
  push:
    branches: [main]
permissions:
  contents: write
concurrency: wiki-sync
jobs:
  push:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: astral-sh/setup-uv@v6
      - run: uvx --from "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli" jw push
        env:
          JW_URL: https://wiki.example.com
          JW_TOKEN: ${{ secrets.JW_TOKEN }}
      - run: |
          git config user.name "jw"
          git config user.email "jw@users.noreply.github.com"
          git add -A
          git diff --cached --quiet || (git commit -m "Record page versions after jw push" && git push)
```

前回の同期後に誰かがブラウザでいずれかのページを編集していると、ジョブはそのページで失敗し、残りのページは送信されます。手元で `jw pull` を実行してマージ結果を commit し、もう一度 pull request を出してください。

ファイル形式はリポジトリの `docs/sync-format.md` に書いてあります。

## このドキュメントとオンラインデモ

このドキュメントは[オンラインデモ](https://codingman.cc/JustWiki/)にだけ置かれ、インストールした Wiki には入りません。内容は最新バージョンに合わせています。元の Markdown はリポジトリの `backend/demo/guide/` にあります。新しい Wiki には UI の言語ごとに手紙が 1 通だけ作られます（`backend/app/seed/welcome/`）。これは通常のページなので、チームで書き換えても削除してもかまいません。

デモは本物のフロントエンドをデモモード（`VITE_DEMO=true`）でビルドしたものです。`backend/scripts/build_static_demo.py` が使い捨ての JustWiki を起動して手紙とドキュメントを書き込み（手紙がルートで、ドキュメントはその下）、UI が呼び出す読み取り系 API のレスポンスをすべて JSON として保存します。フロントエンドはサーバーの代わりにそれらのファイルを読むので、GitHub Pages のような静的ホスティングで動作し、main へ push するたびに再デプロイされます。デモのトップページは JustWiki ガイドです。
