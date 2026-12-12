# 開発者ガイド

このページは、JustWiki に外部のツールをつなぐための内容です。REST API、MCP 経由の AI ツール、コマンドラインクライアント `jw` を扱います。JustWiki 自体の開発に参加するには、[README](https://github.com/PttCodingMan/JustWiki/blob/main/README.en.md#contributing)（英語）の「Contributing」を参照してください。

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
