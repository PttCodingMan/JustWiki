# Installation

JustWiki is a single Docker image: one container serves both the web app and the API, and all data lives in the `data` folder you mount into it.

## Requirements

- **Docker**, plus Docker Compose if you deploy with Compose
- **CPU architecture**: the image is published for `linux/amd64` and `linux/arm64`, and Docker picks the matching one automatically
  - `amd64`: ordinary Intel and AMD servers and computers
  - `arm64`: Raspberry Pi 4 and 5 (with a 64-bit OS), ARM cloud servers, and Apple Silicon Macs (through Docker Desktop)
  - 32-bit ARM systems are not supported
- **Hardware**: 1 vCPU and 512 MB of memory are enough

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

`docker logs justwiki` shows its log.

## Upgrading

The database schema upgrades itself on startup; there is nothing to run by hand. When there is something to migrate, it first writes `just-wiki-before-<new version>-<time>.zip` to the backup folder (`data/backups/` by default); see "Backup & Restore" in [[admin|Admin Guide]].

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

Stop the container and copy the whole `data` folder for a complete backup. To move to a new machine, put `.env`, `docker-compose.yml` and `data` there and start it. You can also download and restore backups in the web app under **Admin → Backup & Restore**; see the [[admin|Admin Guide]].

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

Changes to `.env` take effect after you run `docker compose up -d` again (or remove the container and `docker run` it again). For SSO, LDAP and other settings, see the [[admin|Admin Guide]].
