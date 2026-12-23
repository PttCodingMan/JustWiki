# Installation

JustWiki is a single Docker image: one container serves both the web app and the API, and all data lives in the `data` folder you mount into it.

## Requirements

- **Docker**, plus Docker Compose if you deploy with Compose
- **CPU architecture**: the image is published for `linux/amd64` and `linux/arm64`, and Docker picks the matching one automatically
  - `amd64`: ordinary Intel and AMD servers and computers
  - `arm64`: Raspberry Pi 4 and 5 (with a 64-bit OS), ARM cloud servers, and Apple Silicon Macs (through Docker Desktop)
  - 32-bit ARM systems are not supported
- **Hardware**: 1 vCPU and 512 MB of memory are enough

### Measured on that hardware

Before releasing 1.5.0 we ran it for 2 hours in a container limited to 1 CPU and 512 MB of memory. The wiki had 300 pages, and 6 simulated users did something every 1 to 4 seconds: browsing, searching, editing, commenting or uploading an image. Automatic backups ran every hour.

| Measure | Result |
| --- | --- |
| Requests | 30,564 |
| Server errors (5xx) | 0 |
| Restarts or out-of-memory kills | 0 |
| Page read time (p95) | 5.8 ms |
| Memory used | 91 to 105 MiB |

One draft autosave got no response because its connection was closed. When that happens, the editor tries again after 5 seconds. The test machine has an Intel Core i5-12400, so expect longer read times on a slower one. The method and raw data are on [GitHub](https://github.com/PttCodingMan/JustWiki/blob/main/docs/bench/README.md) (in Chinese).

## Prepare the settings

Create a folder; the files below and all the wiki's data live in it:

```bash
mkdir justwiki && cd justwiki
```

Create a `.env` file inside it:

```bash
SECRET_KEY=<random string>
ADMIN_PASS=<strong password>
PUBLIC_BASE_URL=http://localhost:3000
```

`SECRET_KEY` signs sign-in sessions; generate one with `openssl rand -hex 32`. On first start, JustWiki creates an admin account named `admin` with the `ADMIN_PASS` password.

:::info
JustWiki refuses to start while `SECRET_KEY` is still the default or the admin password is still `admin`, and prints the reason in the container log.
:::

## With Docker Compose

Create `docker-compose.yml` in the same folder:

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

Start it:

```bash
docker compose up -d
```

Open <http://localhost:3000> and sign in as `admin` with your `ADMIN_PASS`. If nothing shows up, `docker compose logs justwiki` tells you why.

## With docker run

Without Compose, start the container directly with the same `.env`:

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data --env-file .env \
  ghcr.io/pttcodingman/justwiki:latest
```

`docker logs justwiki` shows its log. Inside the container JustWiki listens on port 8000, and the health check endpoint is `/api/health`.

## Upgrading

The database schema upgrades itself on startup; there is nothing to run by hand. When there is something to migrate, it first writes `just-wiki-before-<new version>-<time>.zip` to the backup folder (`data/backups/` by default); see [[backup|Backup & Restore]].

With Compose:

```bash
docker compose pull
docker compose up -d
```

With docker run, pull the new image and remove the old container, then start it again with your original command. Your data stays in `data` and is not affected.

```bash
docker pull ghcr.io/pttcodingman/justwiki:latest
docker rm -f justwiki
```

To upgrade from the old two-image layout (backend and frontend), replace `docker-compose.yml` with the single-service one above and run `docker compose up -d --remove-orphans`. The data folder and host port 3000 stay the same. The old compose file forced `TRUST_PROXY` on and the new one doesn't, so add `TRUST_PROXY=true` to `.env` yourself if a proxy sits in front.

### Versioning

Versions follow [Semantic Versioning](https://semver.org/): `MAJOR.MINOR.PATCH`. Patch releases only fix bugs, minor releases add features, and only a major release may break compatibility. Every release is listed in the [CHANGELOG](https://github.com/PttCodingMan/JustWiki/blob/main/CHANGELOG.md). Images are published as `1.0.0`, `1.0` and `latest`; pin `1.0` to receive only fixes for that line.

What 1.x will not break:

- **REST API**: existing paths, parameters and response fields under `/api/` are not removed or given a new meaning; only additions
- **MCP tools**: the names, arguments and result formats of the tools at `/mcp`
- **Automatic database migration**: any 1.x upgrades straight to any later 1.x, migrating on startup with no manual step
- **Backup format**: backup `.zip` files made by 1.x (Download Backup, scheduled and pre-upgrade backups) restore on any later 1.x
- **Environment variables**: existing settings keep their names and meaning; anything to be retired is announced in the CHANGELOG first and keeps working until the next major version

### Going back to the previous version

Downgrading isn't supported: the old version can't read a database the new one has upgraded. Restore the backup left before the upgrade instead:

1. Stop it: `docker compose down`
2. In `docker-compose.yml`, set `image` back to the version you had, e.g. `ghcr.io/pttcodingman/justwiki:0.1.11`
3. Move `just-wiki.db`, `just-wiki.db-wal`, `just-wiki.db-shm` and `media/` out of `data/`, then unpack the backup: `unzip data/backups/just-wiki-before-….zip -d data/`
4. Start it: `docker compose up -d`

Anything added or changed after the upgrade is not in that backup.

## Data and backups

Everything lives in the `data` folder:

| Path | Contents |
|------|----------|
| `data/just-wiki.db` | The SQLite database, possibly with `-wal` and `-shm` files next to it |
| `data/media/` | Uploaded images and files |
| `data/backups/` | Scheduled backups (the default folder; change it on the admin page) |

Backing up, restoring and moving to a new machine are covered in [[backup|Backup & Restore]].

## Serving it on a domain

:::warning
To reach it from other machines or through a domain, do three more things:

1. **Use HTTPS**: put a TLS reverse proxy (Caddy, Traefik, nginx and so on) in front, or sign-in cookies travel in plain text
2. **Set the public URL**: in `.env`, change `PUBLIC_BASE_URL` to the public URL and add the same URL to `ALLOWED_ORIGINS`, or edits, comments and other writes are rejected
3. **Trust the proxy**: add `TRUST_PROXY=true` to `.env` so sign-in rate limiting uses the visitor's real IP
:::

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
```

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

Live comments use a long-lived Server-Sent Events connection. JustWiki sends `X-Accel-Buffering: no`, so the Caddy and nginx examples above work as they are. With another reverse proxy or a CDN, make sure it doesn't buffer `text/event-stream` responses, or other people's comments only show up after a reload.

On a LAN with no proxy, connecting to `http://<host IP>:3000` directly, you still need that URL in `ALLOWED_ORIGINS` (comma-separated for several) or editing won't work. Leave `TRUST_PROXY` at `false`.

Changes to `.env` take effect after you run `docker compose up -d` again (or remove the container and `docker run` it again). What each setting does, including SSO and LDAP, is in "Server settings reference" in the [[admin|Admin Guide]].
