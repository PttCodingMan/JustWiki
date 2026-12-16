# FAQ

## Can I deploy on Cloudflare's free plan alone?

Not the full wiki. JustWiki is a program that keeps running, and it stores its data on disk as a SQLite file and a media folder. Workers on Cloudflare's free plan run a short piece of code per request, with no disk and 10 ms of CPU time per request, which is not enough for JustWiki.

Cloudflare's free plan can still handle everything except the machine itself, in one of two ways.

### Your own machine plus Cloudflare Tunnel: every feature

Run JustWiki on your own machine as described in [[install|Installation]]. An old computer, a NAS, a Raspberry Pi or a cheap VPS will do; the image is built for both amd64 and arm64. Then point your domain at `http://localhost:3000` with the free [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/). You need no fixed IP and no open port on your router, and Cloudflare handles HTTPS.

Set up `.env` as in "Serving it on a domain" in Installation. The last line is only needed if you turned on Cloudflare Web Analytics (see [[admin|Admin Guide]]):

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
CSP_EXTRA_SCRIPT_SRC=https://static.cloudflareinsights.com
```

Requests through Cloudflare's free plan have two limits:

- **A request can be at most [100 MB](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/).** With **Max upload size** set to 100 MB, files close to that size are refused. A backup `.zip` over 100 MB can't be restored with **Restore** in the web UI either (see [[backup|Backup & Restore]]); restore it from `http://localhost:3000` on the machine running JustWiki instead. From another computer, forward that port with `ssh -L 3000:localhost:3000 <host>`. Add this URL to `ALLOWED_ORIGINS` too.
- **The server must start answering within [125 seconds](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/).** Importing a very large Notion or Markdown archive can time out; import it in several smaller batches.

### A static site on Cloudflare Pages: reading only

If others only need to read your public pages, [[static-site|publish them as a static site]] to a GitHub repository and connect Cloudflare Pages to that branch, with no build command. Readers get static files, so JustWiki only has to be running while you write and publish. The site has no sign-in, editing or comments.

Cloudflare Pages' free plan [allows](https://developers.cloudflare.com/pages/platform/limits/) 20,000 files per site and 25 MiB per file. Each page takes about 10 files, plus the images it uses, so a site holds somewhere over a thousand pages.
