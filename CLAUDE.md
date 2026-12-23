# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

JustWiki is a lightweight, self-hosted wiki for individuals and the people they write with. Markdown-first, single SQLite file, no external dependencies. Backend is Python/FastAPI, frontend is React/Vite.

## Development Commands

```bash
make setup          # First-time: install deps (uv + npm), create .env from .env.example
make dev            # Start backend (port 8000) + frontend (port 5173) concurrently
make dev-backend    # Backend only: uvicorn with --reload on port 8000
make dev-frontend   # Frontend only: Vite dev server on port 5173
make build          # Build frontend for production (vite build)
make test           # Run all backend and frontend tests
make test-backend   # Run backend tests with pytest
make test-frontend  # Run frontend tests with vitest
make test-e2e       # Build the frontend and run the browser tests (Playwright), skipping the slow @full ones
make test-e2e-full  # Same plus the @full tests; run before every release
make bench-baseline # Stress-test the current commit into docs/bench/baselines/ (before a release)
make bench-smooth   # Smoothness benchmark (frontend/e2e/bench, headed system Chrome; see docs/bench/README.md)
make bench-compare BASE=… NEW=…  # Compare two benchmark results (docs/bench/compare.py)
make coverage       # Backend (pytest-cov) + frontend (vitest v8) coverage reports
make lint           # Run frontend linting
make backup         # Copy SQLite DB to backup/ with timestamp
```

Frontend linting: `cd frontend && npm run lint`
Backend tests location: `backend/tests/`
Frontend tests location: `frontend/src/**/*.test.{js,jsx}`
Browser tests location: `frontend/e2e/*.spec.js`, for layout, focus and redraws that jsdom can't check. They start the backend on a fresh database and serve the built `frontend/dist`. Run `npx playwright install chromium` once.
End-to-end API tests: `frontend/e2e/api/*.spec.js`, plain HTTP against the same server (helpers in `frontend/e2e/api.js`; each login gets its own `X-Forwarded-For`, so the login rate limit doesn't apply). Tests that change site-wide settings go in `frontend/e2e/global/`, which runs one test at a time after everything else and must put the setting back.

Single-test commands:
```bash
cd backend && source .venv/bin/activate && python -m pytest tests/test_foo.py::test_bar -v
cd frontend && npm test -- src/path/to/file.test.jsx
```

## Architecture

### Backend (`backend/app/`)

- **Framework**: FastAPI (async), aiosqlite for SQLite access (WAL mode)
- **Entry**: `main.py` — app creation, CORS, lifespan hooks, router mounting, origin-based CSRF middleware
- **Auth**: `auth.py` — issues and verifies credentials across three paths:
  - **Cookie session** (web UI): JWT in httpOnly `token` cookie, bcrypt passwords, rate-limited login. `auth.revoke_sessions` bumps `users.session_gen` and revokes the user's API tokens; JWTs carry the generation (`gen`) and the username they were minted for, and either mismatching rejects them (password change, admin reset, deactivation; the username check covers ids reused after a restore). Each JWT also carries a session id (`sid`), kept when `/me` renews the cookie; logout calls `auth.end_session`, which records the `sid` in `revoked_sessions` so every token of that browser session stops working while other devices stay signed in. JWTs without a `sid` are rejected. Duplicate `token` cookies are refused. The cookie only ever carries a JWT — `jwk_` API tokens are accepted from the `Authorization` header only
  - **Bearer API token** (`Authorization: Bearer jwk_…`): hashed SHA-256 on store, plaintext returned once at creation, revocable; managed via `routers/tokens.py`. `scope` is `read` or `write`; `get_current_user` rejects non-GET/HEAD/OPTIONS requests from `read` tokens. `root_page_id` (from `root_slug` on create, owner needs write on it) limits a token to a page subtree: `acl.resolve_page_permission` caps it at `read` outside the subtree, `acl.require_top_level_allowed` refuses top-level creates and moves, and `auth.api_token_role` makes an admin's limited token act as an editor, since many checks let admins straight through. Purging the root page revokes its tokens (no FK on purpose: `SET NULL` would lift the limit)
  - **Two-step verification (TOTP)**: `services/mfa.py` + `routers/mfa.py` (`/api/auth/mfa`, session-only — API tokens get 403). Secrets are Fernet-encrypted with a key derived (HKDF) from `SECRET_KEY` in `user_mfa`; `last_step` rejects a reused code; recovery codes live hashed in `mfa_recovery_codes` and are deleted when used. Password/LDAP login for an enrolled user returns `{mfa_required: true}` and an `mfa_pending` cookie holding a nonce for an in-memory challenge (5 min, 5 wrong codes, single worker); `POST /api/auth/login/mfa` issues the session. `mfa.verify_second_factor` (login step, disable, recovery-code regeneration) also counts wrong codes per account in memory: 10 within 15 minutes make it answer 429, even for a correct code, until the oldest ages out; a correct code clears them. Callers run it inside `write_transaction` so concurrent guesses are counted in order. Session JWTs carry `login` (`password`/`sso`); with the `mfa_enforcement` site setting (`off`/`admins`/`all`), a password session of a required user without MFA gets `mfa_enrollment_required` on `/me` and 403 `MFA enrollment required` from `get_current_user` everywhere except `/api/auth/mfa*` (`get_optional_user` treats it as a guest). SSO sessions and API tokens are never gated. Enabling, disabling or regenerating recovery codes calls `revoke_sessions` and re-issues the current cookie
  - **SSO**: OIDC (Google/GitHub/generic, PKCE, authlib state stored in signed session cookie) via `routers/oauth_router.py` + `services/oidc.py`; LDAP via `services/ldap_auth.py`; invitation-only mode gates first-time signup. SSO links to an existing account by email only when `users.email_trusted=1` (set by admin/invite/LDAP; a self-edited profile email clears it)
  - **Setup links**: `services/password_setup.py` — an invite (or `POST /api/users/{id}/setup-link`, admin) returns a one-time `setup_path` (`/setup-password#token=…`) for an unclaimed account (no password, no SSO/LDAP identity); `POST /api/auth/setup-password` sets the first password. The token is a JWT with its own audience and a key derived from SECRET_KEY, bound to the user's `session_gen`, which issuing a link bumps (so only the newest works), as do reset, deactivation and delete. Valid 72 h, single-use, and off while `LDAP_ENABLED`
  - **CSRF**: origin/referer check in `main.py` for mutating cookie-auth requests; Bearer-token and login/logout paths are exempt
  - **Startup / headers**: `main._check_security` + `_enforce_admin_password` refuse to boot an exposed instance (Docker image sets `RUNNING_IN_DOCKER`) with a default SECRET_KEY or admin password. `security_headers` middleware adds CSP (SPA HTML only), `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy: same-origin`, HSTS when cookies are secure (`includeSubDomains` only with `HSTS_INCLUDE_SUBDOMAINS=true`); `EXPOSE_API_DOCS=false` (`main.api_docs_urls`) stops serving `/docs`, `/redoc` and `/openapi.json` — new frontend features that load third-party scripts/frames/fonts must update `_CSP`
- **Config**: `config.py` — Pydantic Settings reading from `.env`
- **Schemas**: `schemas.py` — shared Pydantic request/response models
- **Database**: `database.py` — schema DDL and FTS5 search index setup; first-launch content is markdown in `app/seed/`: one letter per UI language (`seed/welcome/<lang>.md`, its photo in `seed/welcome/media/`, inserted by `app/welcome.py` as ordinary root pages on an empty wiki and never touched again; `welcome_page_slugs` in the site settings maps each language to its letter, and `/` opens the visitor's one when no home page is pinned) and default templates. The user documentation is not seeded: it lives only on the static demo (`backend/demo/guide/<lang>/`, tree in `backend/demo/guide.py`, the tour page as each language's root; the demo has no letter, and its build records the tours as `welcome_page_slugs`, so it opens on the visitor's tour and collapses the other languages' trees the way a wiki does with its letters). Migration 030 turned the read-only guide that earlier versions seeded into ordinary pages. Startup-time migrations live in `migrations/`, one `mNNN_<name>.py` module per migration listed in `migrations/__init__.py`, and record applied versions in the `schema_migrations` ledger so each migration runs once per DB
- **MCP**: `mcp_server.py` (the endpoint and the page tools), `mcp_media.py` (the media tools), `mcp_models.py` (what tools return) and `mcp_core.py` (the server object, `tool_scope`, `require_write_scope`) — MCP server at `/mcp` (Streamable HTTP, stateless, official `mcp` SDK). Accepts only `jwk_` API tokens; write tools also need the token's `write` scope; tools run as the token owner and must call the same services the routers use (ACL via `services/acl.py`), never their own queries. Tools open their own `request_db_context()` because stateless MCP requests run in the session manager's task group, not the HTTP request's task
- **Routers**: One file per domain — `pages.py`, `search.py`, `media.py`, `versions.py`, `tags.py`, `templates.py`, `users.py`, `comments.py`, `bookmarks.py`, `activity.py`, `backup.py`, `export.py`, `imports.py`, `auth_router.py`, `oauth_router.py`, `mfa.py`, `tokens.py`, `trash.py`, `notifications.py`, `watch.py`, `public.py`, `dashboard.py`, `acl.py`, `groups.py`, `reviews.py`, `thanks.py`, `digest.py`, `drafts.py`, `sync_targets.py`, `ask.py`
- **Services**: `search.py` (FTS5 indexing, CJK segmentation), `wikilink.py` (backlink tracking), `acl.py` (permission resolution — single source of truth, routers must use these helpers; `load_page_access` is `page_dep` for non-FastAPI callers), `page_queries.py` (ACL-filtered page reads, ancestor titles, version history and version diffs shared by the pages and versions routers and MCP tools), `page_writes.py` (page create/update/move/revert/delete — permission checks, optimistic lock, versioning, indexing, notifications — shared by the pages and versions routers and MCP tools), `page_tags.py` (page tag reads and writes and the readable tag list, shared by the tags router and MCP tools), `page_comments.py` (comment threads: list, create, edit, delete, resolve — shared by the comments router and MCP tools), `page_lint.py` (orphan pages and broken links over what the caller can read, for the MCP lint tools), `media_files.py` (upload validation and storage, and the per-file read check, shared by the media router and MCP tools), `media_ref.py` (tracks which pages reference each media file), `notifications.py` (fan-out to watchers on page events), `oidc.py` (OIDC client + provider config), `mfa.py` (TOTP secrets, code and recovery-code checks, enforcement), `ldap_auth.py` (LDAP bind + attribute mapping), `accounts.py` (username derivation + SSO/LDAP user provisioning shared with invites), `page_review.py` (periodic review status, verifying and the readable review list shared by the reviews router and MCP tools, + the hourly due-reminder loop started in the app lifespan), `page_thanks.py` (thanks summary: readers learn only whether they thanked, the page creator sees who did), `md_import.py` (pure Markdown/Obsidian/HackMD/Wiki.js → JustWiki conversion used by `routers/imports.py`; rewrites links to random slugs, plans media, never touches the DB), `html_to_md.py` (stdlib HTML → Markdown for imported WYSIWYG pages), `mailer.py` (SMTP sending from the `SMTP_*` settings), `page_presence.py` (in-memory "who is editing" with heartbeats and a TTL, relying on the single worker), `comment_events.py` (in-memory per-page signal that a page's comments changed, relying on the single worker; streams carry no content, clients re-read the ACL-checked list; `main.end_comment_streams_on_exit` ends open streams on SIGTERM/SIGINT because uvicorn otherwise waits for them on shutdown), `email_digest.py` (daily/weekly digests of unread notifications + the digest loop started in the app lifespan; signed unsubscribe tokens served by `routers/digest.py`), `auto_backup.py` (the backup `.zip` format shared with the manual download, scheduled backups to an admin-chosen folder with rotation, and the backup loop started in the app lifespan; its `backup_*` settings stay out of the public `site_settings` read), `git_remote.py` (pushing a tree of files to a git remote over smart HTTP with a token: a local bare repo, blobs hashed straight from disk, the remote branch fetched as the parent before each commit, the token only in `GIT_CONFIG_*` env vars; shared by the git backup and the sync targets), `sync_targets.py` + `sync_export.py` (sync targets: scheduled pushes of a page subtree or all public pages to a git repo for read-only mirrors, as `jw` page files from `justwiki_cli.page_file` plus referenced media, or with `format='static'` as the static site `static_publish.py` builds; pages under an ACL anchor are skipped; one tracking ref per target in `DATA_DIR/git-sync`; status kept in memory like the git backup), `blog.py` (blogs: below a page with `is_blog`, live pages without children are posts and pages with children are paths, not descending into nested blogs (`Structure`); the blog and its paths list the posts below them by `COALESCE(published_at, created_at)`, newest first, and prev/next run across the whole blog; post lists, prev/next and tag/year counts only count readable posts; the Atom feed only public ones, chosen like the static site), `page_redirect.py` (old paths and aliases in `page_redirects`: Wiki.js import paths and the per-page aliases managed through `/api/pages/{slug}/aliases` and the MCP alias tools; `redirects.py` answers them with a 301, to signed-out visitors only for public pages), `static_publish.py` (the public pages as a static website: picks the pages with `sync_export.select_pages`, turns links to unpublished pages into text (`app/static_site/links.py`) and runs `python -m app.static_site` in its own process, which boots JustWiki on a throwaway data dir holding only those pages and writes the frontend build, every read endpoint's response for the guest UI (`static-api/`), an HTML entry per page with SEO/Open Graph tags, `sitemap.xml` and `robots.txt` (`app/static_site/snapshot.py`, shared with `scripts/build_static_demo.py`). Blogs get their full post list (paged and filtered client-side by `lib/staticApi.js`) and feed, and aliases become redirect pages. The frontend switches to static mode at runtime from the entries' `<meta name="justwiki-static" content="<base path>">` (`frontend/src/lib/staticSite.js`, `lib/staticApi.js`), so the image's build serves both), `git_backup.py` (scheduled full backups pushed to a git remote with the `git` CLI: SQL dump of a DB snapshot minus the FTS index and the token row, media, a Markdown copy of each page, and `git_backup_restore.py` copied in as the repo's stdlib-only `restore.py`, which rebuilds the restorable `.zip`; objects live in a local bare repo under `DATA_DIR/git-backup`, the remote branch is fetched and used as the parent before each commit, and the token only reaches git through `GIT_CONFIG_*` env vars)
- **Built-in Q&A** (off unless `ASK_BASE_URL` is set; for offline use with a local model, cloud AI tools use MCP): `routers/ask.py` runs one fixed pass, with no tool calls. `services/ask_retrieval.py` turns the question into words, CJK character pairs and single characters (question words and particles removed), finds the readable pages containing them with LIKE, weights each term by how rare it is among those pages, cuts the best pages at their headings (`markdown_text.heading_sections`, chunks of at most `ASK_PASSAGE_CHARS`) and returns the best passages within `ASK_CONTEXT_CHARS`, or nothing when no passage shares a word, a pair or a rare character with the question. The MCP tool `find_passages` returns the same passages without a model, so it works with `ASK_BASE_URL` unset. `services/ask_prompt.py` puts them in numbered `<passage>` blocks inside the system message (page text cannot close a block; the question is the only content of the last user message), tells the model to cite `[n]`, quote steps as written and answer with the fixed sentence in `REFUSALS` when the passages don't hold the answer, and reads the cited numbers back. `services/ask_model.py` streams from the OpenAI-compatible `/chat/completions`. Heading anchors come from `markdown_text.heading_ids`, which must equal the viewer's `headingIdsRule` (`frontend/src/lib/markdown.js`); both are tested against `backend/tests/fixtures/ask/heading_anchors.json`. `heading_sections` strips and re-joins lines; for text that must match the stored page, such as the sections `read_page` and `get_page_outline` return over MCP, use `markdown_text.page_sections`, which slices it exactly. Guests may ask only with `ANONYMOUS_READ` and the `ask_allow_guests` site setting. Each caller gets one answer at a time and `ASK_RATE_LIMIT_PER_MINUTE` questions a minute (in memory, single worker). Tests use `backend/tests/fake_model_server.py`
- **Deps**: Python 3.11+, managed with `uv`

### Frontend (`frontend/src/`)

- **Framework**: React 19, Vite 8, Tailwind CSS 4
- **State**: Zustand stores in `store/` — one per domain (useAuth, usePages, useTags, useBookmarks, useTheme, useSearch, useActivity, useNotifications, usePermissions, useGroups, useAsk)
- **API client**: `api/client.js` — Axios instance with interceptors, 401 redirect to login
- **Routing**: React Router v7 in `App.jsx`, PrivateRoute wrapper for auth
- **Ask page**: `pages/Ask.jsx` + `pages/Ask.css` (lazy route `/ask`, offered only when `GET /api/ask/status` says `enabled`; the sidebar entry and the admin's visitor setting follow the same flag). `store/useAsk.js` keeps the questions and answers so they survive a visit to a cited page; `lib/askStream.js` reads the POST's Server-Sent Events from `fetch`; `lib/askAnswer.js` renders the answer through `lib/markdown.js`, removes anything that would load by itself (images, embeds) and turns `[n]` into footnote marks renumbered in reading order. Browser tests run against `backend/tests/fake_model_server.py`, started by `playwright.config.js`
- **Language**: `i18n.js` picks the visitor's own choice (`localStorage.lang`, written only by `chooseLanguage` from the language menu), else the site's `default_language` setting (applied by `useSettings` through `applySiteLanguage` before `loaded` releases the app, and kept in `localStorage['site-lang']` so the next visit starts in it), else the browser's language. The setting accepts `site_settings.UI_LANGUAGES`, which a backend test holds to `frontend/src/locales/*.json`
- **Keyboard shortcuts**: `hooks/useKeyboard.jsx` (Ctrl+E edit, Ctrl+K search, etc.)

### CLI (`cli/justwiki_cli/`)

`jw` is a separate Python package (`justwiki-cli`, depends only on httpx) that syncs pages with a folder of `<slug>.md` files: `clone`, `status`, `diff`, `pull`, `push`, `open`. It talks to the public REST API with a `jwk_` token and the server has no code for it; the folder format is specified in `docs/sync-format.md`. `.jw/state.json` records each page's version, title, parent and content hash at the last sync. Local files and server pages are each compared with that base: `push` sends its version as `base_version`, and `pull` merges content with `git merge-file`, reading the base content from the page history. The tests live in `backend/tests/test_cli_*.py` and drive `justwiki_cli.main.run` against the real app through `ASGITransport`, and the sync targets' exporter imports its page file format, so `backend/requirements.txt` installs the package (`-e ../cli`, and the Dockerfile copies `cli/`).

### Editor and Viewer (dual rendering paths)

These are separate systems with independent rendering logic — changes to one do not affect the other. **Always verify both when modifying markdown-related features.**

- **Editor**: `components/Editor/Editor.jsx` — Milkdown (ProseMirror-based) WYSIWYG editor with slash commands, wikilink autocomplete `[[page]]`, image paste upload, GFM support
- **Viewer**: `components/Viewer/MarkdownViewer.jsx` — Renders via `lib/markdown.js`. Sanitized with DOMPurify.
- **Markdown pipeline**: `lib/markdown.js` — Centralized markdown-it + GFM pipeline. Adds callout blocks (`:::info/warning/tip/danger`), wikilinks (`[[slug]]`, `[[slug|text]]`), transclusion (`![[slug]]`), KaTeX (`$...$`, `$$...$$`), Mermaid fences, image layout (`![alt](src){.wrap-left width=40% rotate=90 tilt=-3}`, whitelist in `lib/imageLayout.js`, mirrored by `backend/app/services/image_layout.py` for export and search snippets). Both the Viewer and any other rendering must go through this module.

### Database (SQLite, single file at `backend/data/just-wiki.db` in dev, `/app/data/just-wiki.db` in docker)

Key tables: `users`, `pages` (with `parent_id` hierarchy and `slug` URL), `page_versions`, `tags`, `page_tags`, `backlinks`, `templates`, `media`, `media_references`, `comments`, `bookmarks`, `page_thanks`, `activity_log`, `page_acl`, `groups`, `group_members`, `page_watchers`, `notifications`, `view_dedup`, `page_reviews`, `page_drafts` (one unsaved draft per user and page, private to its author; deleted with the page), `sync_targets` (git repos that a scope of pages is pushed to; the token never leaves the server or enters the git backup dump). FTS5 virtual table `search_index` for full-text search with CJK support.

Pages use **soft-delete** (`deleted_at` column) — `DELETE /api/pages/{slug}` sets `deleted_at` rather than removing the row, on the page and its whole subtree; the descendants get `deleted_with_id` = that page, so the trash lists, restores and purges the tree as one item (a member alone gets 409). Trash endpoints (`/api/trash`) handle list/restore/purge. Restore re-indexes FTS and re-parses backlinks.

Schema auto-migrates on startup — DDL lives in `database.py`, versioned migrations in `migrations/`, and the `schema_migrations` ledger records which versions have run. Migrations before v19 were removed: `OLDEST_UPGRADABLE` (18) is the oldest ledger version an existing database may have, and an older one (before 0.1.11) raises `DatabaseTooOld` at startup before anything is written. `POST /api/backup/restore` runs the same check on the uploaded database and answers 400 before replacing the live one. When dropping more old migrations, raise it to the last one dropped. When migrations are pending, startup first writes `just-wiki-before-<version>-<time>.zip` to the backup folder (`auto_backup.backup_before_migrations`, same format as the download, outside rotation) and refuses to start if that fails. `tests/test_upgrade_fixtures.py` boots a database written by every released version (`tests/fixtures/upgrade/<tag>/`) and checks content, history, permissions, comments, media, tokens and search survive; after tagging a release, add its fixture with `backend/.venv/bin/python backend/scripts/make_upgrade_fixture.py <tag>` and commit it. Also relevant: `api_tokens` (token_hash, prefix, expires_at, revoked_at, last_used, scope, root_page_id) backs personal API tokens; `user_mfa` and `mfa_recovery_codes` back two-step verification.

### Optimistic locking on page edits

`PUT /api/pages/{slug}` **requires a `base_version`** in the body whenever `content` or `title` changes. Without it the server returns **400** with `{"detail": {"error": "base_version_required", "current_version": …}}`. If it doesn't match the current `pages.version`, the server returns **409** with `{"detail": {"error": "conflict", "your_version": …, "current_version": …}}` so clients can resolve the conflict rather than silently clobbering a concurrent edit. New clients must send `base_version` — don't add a fallback.

### Wikilinks

Format: `[[slug]]` or `[[slug|display text]]`. Parsed on both backend (backlink tracking in `backlinks` table via `services/wikilink.py`, which also counts Markdown links to `/page/<slug>`, relative or on `PUBLIC_BASE_URL`) and frontend (navigation in viewer). Slugs are random 8-char alphanumeric IDs (`[A-Za-z0-9]`, case-sensitive; pages created before the switch keep their 8-char hex slug) assigned on creation (`services/page_slug.py`); the editor's `[[` autocomplete inserts `[[slug|title]]` so links stay readable. In a GFM table cell the pipe would split the row, so the label is written `[[slug\|title]]` there: the editor's serializer (`lib/markdown/plugins/wikilink.js`), `page_slug.rewrite_page_slugs` and the importer emit it on table rows (`markdown_text.on_table_row`), and every parser reads `\|` as the separator anywhere. Migration 014 converted legacy title-derived slugs and rewrote wikilinks / `/page/<slug>` links in stored content.

## API Structure

All endpoints under `/api/`. Vite dev server proxies `/api` to `localhost:8000`. Key routes:

- Pages CRUD: `/api/pages`, `/api/pages/{slug}`, `/api/pages/tree`, `/api/pages/graph` (content/title edits require `base_version`)
- Versions: `/api/pages/{slug}/versions`, `/api/pages/{slug}/diff?v1=&v2=`
- Permission check: `GET /api/pages/{slug}/my-permission` → `{permission: 'admin'|'write'|'read'|'none'}`
- Search: `/api/search?q=...&tag=...` (`q` or `tag` required; a tag alone lists every readable page with that tag)
- Media upload: `POST /api/media/upload` (20MB limit)
- Auth: `/api/auth/login`, `/api/auth/login/mfa` (second step), `/api/auth/me`, `/api/auth/setup-password` (first password from an admin-issued one-time link)
- Two-step verification: `GET /api/auth/mfa`, `POST /api/auth/mfa/setup|enable|disable|recovery-codes` (own account, session only); `DELETE /api/users/{id}/mfa` (admin reset)
- API tokens: `GET/POST/DELETE /api/auth/tokens` — personal Bearer tokens (plaintext returned only on create)
- SSO: `GET /api/auth/providers`, `GET /api/auth/oauth/{provider}/login`, `GET /api/auth/oauth/{provider}/callback`
- ACL: `/api/acl/pages/{page_id}` (GET/PUT page-level access rules)
- Groups: `/api/groups` (admin-only CRUD + membership)
- Trash: `/api/trash` (list/restore/purge soft-deleted pages)
- Watch: `GET/POST/DELETE /api/pages/{slug}/watch`
- Notifications: `/api/notifications` (list, mark-read)
- Public: `/api/public/pages/{slug}` (unauthenticated, rate-limited 60 req/min/IP)
- Dashboard: `GET /api/dashboard/stats` (admin only)
- Reviews: `PUT/DELETE /api/pages/{slug}/review`, `POST /api/pages/{slug}/review/verify` (write permission); `GET /api/reviews?scope=all|mine` (ACL-filtered list). Review status is also embedded as `review` in `GET /api/pages/{slug}`
- Sync targets: `GET/POST /api/sync-targets`, `PUT/DELETE /api/sync-targets/{id}`, `POST /api/sync-targets/{id}/run`, `POST /api/sync-targets/{id}/rebuild` (force-pushes a new root commit) (all admin; the token is write-only)
- Backup: `GET /api/backup` (download), `POST /api/backup/restore`, `GET/PUT /api/backup/auto` (scheduled backup settings + status + list), `POST /api/backup/auto/run`, `GET /api/backup/auto/files/{name}`, `GET/PUT /api/backup/git` (git backup settings + status; the token is write-only), `POST /api/backup/git/run` (all admin)
- Drafts: `GET/PUT/DELETE /api/pages/{slug}/draft` (the caller's own draft; write permission)
- Live comments: `GET /api/pages/{slug}/comments/events` (Server-Sent Events, read permission; `ready` once subscribed, `changed` after any comment create/edit/delete/resolve; access is re-checked before each `changed` and the stream ends once it is gone)
- Presence: `POST/DELETE /api/pages/{slug}/editing` (editor heartbeat / goodbye; write permission), `GET /api/pages/{slug}/editors` (who else is editing; read permission, no guests)
- Import: `POST /api/import` (admin; multipart `file` = .zip or .md, `source` = auto|markdown|obsidian|hackmd|wikijs, optional `parent_slug`) — returns a report with created pages and warnings
- Ask: `GET /api/ask/status` → `{enabled, available, start_hint}` (`enabled` false = don't offer the page; `available` = the model server answers now), `POST /api/ask` `{question, history?: [{role, content}]}` → Server-Sent Events: `delta` `{text}`, then `sources` `{cited, sources: [{n, slug, title, heading, anchor, url}]}` (only the passages the answer cites; `cited` false = the answer cited none, so all it was given are listed) and `done` `{refused}`, or `error` `{code: model_unavailable|model_timeout|model_error}`. 404 when not configured, 401 when the caller may not ask, 429 when limited
- Health: `GET /api/health`

## ACL / Permissions

Permission values: `admin > manage > write > read > none`. `manage` = `write` + deciding who can see the page: editing its ACL, toggling `is_public`, and moves that change which ACL anchor it inherits (`page_dep("manage")`, `has_permission(perm, level)` — never compare permission strings directly).

Resolution logic (in `services/acl.py` — routers must use these helpers, never roll their own):
- `admin` role bypasses all checks.
- Per-page ACL rows live in `page_acl (page_id, principal_type, principal_id, permission)` where principal is a user or group.
- To resolve: walk the `parent_id` chain, find the shallowest ancestor with any ACL row (the "anchor", `find_acl_anchor`), and take the most-permissive matching row. If no anchor exists, the page is open by default (write for editors, read for viewers) and its creator gets `manage` on it. Inside a restricted space only explicit `manage` grants count.
- `PUT /acl` refuses a change that would drop the caller's own `manage` (the ACL dialog pre-adds the current user as `manage` on a page's first rules); `DELETE /acl` (re-open the page) doesn't.
- Setting a page's first ACL rows (`PUT /acl`) and moves that change a page's anchor need `manage` on every page they re-scope: the page and its descendants down to those with rows of their own, trashed ones included (`acl.require_manage_on_rescoped_pages`, called inside the write transaction). Otherwise a creator's `manage` on one open page would decide who sees other people's pages beneath it.
- `viewer` role is capped at `read` even when ACL grants write or manage.
- An API token with a root page is capped at `read` outside that page's subtree (reads still follow the ACL).
- When `ANONYMOUS_READ=true` (env), unauthenticated requests get a synthetic guest user (`id=0`, `role=viewer`, `anonymous=True`) instead of 401. ACL still gates everything — guests can only read pages with no ACL anchor (the open-default set). All write/personal endpoints (bookmarks, comments POST, watch, profile, tokens) reject the guest via `auth.require_real_user`; admin endpoints reject via `require_admin`. `/api/auth/me` keeps returning 401 for unauthenticated requests so the frontend can distinguish guest from logged-in.
- Frontend: `usePermissions` store caches per-slug; seeded from `effective_permission` on page-view responses. Helper functions `canEdit` (write+), `canRead`, `canManageAcl` (manage+, also gates the public-sharing menu) are exported from the store file.

## Themes

Four built-in themes via CSS variables in `frontend/src/index.css`, persisted with Zustand store `useTheme.js`: Journal (default light) and Lamplight (default dark) are the notebook look; Plain and Plain dark keep the same inks without the handwritten display face and dot grid. `public/theme-init.js` applies the saved theme before the app loads and converts retired theme ids once.

## Deployment

Single Docker image (root `Dockerfile`): a Node stage builds the frontend, the Python stage copies `dist/` to `/app/static` and FastAPI serves it (`app/spa.py`, installed as the router's fallback so `/api` routes always win). No nginx. Request body size caps live in the app (`max_body_size` on `FastAPI(...)` in `main.py`, raised per-route for backup restore). `docker-compose.yml` runs one service on host port 3000 → container 8000 with the `./data` volume. uvicorn runs with `--timeout-graceful-shutdown` (also in `make dev-backend`) as a backstop for long-lived responses such as the comment streams. All config in `.env`.

## Development Workflow

Branches: `beta` is the integration branch and `main` holds the versions a person tried and promoted. Changes reach `beta` only through `plyline wait`, which runs the backend and frontend suites on the merge before moving `beta`. Each change gets a `feat/<topic>`, `fix/<topic>` or `docs/<topic>` branch, started and merged by the Plyline flow below. A person promotes a tried `beta` by opening a PR into `main` (`plyline deliver` lists what it brings); a GitHub ruleset accepts changes to `main` only through a PR with a green `tests-passed` check. CI (`.github/workflows/ci.yml`) runs the backend and frontend suites on every PR into `main`, and pushes to `beta` publish the `ghcr.io/pttcodingman/justwiki:beta` image (`main` publishes `latest`).

Standard loop for every task:

1. **Develop** — implement the change.
2. **Test** — `make test` (or relevant subset: `make test-backend` / `make test-frontend`). Must pass.
3. **Code review** — self-review the diff. If issues found, return to step 1.

Repeat until the review surfaces no further issues. Then merge with `plyline wait` as the Plyline flow says, and report done.

Frontend changes also require `make lint` before review.

<!-- plyline:start -->
## Plyline

If `git config plyline.check` prints anything in your clone, run `plyline rules` before you start a task and follow the rules it prints. If the `plyline` command is missing, tell the person who gave you the task. If `git config plyline.check` prints nothing, Plyline isn't set up in your clone: ignore this section.
<!-- plyline:end -->
