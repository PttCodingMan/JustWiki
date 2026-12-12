# Developer Guide

## Tech stack

| Layer | Technology |
|-------|-----------|
| Backend | Python 3.11+, FastAPI, aiosqlite, Pydantic |
| Frontend | React 19, Vite, Tailwind CSS 4, Zustand |
| Editor | Milkdown (ProseMirror) |
| Database | A single SQLite file (WAL mode, FTS5 full-text index) |
| Deployment | One Docker image; FastAPI serves both the API and the frontend |

## Local development

Requirements: Python 3.11+, Node.js 20+, [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/PttCodingMan/JustWiki.git
cd JustWiki
make setup   # install backend + frontend deps, create .env
make dev     # backend on http://localhost:8000 + frontend on http://localhost:5173
```

Open http://localhost:5173 while developing; Vite proxies `/api` to the backend.

## Makefile targets

| Target | What it does |
|--------|--------------|
| `make setup` | First-time setup (install deps, create .env) |
| `make dev` | Start backend and frontend together |
| `make dev-backend` | Backend only (uvicorn --reload, port 8000) |
| `make dev-frontend` | Frontend only (Vite, port 5173) |
| `make build` | Production build of the frontend |
| `make test` | All backend and frontend tests |
| `make test-backend` / `make test-frontend` | Backend (pytest) or frontend (vitest) tests only |
| `make lint` | Frontend lint |
| `make backup` | Timestamped copy of the SQLite database |
| `make clean` | Remove the database, media and frontend dist |
| `make docker-up` / `make docker-down` | Start / stop Docker Compose |

## Project layout

```
JustWiki/
├── backend/            # FastAPI
│   ├── app/
│   │   ├── main.py     # app creation, middleware, router mounting
│   │   ├── routers/    # one file per domain: pages, search, media, acl…
│   │   ├── services/   # search index, wikilinks, ACL, notifications, OIDC, LDAP…
│   │   └── seed/       # the letter a new wiki starts with (welcome/) and default templates, as Markdown
│   ├── demo/           # the documentation, used only by the online demo (guide/)
│   ├── scripts/        # tools such as build_static_demo.py
│   └── tests/
├── frontend/           # React SPA (Vite)
│   └── src/
│       ├── components/ # Editor (Milkdown), Viewer (markdown-it), Layout…
│       ├── pages/
│       ├── store/      # Zustand
│       └── lib/markdown.js  # the viewer's Markdown pipeline
├── docs/
│   └── images/         # screenshots used by the README
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## REST API

Everything the UI does goes through the same REST API. Interactive API docs are served by your own instance at `https://your-host/docs`, unless the admin has set `EXPOSE_API_DOCS=false`.

### API tokens

Create a personal token (starting with `jwk_`) under **Profile → API Tokens**, with an expiry in days or none. The token is shown in full only once, carries your own permissions, and should be revoked when no longer needed. Viewer accounts can't create tokens. Changing your password, or an admin resetting or suspending your account, revokes all your tokens along with your sessions.

Choose **Read & write** or **Read only** when creating it. A read-only token can only make reads such as `GET`; any change returns **403**. When an AI tool only needs to look things up, give it a read-only token.

Pick a page under **Limited to** and the token can only edit that page and its subpages, through REST and MCP alike: it can't create top-level pages or move pages out of that subtree. It still reads other pages as far as your permissions allow, and it never acts as an admin, even when you are one. Purging that page from the trash revokes the token.

Send it in the `Authorization` header:

```bash
curl -H "Authorization: Bearer jwk_xxxxxxxx" https://wiki.example.com/api/pages/tree
```

### Common endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/pages/tree` | Page tree |
| `GET` | `/api/pages/{slug}` | Read a page (including `content_md` and `version`) |
| `POST` | `/api/pages` | Create a page: `title`, `content_md`, `parent_id`, `template_id`… |
| `PUT` | `/api/pages/{slug}` | Update a page |
| `PATCH` | `/api/pages/{slug}/move` | Move a page |
| `DELETE` | `/api/pages/{slug}` | Delete a page (to Trash) |
| `GET` | `/api/search?q=term&tag=tag` | Full-text search |

### Updates need base_version

When changing `title` or `content_md`, send the version you read as `base_version`:

```bash
curl -X PUT https://wiki.example.com/api/pages/aB3xK9pQ \
  -H "Authorization: Bearer jwk_xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"content_md": "# New content", "base_version": 7}'
```

If someone changed the page in the meantime you get a **409**:

```json
{ "detail": { "error": "conflict", "your_version": 7, "current_version": 8 } }
```

Re-read the latest content, merge, and send again. Omitting `base_version` returns `base_version_required`.

## MCP

Connecting AI tools, the tool list and installing the agent skill are in [[mcp|AI Tools (MCP)]].

## Command-line sync (jw)

`jw` keeps pages as Markdown files in a folder on your computer, so you can edit them with any editor or script, review the changes in git, and send them back. It uses the REST API with an API token, so it can read and change only what you can.

Install it with [uv](https://docs.astral.sh/uv/). It needs Python 3.11+, and git for merging:

```bash
uv tool install "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli"
```

Point it at your wiki with two environment variables, then clone:

```bash
export JW_URL=https://wiki.example.com
export JW_TOKEN=jwk_xxxxxxxx      # a Read & write token
jw clone --subtree aB3xK9pQ docs  # one page and everything under it
cd docs
```

Without `--subtree` you get every page you can read. Each page becomes `<slug>.md`, with its title and parent in front matter, and `.jw/state.json` records each page's version at the last sync.

| Command | What it does |
|---------|--------------|
| `jw status` | Lists pages changed locally, changed on the server, or new |
| `jw diff [file]` | Shows your edits since the last sync |
| `jw pull` | Brings in edits made on the server and merges them with yours |
| `jw push` | Sends your edits. A page that changed on the server in the meantime is reported as a conflict and left alone |
| `jw push --allow-delete` | Also moves pages whose files you deleted to the trash |
| `jw open <file>` | Opens the page in the browser |

- To create a page, add a `.md` file with `title:` and `parent:` in its front matter. `jw push` creates it and renames the file after its slug.
- To move a page, change its `parent`. Order and public sharing are set in the web UI: `jw` shows them but does not push them.
- Images linked by a relative path, such as `![](img/flow.png)`, are uploaded on push.
- When both sides changed the same lines, `jw pull` writes `<<<<<<<` markers into the file. Keep what you want, remove the markers, then run `jw push`. While a conflict is left, `jw push` and `jw pull` exit with status 1, so scripts and CI stop there.
- Edits pushed with `jw` notify watchers and fire webhooks, like edits made in the browser.

### Docs in a git repository

Commit the workspace, `.jw/state.json` included, and docs can go through pull requests like code. After each merge, run `jw push` and commit the updated `state.json`. With GitHub Actions:

```yaml
on:
  push:
    branches: [main]
permissions:
  contents: write
concurrency: wiki-sync
jobs:
  push:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: astral-sh/setup-uv@v6
      - run: uvx --from "git+https://github.com/PttCodingMan/JustWiki#subdirectory=cli" jw push
        env:
          JW_URL: https://wiki.example.com
          JW_TOKEN: ${{ secrets.JW_TOKEN }}
      - run: |
          git config user.name "jw"
          git config user.email "jw@users.noreply.github.com"
          git add -A
          git diff --cached --quiet || (git commit -m "Record page versions after jw push" && git push)
```

If someone edited one of the pages in the browser after the last sync, the job fails on that page and pushes the rest. Run `jw pull` on your computer, commit the merge, and open another pull request.

The file format is described in `docs/sync-format.md` in the repository.

## This documentation and the online demo

This documentation lives only on the [online demo](https://codingman.cc/JustWiki/) and describes the latest release; it is not added to installed wikis. Its Markdown is in `backend/demo/guide/` in the repository. A new wiki starts with one letter per UI language (`backend/app/seed/welcome/`), an ordinary page your team can rewrite or delete.

The demo is the real frontend built in demo mode (`VITE_DEMO=true`): `backend/scripts/build_static_demo.py` boots a throwaway JustWiki, writes the letter and the documentation into it (the letter is the root, the documentation sits under it), and saves the response of every read API the UI calls as JSON. The frontend reads those files instead of a server, so it runs on a static host like GitHub Pages and redeploys on every push to main. The demo opens on the JustWiki Guide page.
