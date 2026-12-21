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

**JustWiki で何ができるのかは、まず[オンラインデモ](https://justwiki.cc/)をご覧ください。** 使い方、権限、SSO、MCP、ローカルモデル向けの内蔵質問応答、管理機能の説明もそこにあり、デモ自体が読み取り専用の JustWiki です。

<p align="center">
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g"><img src="https://img.youtube.com/vi/lAs0nZg-b9g/maxresdefault.jpg" alt="JustWiki の紹介動画（YouTube）" width="80%"></a><br>
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g">紹介動画（YouTube）</a>
</p>

この README では、ほかのツールとの違い、インストールの方法、開発への参加方法を説明します。

## ほかのツールとの比較

| 今使っているもの | つまずくところと、JustWiki ならどうなるか |
|---|---|
| Outline | PostgreSQL と Redis が必要で、ID とパスワードでのログインがない。SSO かメールサーバーをつなぐまで、同僚はログインできない。JustWiki はコンテナ 1 つで動き、普通のアカウントですぐ使える。SSO や LDAP は必要になってからでいい |
| Wiki.js | 標準の検索では本文中の日本語・中国語の単語が見つからず、メンテナーの答えは PostgreSQL に単語分割の拡張を自分で入れること。同じ 1000 ページで[試すと](docs/bench/README.md)、JustWiki は日中韓英すべて見つかり、メモリは Wiki.js の 6 分の 1 以下 |
| BookStack | 階層は棚・本・章・ページの 4 段で止まる。章の中に章は作れず、ページの下にもページを置けない。JustWiki はページを 50 階層まで入れ子にでき、子ページは親の権限をそのまま引き継ぐ |
| HackMD | 画像はアップロード元のノートに紐づく。そのノートを削除・非公開にすると、その画像を使うほかのノートでも表示されなくなり、無料プランは 1 枚 1 MB まで。JustWiki の画像はメディアライブラリに入り、どのページからも使える。1 枚あたり標準 20 MB、最大 100 MB |
| Obsidian | Vault を共有するには全員が Sync を契約し、権限は全員オーナーと同じで、コメントする場所もない。JustWiki はブラウザで書け、ページごとに閲覧・編集できる人を決められ、段落へのコメントや @メンションもできる |
| Notion | データは Notion のクラウドにあり、セルフホスト版はない。移るにはエクスポートするしかなく、データベースは CSV に、ファイル名には長い ID が付く。JustWiki は自分のマシンで動き、全ページの Markdown を定期的に自分の git リポジトリへ push できる |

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
