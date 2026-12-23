# インストールとデプロイ

JustWiki は 1 つの Docker イメージです。Web 画面と API は同じコンテナが提供し、データはすべてマウントした `data` フォルダーに保存されます。

## 必要なもの

- **Docker**：Compose でデプロイする場合は Docker Compose も必要です
- **CPU アーキテクチャ**：イメージは `linux/amd64` と `linux/arm64` 向けに公開されており、Docker が合うほうを自動で選びます
  - `amd64`：一般的な Intel・AMD のサーバーとパソコン
  - `arm64`：Raspberry Pi 4・5（64 ビット OS が必要）、ARM のクラウドサーバー、Apple シリコンの Mac（Docker Desktop 経由）
  - 32 ビットの ARM システムには対応していません
- **ハードウェア**：1 vCPU、メモリー 512 MB で十分です

### この構成での実測

1.5.0 のリリース前に、CPU 1 個、メモリー 512 MB に制限したコンテナで 2 時間連続して動かしました。Wiki は 300 ページで、6 人の模擬ユーザーが 1〜4 秒おきに閲覧、検索、編集、コメント、画像のアップロードのいずれかを行います。自動バックアップは 1 時間ごとに実行しました。

| 項目 | 結果 |
| --- | --- |
| リクエスト数 | 30,564 |
| サーバーエラー（5xx） | 0 |
| 再起動・メモリー不足 | 0 |
| ページの読み取り時間（p95） | 5.8 ms |
| メモリー使用量 | 91〜105 MiB |

下書きの自動保存のうち 1 件は、接続が切れて応答がありませんでした。この場合、エディターは 5 秒後に自動で再試行します。テストに使ったマシンの CPU は Intel Core i5-12400 で、より遅いマシンでは読み取りに時間がかかります。測定方法と元のデータは [GitHub](https://github.com/PttCodingMan/JustWiki/blob/main/docs/bench/README.md)（中国語）にあります。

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

ログは `docker logs justwiki` で確認できます。コンテナ内ではポート 8000 で待ち受け、ヘルスチェックのエンドポイントは `/api/health` です。

## アップグレード

データベースの構造は起動時に自動でアップグレードされ、手動の作業はいりません。移行がある場合は、まずバックアップフォルダー（既定は `data/backups/`）に `just-wiki-before-<新バージョン>-<日時>.zip` を残してからアップグレードします。[[backup|バックアップと復元]] を参照してください。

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

旧構成（backend と frontend の 2 つのイメージ）からアップグレードするときは、`docker-compose.yml` を上のサービス 1 つだけの内容に置き換えて `docker compose up -d --remove-orphans` を実行します。データフォルダーとホストのポート 3000 は変わりません。旧構成の compose は `TRUST_PROXY` を強制的に有効にしていましたが、新しい構成ではしないので、前段にプロキシがある場合は `.env` に `TRUST_PROXY=true` を追加してください。

### バージョン規則

バージョン番号は [Semantic Versioning](https://semver.org/lang/ja/)（`メジャー.マイナー.パッチ`）に従います。パッチはバグ修正のみ、マイナーは機能追加で、互換性のない変更はメジャーでしか入りません。各リリースの変更は [CHANGELOG](https://github.com/PttCodingMan/JustWiki/blob/main/CHANGELOG.md) に記録しています。イメージは `1.0.0`、`1.0`、`latest` のタグで公開され、そのラインの修正だけを受け取りたいときは `1.0` に固定します。

1.x の間は次のものを壊しません：

- **REST API**：`/api/` 以下の既存のパス、パラメーター、レスポンスのフィールドは削除も意味の変更もせず、追加だけを行います
- **MCP ツール**：`/mcp` の既存のツール名、引数、戻り値の形式
- **データベースの自動移行**：どの 1.x からも、それ以降の 1.x へ直接アップグレードでき、起動時に自動で移行します
- **バックアップ形式**：1.x で作ったバックアップの `.zip`（バックアップのダウンロード、自動バックアップ、アップグレード前のバックアップ）は、それ以降の 1.x で復元できます
- **環境変数**：既存の設定名と意味は変わりません。廃止するものは先に CHANGELOG で告知し、次のメジャーバージョンまで使えます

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

バックアップ、復元、新しいマシンへの移行については [[backup|バックアップと復元]] を参照してください。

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

Caddy の例（証明書は自動で取得）：

```
wiki.example.com {
    reverse_proxy localhost:3000
}
```

nginx の例：

```nginx
server {
    listen 443 ssl;
    server_name wiki.example.com;
    # ssl_certificate / ssl_certificate_key ...

    # メディアのアップロードは最大 100 MB、Web からのバックアップ復元は最大 500 MB
    client_max_body_size 510m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

コメントのリアルタイム同期には、長時間開いたままの Server-Sent Events 接続を使います。JustWiki はレスポンスに `X-Accel-Buffering: no` を付けるので、上の Caddy と nginx の設定はそのままで動きます。ほかのリバースプロキシや CDN を使う場合は、`text/event-stream` のレスポンスをバッファリングしないことを確認してください。バッファリングされると、ほかの人のコメントは再読み込みするまで表示されません。

社内ネットワークだけで使い、`http://<ホストの IP>:3000` で直接接続する場合も、その URL を `ALLOWED_ORIGINS` に追加しないと編集できません（複数あるときはカンマ区切り）。`TRUST_PROXY` は `false` のままにします。

`.env` の変更は、`docker compose up -d` をもう一度実行する（または、コンテナを削除して `docker run` し直す）と反映されます。SSO や LDAP を含む各設定の説明は、[[admin|管理者ガイド]] の「サーバー設定リファレンス」にあります。
