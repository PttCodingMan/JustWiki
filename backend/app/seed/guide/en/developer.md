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
│   │   └── seed/       # first-launch guide (guide/) and default templates, as Markdown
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

Everything the UI does goes through the same REST API. Interactive API docs are served by your own instance at `https://your-host/docs`.

### API tokens

Create a personal token (starting with `jwk_`) under **Profile → API Tokens**, with an expiry in days or none. The token is shown in full only once, carries your own permissions, and should be revoked when no longer needed. Viewer accounts can't create tokens.

Choose **Read & write** or **Read only** when creating it. A read-only token can only make reads such as `GET`; any change returns **403**. When an AI tool only needs to look things up, give it a read-only token.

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
{ "error": "base_version_stale", "your_version": 7, "current_version": 8 }
```

Re-read the latest content, merge, and send again. Omitting `base_version` returns `base_version_required`.

## MCP

JustWiki serves [MCP](https://modelcontextprotocol.io/) (Streamable HTTP) at `/mcp`, so AI tools such as Claude Code or Cursor can search and read the wiki directly. It authenticates with the API tokens above; tools run as the token's owner and only see pages that user can read.

With Claude Code:

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

For other clients, set the MCP server URL to `https://wiki.example.com/mcp` and add the same `Authorization` header. Only clients that can send a custom header are supported for now; OAuth sign-in is not.

Tools:

| Tool | What it does |
|------|--------------|
| `search_pages` | Full-text search; returns pages with a matching snippet |
| `read_page` | A page's Markdown content and version number |
| `list_child_pages` | A page's children; without a slug, the top-level pages |
| `get_backlinks` | Pages that link to a page |
| `create_page` | Create a page, optionally under a parent |
| `update_page` | Replace a page's title or its whole content |
| `edit_page` | Replace one unique piece of text in a page |

The three write tools need a read & write token. `update_page` and `edit_page` take the `base_version` you read and are rejected if the page changed since, the same optimistic lock as the REST API. Every change is kept in the page history and notifies watchers as usual.

Reading a page through MCP does not count as a view.

The repository's `skills/justwiki/` is an agent skill that teaches Claude Code how to use these tools well (linking, safe edits, REST fallbacks for tags, delete and revert). Copy it to `~/.claude/skills/` to enable it.

## This guide and the online demo

This guide ships with JustWiki: a new wiki gets one guide tree per UI language, from the Markdown in `backend/app/seed/guide/` in the repository. When you no longer need one, delete that language's guide home page and the whole tree moves to the trash with it.

The [online demo](https://codingman.cc/JustWiki/) shows the same guide. It is the real frontend built in demo mode (`VITE_DEMO=true`): `backend/scripts/build_static_demo.py` boots a throwaway JustWiki, writes the guide into it, and saves the response of every read API the UI calls as JSON. The frontend reads those files instead of a server, so it runs on a static host like GitHub Pages and redeploys on every push to main.
