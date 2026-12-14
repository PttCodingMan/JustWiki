<p align="center">
  <img src="docs/images/logo.jpg" alt="JustWiki Logo" width="480">
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

# JustWiki

**Just write. Just wiki.**

A lightweight, self-hosted wiki for you and the people you write with. Markdown-first, and all your data is one SQLite file plus a media folder, with no external database. A 1 vCPU / 512 MB VM or a Raspberry Pi is enough.

<p align="center">
  <img src="docs/images/hero-en.png" alt="JustWiki main UI: page tree on the left, table of contents on the right, Markdown viewer in the middle" width="100%">
</p>

**To see what JustWiki can do, start with the [live demo](https://justwiki.cc/).** How-tos, permissions, SSO, MCP and administration are covered there too, and the demo is itself a read-only JustWiki.

This README covers how JustWiki differs from other tools, getting it running, and contributing.

## Compared with other tools

| Compared with | What JustWiki does differently |
|---------------|--------------------------------|
| Outline | No PostgreSQL, Redis or MinIO, and no 4 CPU / 8 GB machine |
| Wiki.js | No PostgreSQL: one container and about a sixth of the memory. Chinese and Japanese keywords inside unspaced sentences, and Korean words with particles attached, are found; Wiki.js v3's default search misses them |
| BookStack | Pages nest up to 50 levels deep instead of stopping at Book → Chapter → Page |
| HackMD | Images live on your own server, which works as your own image host: any page can embed them, up to 20 MB each by default and 100 MB if an admin raises it. HackMD ties an image to the note it was uploaded to, so it can't serve as a separate image host: delete that note or make it private and the image breaks everywhere else. Its free plan also caps images at 1 MB |
| Obsidian | The same Markdown and two-way links, and a vault imports with its links and images. The content lives on one server that everyone reads and edits in a browser, so nobody needs a Sync subscription. Each page can name the users and groups who may read or edit it, where everyone in a shared Obsidian vault has the same rights. To show pages to people outside, make them public instead of buying Publish |
| Notion | Self-hosted, your data stays on your machine, and it's Markdown you can export any time |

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

Docker Compose, serving it on a domain, configuration, backups, upgrading and going back to an older version are covered in [Installation](https://justwiki.cc/page/CrOiaXgx) in the documentation.

## Versioning

Versions follow [Semantic Versioning](https://semver.org/), and every release is listed in [CHANGELOG.md](CHANGELOG.md). Downgrading isn't supported; what 1.x promises not to break and how to go back to an older version are under "Upgrading" in [Installation](https://justwiki.cc/page/CrOiaXgx).

## Building from source

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
cp .env.example .env   # change at least SECRET_KEY and ADMIN_PASS; with this compose file, set the public URL in PUBLIC_BASE_URL_DOCKER
docker compose up -d --build
```

## Contributing

The backend is FastAPI on Python 3.11+ with a single SQLite file; the frontend is React 19, Vite and Tailwind CSS 4, with Milkdown as the editor. The architecture, what each module does and the conventions are in [CLAUDE.md](CLAUDE.md).

You need Python 3.11+, Node.js 20+ and [uv](https://docs.astral.sh/uv/):

```bash
make setup   # install backend and frontend dependencies, create .env
make dev     # backend on http://localhost:8000, frontend on http://localhost:5173 (open this one)
make test    # every backend and frontend test
make lint    # frontend lint
```

The other targets (backend-only or frontend-only tests, browser tests, builds) are in the [Makefile](Makefile).

The user documentation's Markdown is in `backend/demo/guide/`. It is published only on the online demo and isn't added to installed wikis; a new wiki gets only the letter in `backend/app/seed/welcome/`. The demo rebuilds itself after every push to `main`.

Branches:

1. Cut a `feat/<topic>` branch from `beta`
2. Run `make test` before opening a PR, and `make lint` too if you changed the frontend
3. Open the PR against `beta`; it merges once CI is green, and `beta` later reaches `main` through a PR of its own

## License

Released under the [MIT License](LICENSE).
