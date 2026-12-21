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

**To see what JustWiki can do, start with the [live demo](https://justwiki.cc/).** How-tos, permissions, SSO, MCP, the built-in Q&A for local models and administration are covered there too, and the demo is itself a read-only JustWiki.

<p align="center">
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g"><img src="https://img.youtube.com/vi/lAs0nZg-b9g/maxresdefault.jpg" alt="JustWiki intro video on YouTube" width="80%"></a><br>
  <a href="https://www.youtube.com/watch?v=lAs0nZg-b9g">Intro video (YouTube)</a>
</p>

This README covers how JustWiki differs from other tools, getting it running, and contributing.

## Compared with other tools

| If you're on | Where it gets in your way, and what JustWiki does |
|---|---|
| Outline | It needs PostgreSQL and Redis, and has no username-and-password login: until you connect SSO or a mail server, your teammates can't sign in. JustWiki runs as one container with plain accounts, and SSO or LDAP can come later |
| Wiki.js | Its default search can't find Chinese or Japanese words in page text, and the maintainer's answer is to install a word-segmentation extension in PostgreSQL yourself. On [the same 1,000 pages](docs/bench/README.md), JustWiki found every Chinese, Japanese, Korean and English match with under a sixth of the memory |
| BookStack | Content stops at four levels: shelf, book, chapter, page. Chapters can't hold chapters and pages can't hold pages. JustWiki pages nest up to 50 levels, and a child page takes its parent's permissions |
| HackMD | An image belongs to the note it was uploaded to. Delete that note or make it private and every other note using the image loses it, and the free plan caps images at 1 MB. JustWiki keeps images in a media library any page can use, 20 MB each by default and up to 100 MB |
| Obsidian | To share a vault, everyone buys their own Sync, everyone gets the owner's permissions, and there's nowhere to comment. JustWiki works in a browser, each page sets who can read or edit it, and you can comment on a passage and @mention people |
| Notion | Your data sits in Notion's cloud with no self-hosted option. Leaving means exporting, where databases turn into CSV and every file name carries a long ID. JustWiki runs on your own machine and can push every page as Markdown to your git repo on a schedule |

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
