<p align="center">
  <img src="docs/images/logo.jpg" alt="JustWiki Logo" width="480">
</p>

<p align="center">
  <strong>English</strong> · <a href="README.md">中文</a>
</p>

# JustWiki

A lightweight, self-hosted wiki for small teams. Markdown-first, and all your data is one SQLite file plus a media folder — no external database. A 1 vCPU / 512 MB VM or a Raspberry Pi is enough.

<p align="center">
  <img src="docs/images/hero-en.png" alt="JustWiki main UI: page tree on the left, table of contents on the right, Markdown viewer in the middle" width="100%">
</p>

**📖 Documentation and live demo: <https://codingman.cc/JustWiki/>**

Features, how-tos, permissions, SSO, MCP and administration are all covered in the documentation, which is itself a read-only JustWiki. This README only covers deployment.

## Quick start (Docker Compose)

Requirements: Docker and Docker Compose.

```bash
mkdir justwiki && cd justwiki
curl -fsSLO https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/.env.example -o .env
```

Edit `.env` and change at least these two:

```bash
# Generate a key: python3 -c "import secrets; print(secrets.token_urlsafe(32))"
SECRET_KEY=<random string>
ADMIN_PASS=<strong password>
```

Start it:

```bash
docker compose up -d
```

Open <http://localhost:3000> and sign in as `admin` with your `ADMIN_PASS`.

> [!IMPORTANT]
> The container **refuses to start** while `SECRET_KEY` is a default or the admin account still has a default password. The reason is printed in the log (`docker compose logs justwiki`).

## Without Compose: docker run

JustWiki ships as a single image (`ghcr.io/pttcodingman/justwiki`); one container serves both the API and the frontend:

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY=<random string> -e ADMIN_PASS=<strong password> \
  -e PUBLIC_BASE_URL=http://localhost:3000 \
  ghcr.io/pttcodingman/justwiki:latest
```

The app listens on port 8000 inside the container; the health check endpoint is `/api/health`.

## Exposing it

When people connect from other machines or through a domain, three more things are needed:

1. **HTTPS** — put a TLS reverse proxy (Caddy, Traefik, nginx…) in front, or the session cookie travels in clear text
2. **Allow the public URL as an origin** — otherwise every write (edits, comments…) from that URL is rejected by the CSRF check with 403
3. **Trust the proxy** — so login rate limits see the real client IP

`.env`:

```bash
PUBLIC_BASE_URL_DOCKER=https://wiki.example.com   # with docker run, set PUBLIC_BASE_URL instead
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
```

An `https://` public URL turns secure cookies on automatically (same as `COOKIE_SECURE=true`).

Caddy (certificates handled automatically):

```
wiki.example.com {
    reverse_proxy localhost:3000
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name wiki.example.com;
    # ssl_certificate / ssl_certificate_key ...

    # Media uploads go up to 100 MB; restoring a backup from the UI up to 500 MB
    client_max_body_size 510m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> [!NOTE]
> Live comments use a long-lived Server-Sent Events connection. JustWiki sends `X-Accel-Buffering: no`, so the Caddy and nginx examples above work as they are. With another reverse proxy or a CDN, make sure it doesn't buffer `text/event-stream` responses, or other people's comments only show up after a reload.

> [!NOTE]
> On a LAN with no proxy, connecting to `http://<host IP>:3000` directly, you still need that URL in `ALLOWED_ORIGINS` (comma-separated for several) or editing won't work. Leave `TRUST_PROXY` at `false`.

## Configuration

Everything is configured in `.env`; run `docker compose up -d` after a change to recreate the container. See [.env.example](.env.example) for every option with comments.

| Variable | Meaning | Default |
| -------- | ------- | ------- |
| `SECRET_KEY` | Session signing key, also used to encrypt two-step verification keys — **must be changed**. Changing it later stops existing authenticator codes from working; people then sign in with a recovery code or ask an admin to reset it | `change-me-...` |
| `ADMIN_USER` / `ADMIN_PASS` | The first admin account; `ADMIN_PASS` **must be changed** | `admin` / `admin` |
| `PUBLIC_BASE_URL_DOCKER` | Public URL (Compose) | `http://localhost:3000` |
| `ALLOWED_ORIGINS` | Origins allowed to send writes, comma-separated | localhost only |
| `TRUST_PROXY` | Set to `true` behind a reverse proxy | `false` |
| `TRUST_PROXY_HEADER` | Header the client IP is read from when `TRUST_PROXY` is on: `x-forwarded-for` or `x-real-ip`. Only that header is read, so your proxy must overwrite or append to it (nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` or `proxy_set_header X-Real-IP $remote_addr;`) | `x-forwarded-for` |
| `CSP_EXTRA_SCRIPT_SRC` | Extra script sources, space-separated `https://` hosts, for a script your proxy injects into pages; Cloudflare Web Analytics needs `https://static.cloudflareinsights.com` | none |
| `EXPOSE_API_DOCS` | Serve the API docs (`/docs`, `/redoc`) and `/openapi.json`; set to `false` on an exposed site that doesn't need them | `true` |
| `COOKIE_SECURE` | Force secure cookies (automatic with an https public URL) | `false` |
| `HSTS_INCLUDE_SUBDOMAINS` | Over HTTPS, extend HSTS to every subdomain (browsers then refuse plain HTTP on them for a year); turn on only if all subdomains serve valid HTTPS | `false` |
| `ANONYMOUS_READ` | Let signed-out visitors read the whole wiki | `false` |
| `OIDC_ENABLED` / `LDAP_ENABLED` | Turn on SSO / LDAP sign-in (requires HTTPS) | `false` |
| `CHECK_UPDATES` | Let the dashboard check ghcr.io for new versions | `false` |
| `SMTP_HOST` and other `SMTP_*` | Mail server; set it to enable email digests (see `.env.example`) | email off |
| `TZ` | Server time zone; sets when digests go out | `UTC` |

For SSO and LDAP details see the [Admin Guide](https://codingman.cc/JustWiki/page/45OdDUPI) in the documentation.

## Data and backups

All data lives in `./data`:

```
data/
├── just-wiki.db   # SQLite database (WAL mode; -wal / -shm files may sit beside it)
├── media/         # uploaded images and files
└── backups/       # scheduled backups (default folder)
```

- **Scheduled backups** — one every 24 hours by default, keeping 7, in `data/backups/`; set the interval, count and folder under Admin → Backup & Restore. To keep them on another disk, mount it into the container and point the folder at it
- **From the UI** — Admin → Backup & Restore → Download Backup gives a `.zip` with the database and media; the same page restores from a `.zip`
- **From the host** — stop the container and copy all of `data/`; if it's running, copy the `-wal` file too
- **Moving servers** — put `docker-compose.yml`, `.env` and `data/` on the new machine and run `docker compose up -d`

## Upgrading

```bash
docker compose pull
docker compose up -d
```

The database schema migrates automatically on startup; there is nothing to run by hand. When there are migrations to apply, startup first writes `just-wiki-before-<new version>-<time>.zip` to the backup folder (`data/backups/` by default), in the same format as Download Backup. Scheduled-backup rotation never deletes it. If that backup can't be written, nothing is migrated and JustWiki doesn't start; the log says why and what to do.

**Going back to the previous version**: downgrading isn't supported, since the old version can't read a database the new one has migrated. Restore the pre-upgrade backup instead:

1. `docker compose down`
2. In `docker-compose.yml`, set `image` back to the version you had, e.g. `ghcr.io/pttcodingman/justwiki:0.1.11`
3. Move `just-wiki.db`, `just-wiki.db-wal`, `just-wiki.db-shm` and `media/` out of `data/`, then unpack the backup: `unzip data/backups/just-wiki-before-….zip -d data/`
4. `docker compose up -d`

Anything added or changed after the upgrade is not in that backup.

> **Upgrading from the old two-image layout (backend + frontend)**: switch to the new `docker-compose.yml` and run `docker compose up -d --remove-orphans`. The `./data` directory and host port 3000 are unchanged. The old compose file forced `TRUST_PROXY` on and the new one doesn't — set it in `.env` if you have a proxy in front.

## Versioning

Versions follow [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`. Patch releases only fix bugs, minor releases add features, and only a major release may break compatibility. Every release is listed in [CHANGELOG.md](CHANGELOG.md). Images are published as `1.0.0`, `1.0` and `latest`; pin `1.0` to receive only fixes for that line.

What 1.x will not break:

- **REST API**: existing paths, parameters and response fields under `/api/` are not removed or given a new meaning; only additions
- **MCP tools**: the names, arguments and result formats of the tools at `/mcp`
- **Automatic database migration**: any 1.x upgrades straight to any later 1.x, migrating on startup with no manual step
- **Backup format**: backup `.zip` files made by 1.x (Download Backup, scheduled and pre-upgrade backups) restore on any later 1.x
- **Environment variables**: existing settings keep their names and meaning; anything to be retired is announced in the CHANGELOG first and keeps working until the next major version

**Downgrading is not supported**: an older version can't read a database a newer one has migrated. To go back, restore the backup taken before the upgrade (see "Upgrading" above).

## Out of scope

JustWiki is built for a small team self-hosting it on one machine. The following won't be added to this project, so check the list before opening a feature request:

- **Scaling out to several machines or workers**: the data is a single SQLite file, and some state lives in memory (who is editing a page, a two-step sign-in halfway through, live comment updates), so JustWiki runs as one worker.
- **Several sites that sync with each other and all accept edits**: sync targets only push part of the wiki one way, to a git repository.
- **Official editor plugins, browser extensions or chat bots**: a VS Code extension, a web clipper or a bot that searches the wiki from Slack needs nothing more than the REST API or MCP and a personal API token, so it fits better as a separate project.

## Building from source

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # edit as described above
docker compose up -d --build
```

For local development, tests and the project layout, see the [Developer Guide](https://codingman.cc/JustWiki/page/g2G5CdAM).

## License

Released under the [MIT License](LICENSE).
