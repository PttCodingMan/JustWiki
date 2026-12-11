<p align="center">
  <img src="docs/images/logo.jpg" alt="JustWiki Logo" width="480">
</p>

<p align="center">
  <strong>English</strong> · <a href="README.md">中文</a>
</p>

# JustWiki

A lightweight, self-hosted wiki for small teams. Markdown-first, and all your data is one SQLite file plus a media folder, with no external database. A 1 vCPU / 512 MB VM or a Raspberry Pi is enough.

<p align="center">
  <img src="docs/images/hero-en.png" alt="JustWiki main UI: page tree on the left, table of contents on the right, Markdown viewer in the middle" width="100%">
</p>

**To see what JustWiki can do and how it compares with Outline, Wiki.js and BookStack, start with the [live demo](https://codingman.cc/JustWiki/).** How-tos, permissions, SSO, MCP and administration are covered there too, and the demo is itself a read-only JustWiki.

This README covers getting it running and contributing.

## Quick start

You need Docker:

```bash
docker run -d --name justwiki --restart unless-stopped \
  -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY=<random string> -e ADMIN_PASS=<strong password> \
  -e PUBLIC_BASE_URL=http://localhost:3000 \
  ghcr.io/pttcodingman/justwiki:latest
```

Generate `SECRET_KEY` with `openssl rand -hex 32` and keep it once set. Open <http://localhost:3000> and sign in as `admin` with the `ADMIN_PASS` you chose.

Docker Compose, serving it on a domain, configuration, backups, upgrading and going back to an older version are covered in [Installation](https://codingman.cc/JustWiki/page/CrOiaXgx) in the documentation.

## Versioning

Versions follow [Semantic Versioning](https://semver.org/), and every release is listed in [CHANGELOG.md](CHANGELOG.md). Downgrading isn't supported; what 1.x promises not to break and how to go back to an older version are under "Upgrading" in [Installation](https://codingman.cc/JustWiki/page/CrOiaXgx).

## Building from source

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # change at least SECRET_KEY and ADMIN_PASS; with this compose file, set the public URL in PUBLIC_BASE_URL_DOCKER
docker compose up -d --build
```

## Contributing

For local development, test commands and the project layout, see the [Developer Guide](https://codingman.cc/JustWiki/page/g2G5CdAM) in the documentation.

Branches:

1. Cut a `feat/<topic>` branch from `beta`
2. Run `make test` before opening a PR, and `make lint` too if you changed the frontend
3. Open the PR against `beta`; it merges once CI is green, and `beta` later reaches `main` through a PR of its own

## License

Released under the [MIT License](LICENSE).
