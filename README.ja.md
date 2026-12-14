<p align="center">
  <img src="docs/images/logo.jpg" alt="JustWiki Logo" width="480">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-TW.md">繁體中文</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a>
</p>

# JustWiki

**Just write. Just wiki.**

あなたと、あなたの仲間のための、軽量でセルフホストできる Wiki です。Markdown ファースト。データは SQLite ファイル 1 つとメディアフォルダだけで、外部データベースはいりません。1 vCPU / 512 MB の VM や Raspberry Pi で十分に動きます。

<p align="center">
  <img src="docs/images/hero-ja.png" alt="JustWiki のメイン画面：左にページツリー、右に目次、中央に Markdown ビューア" width="100%">
</p>

**JustWiki で何ができるのかは、まず[オンラインデモ](https://justwiki.cc/)をご覧ください。** 使い方、権限、SSO、MCP、管理機能の説明もそこにあり、デモ自体が読み取り専用の JustWiki です。

この README では、ほかのツールとの違い、インストールの方法、開発への参加方法を説明します。

## ほかのツールとの比較

| 比較対象 | JustWiki の違い |
|----------|-----------------|
| Outline | PostgreSQL・Redis・MinIO も、4 CPU / 8 GB のマシンも不要 |
| Wiki.js | PostgreSQL 不要で、コンテナ 1 つ、メモリは約 6 分の 1。スペースのない文中の日本語・中国語のキーワードや、助詞が付いた韓国語の単語も見つかります。Wiki.js v3 の標準の検索ではこれらを見落とします |
| BookStack | Book → Chapter → Page で止まらず、ページを最大 50 階層まで入れ子にできる |
| HackMD | 画像は自分のサーバーに保存され、アップロード元のノートが削除・非公開になっても表示が崩れない |
| Obsidian | 同じ Markdown と双方向リンクをチーム全員で共有し、ページごとに閲覧・編集の権限を設定できる |
| Notion | セルフホストでデータは自分のマシンに。中身は Markdown なので、いつでもエクスポートして持ち出せる |

### HackMD・Obsidian との詳しい比較

共同メモには HackMD、個人のノートには Obsidian がよく使われます。JustWiki との違いは次のとおりです。

| 項目 | JustWiki | HackMD | Obsidian |
|------|----------|--------|----------|
| データの保存先 | 自分のサーバー。SQLite ファイル 1 つとメディアフォルダ | HackMD のクラウド。セルフホストには Enterprise プランが必要 | 各自のパソコンにある Vault フォルダ |
| 画像の保存先 | 自分のサーバー | HackMD のクラウド（`hackmd.io/_uploads/…`） | Vault 内の添付ファイル |
| 画像を見られる人 | その画像を使うページを 1 つでも読める人 | アップロード元のノートを読める人。そのノートを削除・非公開にすると、ほかのノートでも画像が表示されなくなる | Vault を持っている人。ほかの人に見せるには Sync か Publish が必要 |
| 画像 1 枚の上限 | 標準 20 MB、管理者が 100 MB まで引き上げ可能 | Free は 1 MB、Prime は 20 MB | 端末内は制限なし。共有 Vault ではオーナーのプランにより 5 MB か 200 MB |
| 同時編集 | リアルタイム共同編集なし。二人が同じページを編集すると、後から保存した人に競合が表示される | リアルタイム共同編集。互いのカーソルも見える | リアルタイム共同編集なし。Sync が双方の変更をマージ |
| 権限 | ページごとにユーザーやグループの閲覧・編集を指定、子ページは親に従う | ノートごとに閲覧・編集・コメントできる人を設定。独自ロールは Enterprise | 共有 Vault のメンバーは全員同じ権限 |
| 構造 | 最大 50 階層のページツリーと双方向リンク | 最大 5 階層のフォルダと Book Mode | フォルダと双方向リンク |
| バージョン履歴 | 保存のたびに 1 版、無制限に保存 | Free は直近 10 版のみ | Sync Standard は 1 か月、Plus は 12 か月 |
| 全文検索 | あり。スペースのない文中の日本語・中国語の単語も見つかる | Prime 以上 | あり。端末内での単純な文字列一致 |
| 費用 | オープンソースで無料（MIT）、サーバー代のみ | 無料プランあり。Prime は 1 人月 5 ドル（年払い） | アプリは無料。チームで使うには一人ひとりに Sync が必要で月 4 ドルから（年払い）、Publish は別料金 |

HackMD と Obsidian のプランと価格は、2026 年 12 月時点の公式サイトの情報です。

## クイックスタート

Docker が必要です：

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY=<ランダムな文字列> -e ADMIN_PASS=<強いパスワード> \
  -e PUBLIC_BASE_URL=http://localhost:3000 \
  ghcr.io/pttcodingman/justwiki:latest
```

`SECRET_KEY` は `openssl rand -hex 32` で生成できます。一度決めたら変えないでください。<http://localhost:3000> を開き、`admin` と設定した `ADMIN_PASS` でログインします。

Docker Compose での運用、ドメインでの公開、設定、バックアップ、アップグレード、前のバージョンに戻す方法は、ドキュメントの[インストールとデプロイ](https://justwiki.cc/page/vu74dm2w)にまとめています。

## バージョン規則

バージョンは [Semantic Versioning](https://semver.org/lang/ja/) に従い、各リリースの変更は [CHANGELOG.md](CHANGELOG.md) に記録しています。ダウングレードはサポートしていません。1.x で壊さないと約束していることと前のバージョンに戻す方法は、[インストールとデプロイ](https://justwiki.cc/page/vu74dm2w)の「アップグレード」にあります。

## ソースからビルドする

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # 少なくとも SECRET_KEY と ADMIN_PASS を変更。この compose では公開 URL を PUBLIC_BASE_URL_DOCKER に設定
docker compose up -d --build
```

## 開発に参加する

バックエンドは Python 3.11+ の FastAPI と SQLite ファイル 1 つ、フロントエンドは React 19・Vite・Tailwind CSS 4 で、エディタには Milkdown を使っています。アーキテクチャ、各モジュールの役割、規約は [CLAUDE.md](CLAUDE.md) にあります。

Python 3.11+、Node.js 20+、[uv](https://docs.astral.sh/uv/) が必要です：

```bash
make setup   # バックエンドとフロントエンドの依存関係をインストールし、.env を作成
make dev     # バックエンドは http://localhost:8000、フロントエンドは http://localhost:5173（開発時はこちらを開く）
make test    # バックエンドとフロントエンドのすべてのテスト
make lint    # フロントエンドの lint
```

ほかのターゲット（バックエンドだけ・フロントエンドだけのテスト、ブラウザテスト、ビルド）は [Makefile](Makefile) にあります。

ユーザードキュメントの Markdown は `backend/demo/guide/` にあります。オンラインデモでだけ公開され、インストールした Wiki には入りません。新しい Wiki に入るのは `backend/app/seed/welcome/` の手紙だけです。`main` に push するたびに、デモは自動で再ビルドされます。

ブランチの流れ：

1. `beta` から `feat/<トピック>` ブランチを切る
2. PR を出す前に `make test` を実行し、フロントエンドを変更した場合は `make lint` も実行する
3. PR は `beta` に向けて出し、CI が通ったらマージする。`beta` はその後、別の PR で `main` に入る

## ライセンス

[MIT License](LICENSE) で公開しています。
