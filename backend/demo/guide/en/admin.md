# Admin Guide

This page is for whoever runs JustWiki. Installation and deployment are covered in [[install|Installation]]; this covers day-to-day administration once it's up.

Admins reach the following from **Admin** in the sidebar.

## Site Settings

| Setting | Meaning |
|---------|---------|
| Site name | Shown top left and in the browser tab |
| Home page | The page `/` opens, entered as the code in its address (`/page/<code>`). Left empty, `/` opens the welcome letter in the visitor's language, or the page list once that letter is deleted |
| Login title / subtitle | Text on the sign-in screen |
| Public footer text | Footer on anonymous public pages |
| Default language | The interface language for anyone who has not picked one in the language menu. Left on **Each visitor's browser language**, everyone gets their browser's language |
| Login session length | Days a sign-in stays valid (1–365); applies to new logins |
| Keep active users signed in | Extends the session on each visit |
| Max upload size | Per-file media limit (1–100 MB, default 20) |
| Minimum password length | Applied when creating users, resetting or changing passwords (8–128) |
| Require two-step verification | No one, admins, or everyone. Applies to password and LDAP sign-in; anyone required who hasn't set it up is sent to setup right after signing in. SSO relies on the identity provider's own checks. |

Leave a field blank to restore the built-in default. How people set up two-step verification: [[profile|Your Profile]].

## Users

- **+ Add User** — create a local account with a role (admin / editor / viewer; see [[permissions|Permissions & Accounts]])
- **Invite by email** — pre-create an account by email; it's matched when that person signs in with Google / GitHub / company SSO. No email is sent: you also get a one-time link to pass on, valid for 72 hours, on which they can set a password instead. **Setup link** on a user who hasn't signed in yet makes a new one and cancels the earlier links. No links are offered while LDAP is enabled
- **Deactivate** — signs the user out and blocks sign-in; their pages and history stay, and they can be reactivated
- **Delete** — frees the username and keeps the person's pages and authorship. Deleted accounts are listed under the "Deleted" tab, where **Restore** brings one back; if someone has taken the username since, you pick a new one
- **Confirm email** — shown when an account's email address isn't confirmed, for example because the person changed it in their own profile. SSO links a sign-in to an existing account by email only when that address is confirmed; addresses an admin sets, invites and LDAP accounts are confirmed already
- **Reset two-step** — for someone who lost both their phone and their recovery codes: removes their two-step verification and signs them out everywhere, so their next sign-in needs only the password; they can then set it up again in [[profile|Your Profile]]
- Resetting a password or deactivating an account signs that user out everywhere

## Groups

Create groups and add members, then grant a whole group access in page permissions. With LDAP, `LDAP_SYNC_GROUPS=true` syncs groups from the directory. A group that is the only entry in some page's permissions can't be deleted until those pages get other permissions: deleting it would leave them open to everyone.

## Templates

Add, edit and delete the site-wide page templates. The four that ship by default are listed in [[organize|Organizing Pages]].

## Library

- Every upload is listed with its size and the pages that use it; copy a Markdown snippet to reuse it elsewhere
- Tick **Show unused only** to list the files no page uses. Files marked **unused** are safe to delete; files still referenced by a page can't be deleted

## Webhooks

POST a JSON message to an external URL when pages change — Slack, Discord, automation tools and so on. Events you can subscribe to:

| Event | When |
|-------|------|
| `page.created` | A page is created |
| `page.updated` | A page is updated |
| `page.deleted` | A page is deleted |
| `page.review_due` | A page's review falls due |

Payload:

```json
{
  "event": "page.updated",
  "page": { "id": 12, "slug": "aB3xK9pQ", "title": "Release process", "version": 7, "updated_at": "..." },
  "actor": { "id": 3, "username": "alice" },
  "changes": { }
}
```

For safety, webhook URLs can't point at private-network or localhost addresses.

## Email

After you set up SMTP in `.env` (see the server settings reference below) and restart, the admin page shows an **Email** section:

- **Digest send time**: daily digests go out at this hour every day, weekly digests on Mondays at the same hour, in the server's `TZ` time zone
- **Send test email**: sends a message to the email in your own profile and shows the error if it fails

Digests are off by default; each person turns theirs on in **Profile**.

## Built-in Q&A

JustWiki can answer questions from its own pages with a language model you run yourself. It is meant for wikis that must work offline with a small local model; cloud AI tools such as Claude Code or Cursor read the wiki through [[mcp|MCP]] instead. It is off until you set it up, and a wiki without it shows no trace of it.

To turn it on, start a model server with an OpenAI-compatible API, for example llama.cpp's `llama-server -m model.gguf -c 8192 --port 8080`, set `ASK_BASE_URL=http://127.0.0.1:8080/v1` in `.env` and restart. An **Ask** entry then appears at the top of the sidebar.

- Each question is answered in one pass: JustWiki finds the passages that match the question among the pages the asker can read, and the model writes one answer from them. Nothing else on the wiki, and nothing outside it, reaches the model
- The answer carries numbered notes. Each note names the page and section a sentence rests on and opens that section
- When the pages hold no answer, the reply says so instead of guessing, and offers a search
- An answer is written by a model and can be wrong. Check the pages it cites before acting on it
- While the model server is not running, the Ask page says so and shows `ASK_START_HINT`; reading and search are unaffected
- Signed-out visitors can ask only when the wiki is open to visitors (`ANONYMOUS_READ=true`) and **Let visitors ask questions** is on in Site Settings. It is off by default, because every question keeps the model busy

Keep `ASK_CONTEXT_CHARS`, `ASK_HISTORY_CHARS` and the answer within the context length the model server was started with (`-c` above); a small model silently drops what does not fit.

## Backup & Restore

Downloading and restoring backups, scheduled backups, the backup taken before an upgrade, backing up to S3 or a git repository, and sync targets that push pages to mirror sites are all in [[backup|Backup & Restore]].

## Import from other tools

Admin → **Import from Markdown** brings in content from a Markdown folder, Obsidian, HackMD, Wiki.js and Notion. How to export from each source, what gets converted and how to keep Wiki.js's old URLs are in [[migrate|Moving from Other Tools]].

## Site export

**Export Static Site (.zip)** turns the whole wiki into a static HTML site you can unzip and read offline in a browser — good for archiving or handing over.

## Dashboard

**Dashboard** in the sidebar shows:

- storage: database, media and free disk space
- page and user counts
- the running version and whether a newer one exists (no outbound check by default; set `CHECK_UPDATES=true` in `.env` to query ghcr.io for the latest version)
- runtime and SQLite version

## Trash

Deleted pages are in **Trash**. The original author or an admin can restore them; only admins can delete permanently.

## Server settings reference

These live in the server's `.env` and take effect after a restart. This is the one place that explains every setting; [.env.example](https://github.com/PttCodingMan/JustWiki/blob/main/.env.example) has the same settings with comments, ready to copy.

**General**

| Variable | Meaning |
|----------|---------|
| `SECRET_KEY` | Session signing key, also used to encrypt two-step verification keys; **must be changed**. Changing it later stops existing authenticator codes from working, and people then sign in with a recovery code or ask an admin to reset it |
| `ADMIN_USER` / `ADMIN_PASS` | The first admin account, `admin` / `admin` by default; `ADMIN_PASS` **must be changed** |
| `PUBLIC_BASE_URL` | The address people open the wiki at, used for SSO redirects and links. The default `http://localhost:8000` suits the development server only; with Docker set it to the address you actually use, such as `http://localhost:3000` or `https://wiki.example.com` |
| `PUBLIC_BASE_URL_DOCKER` | Only with the repository's `docker-compose.yml`, which sets `PUBLIC_BASE_URL` from it; `http://localhost:3000` by default |
| `ALLOWED_ORIGINS` | Origins allowed to send writes, comma-separated; localhost only by default |
| `TRUST_PROXY` | Set to `true` behind a reverse proxy so sign-in rate limits see the visitor's real IP; `false` by default. Leave it off without a proxy, or clients can fake their IP |
| `TRUST_PROXY_HEADER` | Header the client IP is read from when `TRUST_PROXY` is on: `x-forwarded-for` (default) or `x-real-ip`. Only that header is read, so your proxy must overwrite or append to it |
| `TRUST_PROXY_HOPS` | How many trusted proxies sit in front of JustWiki when reading `X-Forwarded-For`; `1` by default. Raise it only when you chain proxies |
| `CSP_EXTRA_SCRIPT_SRC` | Extra script sources, space-separated `https://` hosts, for a script your proxy injects into pages; Cloudflare Web Analytics needs `https://static.cloudflareinsights.com` |
| `EXPOSE_API_DOCS` | Serve the API docs (`/docs`, `/redoc`) and `/openapi.json`; `true` by default, set to `false` on an exposed site that doesn't need them |
| `COOKIE_SECURE` | Force secure cookies; `false` by default and automatic with an https public URL |
| `HSTS_INCLUDE_SUBDOMAINS` | Over HTTPS, extend HSTS to every subdomain (browsers then refuse plain HTTP on them for a year); `false` by default, turn it on only if all subdomains serve valid HTTPS |
| `ANONYMOUS_READ` | Let signed-out visitors read the whole wiki; `false` by default |
| `CHECK_UPDATES` | Let the dashboard check ghcr.io for new versions; `false` by default, so an offline install never calls out |
| `UPDATE_CHECK_IMAGE` | The image whose tags the update check reads; `pttcodingman/justwiki` by default |
| `VIEW_DEDUP_MINUTES` | Repeat views of a page by the same person within this many minutes count once; `30` by default |
| `DATA_DIR` / `DB_PATH` / `MEDIA_DIR` | Where the data folder, database and media live. The Docker image sets them to `/app/data`; change them only when running from source |

What signed-out visitors can and can't do: [[permissions|Permissions & Accounts]].

**SSO (OIDC)**

| Variable | Meaning |
|----------|---------|
| `OIDC_ENABLED` | Turn SSO on |
| `OIDC_PROVIDERS` | Sign-in options to offer, e.g. `google,github,generic` |
| `OIDC_GOOGLE_CLIENT_ID` / `_SECRET` | Google OAuth client |
| `OIDC_GOOGLE_DISCOVERY` | Google's discovery URL; the default is Google's own and rarely needs changing |
| `OIDC_GITHUB_CLIENT_ID` / `_SECRET` | GitHub OAuth App |
| `OIDC_GENERIC_NAME` / `_CLIENT_ID` / `_CLIENT_SECRET` / `_DISCOVERY` | Any other OIDC provider (Keycloak, Authentik, Okta…) |
| `OIDC_ALLOW_SIGNUP` | Create accounts on first login (off by default: invited users only) |
| `OIDC_ALLOWED_EMAILS` / `OIDC_ALLOWED_EMAIL_DOMAINS` / `OIDC_REQUIRED_GROUPS` | Limit who can sign in |
| `OIDC_DEFAULT_ROLE` | Role for auto-created accounts, default `editor` |

Register `{public URL}/api/auth/oauth/{google|github|generic}/callback` as the redirect URI with your provider.

**LDAP / Active Directory**

| Variable | Meaning |
|----------|---------|
| `LDAP_ENABLED` | Turn LDAP sign-in on |
| `LDAP_SERVER` | Must be `ldaps://`; plain `ldap://` is refused |
| `LDAP_TLS_VERIFY` | Check the LDAP server's certificate; `true` by default. Turn it off only for a test server with a self-signed certificate |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | Service account used for lookups |
| `LDAP_USER_BASE` / `LDAP_USER_FILTER` | Where and how to find users |
| `LDAP_ATTR_EMAIL` / `LDAP_ATTR_DISPLAY_NAME` | Attribute mapping |
| `LDAP_DEFAULT_ROLE` | Role for accounts created on first LDAP sign-in, `editor` by default. Later sign-ins change the role only when group sync runs (`LDAP_SYNC_GROUPS` on and `LDAP_GROUP_BASE` set); otherwise the role set in JustWiki stays |
| `LDAP_SYNC_GROUPS` / `LDAP_GROUP_BASE` / `LDAP_GROUP_FILTER` | Group sync |
| `LDAP_ADMIN_GROUPS` | Members of these groups become admins |

:::info
With OIDC or LDAP enabled the site must be served over HTTPS (`COOKIE_SECURE=true` or an `https://` public URL), otherwise it refuses to start.
:::

**Email**

| Variable | Description |
|------|------|
| `SMTP_HOST` / `SMTP_PORT` | Mail server; without `SMTP_HOST` email is off entirely |
| `SMTP_USER` / `SMTP_PASSWORD` | Login, if the server needs one |
| `SMTP_FROM` | Sender address, defaults to `SMTP_USER` |
| `SMTP_TLS` | `starttls` (default, usually port 587), `ssl` (465) or `none` |
| `TZ` | Server time zone, e.g. `Europe/Berlin`; sets when digests go out |

**Built-in Q&A**

| Variable | Description |
|------|------|
| `ASK_BASE_URL` | Address of an OpenAI-compatible model server, e.g. `http://127.0.0.1:8080/v1`; empty (the default) keeps the feature off |
| `ASK_MODEL` / `ASK_API_KEY` | Model name and key, for servers that need them; `llama-server` ignores the name |
| `ASK_CONTEXT_CHARS` / `ASK_PASSAGE_CHARS` / `ASK_MAX_PASSAGES` | Page text per question: total characters (3000), longest passage (800) and number of passages (8) |
| `ASK_HISTORY_CHARS` | Characters of earlier questions and answers sent along (600); `0` sends none |
| `ASK_MAX_TOKENS` / `ASK_TEMPERATURE` | Longest answer in tokens (700) and sampling temperature (0.2) |
| `ASK_TIMEOUT_SECONDS` | How long to wait for the model's next piece of text (120) |
| `ASK_RATE_LIMIT_PER_MINUTE` | Questions per user, or per visitor address, each minute (10); `0` = no limit. Each also gets one answer at a time |
| `ASK_EXTRA_BODY` | JSON merged into the request to the model server, e.g. `{"chat_template_kwargs": {"enable_thinking": false}}` |
| `ASK_START_HINT` | Text the Ask page shows while the model server is not running: how to start it |

Anonymous reading is in [[permissions|Permissions & Accounts]]; connecting AI tools over MCP is in the [[mcp|AI Tools (MCP)]].
