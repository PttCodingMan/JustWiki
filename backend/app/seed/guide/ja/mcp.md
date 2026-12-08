# AI ツール（MCP）

JustWiki は `/mcp` で [MCP](https://modelcontextprotocol.io/) サーバー（Streamable HTTP）を提供しています。接続すると、Claude Code や Cursor などの AI ツールから Wiki を検索して読んだり、ページを作成・編集したりできます。たとえば「デプロイ手順を調べて」「今日の議事録を 1 ページにまとめて」のように頼めます。

## 1. API トークンを作成する

**プロフィール → API トークン** で、`jwk_` で始まる個人用トークンを作成します。トークンの全体が表示されるのは一度だけなので、すぐにコピーしてください。

| 権限 | AI ツールができること |
|------|-----------------------|
| **読み取り専用** | ページの検索と閲覧 |
| **読み書き** | さらにページの作成と編集 |

AI に調べものだけをさせるなら、読み取り専用のトークンを使ってください。有効期限は日数で指定でき、不要になったら失効させてください。viewer アカウントはトークンを作成できないため、MCP を使えません。

## 2. AI ツールを接続する

Claude Code の場合：

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

URL は自分の Wiki のアドレスに置き換え、パスは末尾に `/` を付けずに `/mcp` のままにします。接続できたかは `claude mcp list` で確認できます。

ほかのクライアントでは、MCP サーバーの URL に `https://wiki.example.com/mcp` を指定し、同じ `Authorization` ヘッダーを追加します。現時点では、カスタムヘッダーを送れるクライアントのみに対応しており、OAuth でのログインには対応していません。

## 3. JustWiki スキルをインストールする（Claude Code）

リポジトリには、Claude Code に Wiki の上手な使い方を教えるエージェントスキルが含まれています。slug でのページリンク、編集前のバージョン取得と競合時の再読み込み、MCP でできないこと（削除、バージョンの復元、メディア）での REST API への切り替えなどです。

すべてのプロジェクトで使うには：

```bash
mkdir -p ~/.claude/skills/justwiki
curl -fsSL https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/skills/justwiki/SKILL.md \
  -o ~/.claude/skills/justwiki/SKILL.md
```

特定のプロジェクトだけで使うなら、そのプロジェクトの `.claude/skills/justwiki/` に置きます。新しい Claude Code のセッションで `/skills` を実行し、`justwiki` が一覧にあればインストール完了です。更新するときは同じコマンドをもう一度実行します。

REST API を使わせるには、Claude Code を起動する前に Wiki のアドレスとトークンを環境変数に設定します：

```bash
export JW_URL="https://wiki.example.com"
export JW_TOKEN="jwk_xxxxxxxx"
```

## ツール

| ツール | 内容 |
|--------|------|
| `search_pages` | 全文検索。一致した抜粋とともにページを返します |
| `read_page` | ページの Markdown の内容、バージョン番号、タグ |
| `list_child_pages` | ページの子ページ。slug を指定しなければ最上位のページ |
| `get_backlinks` | あるページにリンクしているページ |
| `find_orphan_pages` | ほかのどのページからもリンクされていないページ。`under` で特定のページの配下に絞れます |
| `find_broken_links` | 存在しないページやゴミ箱にあるページへのリンク。`under` で特定のページの配下に絞れます |
| `list_page_versions` | ページの過去のバージョン |
| `read_page_version` | 過去のバージョンのタイトルと内容 |
| `create_page` | ページを作成（親ページの指定も可） |
| `update_page` | ページのタイトル、または内容全体を置き換える |
| `edit_page` | ページ内の一意なテキストを 1 か所置き換える |
| `set_page_tags` | ページのタグを新しい組み合わせに置き換える |
| `move_page` | ページを子ページごと別の親ページの下、または最上位に移動する |

最後の 5 つには読み書きのトークンが必要です。

## 権限とバージョン

- ツールはトークンの所有者として動作し、そのユーザーが閲覧できるページしか見えません。[[permissions|ページ権限]]が設定され、一覧に自分が含まれていないページは、どのツールにも表示されません。`find_orphan_pages` と `find_broken_links` も、自分が見られるページだけで判断します。
- `update_page` と `edit_page` は読み込んだときの `base_version` を受け取り、その後ほかの人がページを変更していれば拒否されます。AI はページを読み直して変更をやり直す必要があるので、ほかの人の編集を上書きすることはありません。
- すべての変更はページの履歴に残り、通常どおり購読者に通知されます。AI の編集もほかの編集と同じように元に戻せます。AI が自分で過去のバージョンに戻すときは、`read_page_version` で読み出して `update_page` で書き戻します。
- MCP 経由でページを読んでも、閲覧数にはカウントされません。

## AI 専用のアカウント

AI に専用のアカウントを使わせると、ページの履歴や最近の変更で AI の編集を見分けられます。使わせるのをやめるときは、そのアカウントを無効化すればトークンも使えなくなります。

1. [[admin|管理者ガイド]]の「ユーザー」で editor のアカウント（例：`ai-bot`）を追加します。表示名で AI だとわかるようにしておくと便利です。
2. グループを作ってそのアカウントを追加し、AI が担当するページツリーの最上位ページの[[permissions|ページ権限]]で、そのグループに編集権限を与えます。
3. そのアカウントでログインして API トークンを作成し、AI ツールに渡します。

権限が設定されていないページは、どの editor でも編集できます。このアカウントも同じです。担当のツリーだけを編集させたい場合は、ほかの最上位ページにも権限を設定してください。

## AI に知識ベースを管理させる（LLM Wiki）

LLM Wiki は、AI に wiki を継続的に整理させる方法です。AI は新しい資料を読むと関連ページを更新し、質問には wiki を調べて答え、定期的にリンクを点検します。JustWiki では次のように構成できます。

- **構成**：最上位にエントリ兼目次のページを 1 つ作り、その下に「ソース」（元の資料。追加のみで編集しない）、AI が書くトピックページ、毎回の整理内容を記録する「ログ」ページを置きます。
- **資料の追加**：`create_page` で原文を「ソース」の下に保存し、`search_pages` と `read_page` で関連するトピックページを探して `edit_page` で更新し、最後にログに 1 行追加します。
- **質問への回答**：`search_pages` と `get_backlinks` でページを探します。残す価値のある回答は新しいページとして保存します。
- **点検**：`under` にエントリページの slug を指定して `find_orphan_pages` と `find_broken_links` を実行し、足りないリンクを補います。分類し直すときは `set_page_tags` と `move_page` を使います。

このルールを AI の指示ファイル（プロジェクトの `CLAUDE.md` や `AGENTS.md` など）に書いておけば、AI は毎回同じ構成で整理します。

## MCP でできないこと

ページの削除、履歴の「元に戻す」ボタンによる復元、メディアのアップロードには MCP ツールがありません。Web 画面で操作するか、同じトークンで REST API を使ってください（[[developer|開発者ガイド]]を参照）。上記のスキルが Claude にその方法を教えます。
