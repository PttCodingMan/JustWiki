# インストールとデプロイ

JustWiki は 1 つの Docker イメージです。Web 画面と API は同じコンテナが提供し、データはすべてマウントした `data` フォルダーに保存されます。

## 必要なもの

- **Docker**：Compose でデプロイする場合は Docker Compose も必要です
- **CPU アーキテクチャ**：イメージは `linux/amd64` と `linux/arm64` 向けに公開されており、Docker が合うほうを自動で選びます
  - `amd64`：一般的な Intel・AMD のサーバーとパソコン
  - `arm64`：Raspberry Pi 4・5（64 ビット OS が必要）、ARM のクラウドサーバー、Apple シリコンの Mac（Docker Desktop 経由）
  - 32 ビットの ARM システムには対応していません
- **ハードウェア**：1 vCPU、メモリー 512 MB で十分です

## 設定ファイルを用意する

フォルダーを作成します。以下のファイルと Wiki のデータはすべてここに置きます：

```bash
mkdir justwiki && cd justwiki
```

その中に `.env` を作成します：

```bash
SECRET_KEY=<ランダムな文字列>
ADMIN_PASS=<強いパスワード>
PUBLIC_BASE_URL=http://localhost:3000
```

`SECRET_KEY` はログインセッションの署名に使います。`openssl rand -hex 32` で生成できます。初回起動時に、`admin` という名前で `ADMIN_PASS` をパスワードとする管理者アカウントが作られます。

:::info
`SECRET_KEY` が初期値のまま、または管理者パスワードが `admin` のままだと JustWiki は起動を拒否し、理由をコンテナのログに出力します。
:::

## Docker Compose で起動する

同じフォルダーに `docker-compose.yml` を作成します：

```yaml
services:
  justwiki:
    image: ghcr.io/pttcodingman/justwiki:latest
    ports:
      - "3000:8000"
    volumes:
      - ./data:/app/data
    env_file: .env
    restart: unless-stopped
```

起動します：

```bash
docker compose up -d
```

<http://localhost:3000> を開き、`admin` と設定した `ADMIN_PASS` でログインします。画面が表示されないときは、`docker compose logs justwiki` で原因を確認できます。

## docker run で起動する

Compose を使わない場合も、同じ `.env` でコンテナを直接起動できます：

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data --env-file .env \
  ghcr.io/pttcodingman/justwiki:latest
```

ログは `docker logs justwiki` で確認できます。

## アップグレード

データベースの構造は起動時に自動でアップグレードされ、手動の作業はいりません。移行がある場合は、まずバックアップフォルダー（既定は `data/backups/`）に `just-wiki-before-<新バージョン>-<日時>.zip` を残してからアップグレードします。[[admin|管理者ガイド]] の「バックアップと復元」を参照してください。

Compose の場合：

```bash
docker compose pull
docker compose up -d
```

docker run の場合は、新しいイメージを取得して古いコンテナを削除し、元のコマンドでもう一度起動します。データは `data` にあるので影響を受けません。

```bash
docker pull ghcr.io/pttcodingman/justwiki:latest
docker rm -f justwiki
```

### 前のバージョンに戻す

ダウングレードには対応していません。新しいバージョンでアップグレードしたデータベースは、古いバージョンでは読めません。アップグレード前に残されたバックアップから復元します：

1. 停止する：`docker compose down`
2. `docker-compose.yml` の `image` を元のバージョンに戻す（例：`ghcr.io/pttcodingman/justwiki:0.1.11`）
3. `data/` の `just-wiki.db`、`just-wiki.db-wal`、`just-wiki.db-shm` と `media/` を別の場所に移し、バックアップを展開する：`unzip data/backups/just-wiki-before-….zip -d data/`
4. 起動する：`docker compose up -d`

アップグレード後に追加・変更したデータはこのバックアップに含まれません。

## データとバックアップ

データはすべて `data` フォルダーにあります：

| パス | 内容 |
|------|------|
| `data/just-wiki.db` | SQLite データベース。隣に `-wal`、`-shm` ファイルがあることもあります |
| `data/media/` | アップロードした画像とファイル |
| `data/backups/` | 自動バックアップ（既定の保存先。管理画面で変更できます） |

コンテナを停止して `data` フォルダーを丸ごとコピーすれば完全なバックアップになります。新しいマシンへ移すときは、`.env`、`docker-compose.yml`、`data` を置いて起動するだけです。Web 画面の **管理 → バックアップと復元** でもバックアップのダウンロードと復元ができます。詳しくは [[admin|管理者ガイド]] を参照してください。

## ドメインで公開する

:::warning
ほかのマシンやドメインからアクセスするには、さらに次の 3 つが必要です：

1. **HTTPS を使う**：前段に TLS リバースプロキシ（Caddy、Traefik、nginx など）を置きます。置かないとログイン Cookie が平文で送られます
2. **公開 URL を設定する**：`.env` の `PUBLIC_BASE_URL` を公開 URL に変え、同じ URL を `ALLOWED_ORIGINS` に追加します。追加しないと編集やコメントなどの書き込みが拒否されます
3. **プロキシを信頼する**：`.env` に `TRUST_PROXY=true` を追加し、ログインのレート制限が訪問者の実際の IP で数えられるようにします
:::

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
```

`.env` の変更は、`docker compose up -d` をもう一度実行する（または、コンテナを削除して `docker run` し直す）と反映されます。SSO、LDAP などの設定は [[admin|管理者ガイド]] を参照してください。
