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

**JustWiki で何ができるのか、Outline・Wiki.js・BookStack と何が違うのかは、まず[オンラインデモ](https://justwiki.cc/)をご覧ください。** 使い方、権限、SSO、MCP、管理機能の説明もそこにあり、デモ自体が読み取り専用の JustWiki です。

この README では、インストールの方法と開発への参加方法だけを説明します。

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
