# よくある質問

## Cloudflare の無料プランだけでデプロイできますか？

Wiki の全機能を動かすことはできません。JustWiki は常に動き続けるプログラムで、データをディスク上の SQLite ファイルとメディアフォルダーに保存します。Cloudflare 無料プランの Workers はリクエストを受けたときに短いコードを実行するだけで、ディスクがなく、CPU 時間もリクエストごとに 10 ms しかないため、JustWiki は動きません。

それでも、マシン以外の部分は Cloudflare の無料プランに任せられます。組み合わせ方は 2 通りです。

### 自分のマシンと Cloudflare Tunnel：全機能

[[install|インストールとデプロイ]] の手順で JustWiki を自分のマシンで動かします。古いパソコン、NAS、Raspberry Pi、安い VPS のどれでもかまいません。イメージは amd64 と arm64 の両方に対応しています。そのうえで無料の [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/) を使い、ドメインを `http://localhost:3000` につなぎます。固定 IP もルーターのポート開放も不要で、HTTPS は Cloudflare が処理します。

`.env` は、インストールとデプロイの「ドメインで公開する」にあるとおりに設定します。最後の行は Cloudflare Web Analytics を有効にしている場合だけ必要です（[[admin|管理者ガイド]] を参照）。

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
CSP_EXTRA_SCRIPT_SRC=https://static.cloudflareinsights.com
```

Cloudflare 無料プランを通るリクエストには、次の 2 つの制限があります。

- **1 リクエストは最大 [100 MB](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/) です。** **アップロードサイズ上限** を 100 MB にすると、それに近いサイズのファイルは拒否されます。100 MB を超えるバックアップの `.zip` も Web 画面の **復元** では戻せません（[[backup|バックアップと復元]] を参照）。JustWiki が動いているマシンで `http://localhost:3000` を開いて復元してください。別のパソコンから操作するときは、`ssh -L 3000:localhost:3000 <ホスト>` でポートを転送します。この URL も `ALLOWED_ORIGINS` に追加しておきます。
- **サーバーは [125 秒](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)以内に応答を始める必要があります。** 非常に大きな Notion や Markdown のアーカイブはインポート中にタイムアウトすることがあるので、何回かに分けてインポートしてください。

### 静的サイトとして Cloudflare Pages に置く：閲覧のみ

公開ページを読んでもらえれば十分なら、[[static-site|静的サイトとして公開]] して GitHub のリポジトリに push し、Cloudflare Pages をそのブランチにつなぎます。ビルドコマンドの設定はいりません。読者が見るのは静的ファイルなので、JustWiki は執筆と公開のときだけ動いていれば足ります。サイトにはログイン、編集、コメントの機能はありません。

Cloudflare Pages 無料プランの[制限](https://developers.cloudflare.com/pages/platform/limits/)は、1 サイトあたり 20,000 ファイル、1 ファイルあたり 25 MiB です。1 ページでおよそ 10 ファイルを使い、ページ内の画像も数に入るので、載せられるのは千数百ページほどです。
