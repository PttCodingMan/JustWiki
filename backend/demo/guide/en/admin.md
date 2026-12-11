# Admin Guide

This page is for whoever runs JustWiki. Installation and deployment are covered in [[install|Installation]]; this covers day-to-day administration once it's up.

Admins reach the following from **Admin** in the sidebar.

## Site Settings

| Setting | Meaning |
|---------|---------|
| Site name | Shown top left and in the browser tab |
| Home page slug | The page `/` redirects to; empty shows the page list |
| Login title / subtitle | Text on the sign-in screen |
| Public footer text | Footer on anonymous public pages |
| Login session length | Days a sign-in stays valid (1–365); applies to new logins |
| Keep active users signed in | Extends the session on each visit |
| Max upload size | Per-file media limit (1–100 MB, default 20) |
| Minimum password length | Applied when creating users, resetting or changing passwords (8–128) |
| Require two-step verification | No one, admins, or everyone. Applies to password and LDAP sign-in; anyone required who hasn't set it up is sent to setup right after signing in. SSO relies on the identity provider's own checks |

Leave a field blank to restore the built-in default.

## Users

- **+ Add User** — create a local account with a role (admin / editor / viewer; see [[permissions|Permissions & Accounts]])
- **Invite by email** — pre-create an account by email; it's matched when that person signs in with Google / GitHub / company SSO. No email is sent: you also get a one-time link to pass on, valid for 72 hours, on which they can set a password instead. **Setup link** on a user who hasn't signed in yet makes a new one and cancels the earlier links. No links are offered while LDAP is enabled
- **Deactivate** — signs the user out and blocks sign-in; their pages and history stay, and they can be reactivated
- **Delete** — deleted accounts are listed under the "Deleted" tab
- **Reset two-step** — for someone who lost both their phone and their recovery codes: removes their two-step verification and signs them out everywhere, so their next sign-in needs only the password
- Resetting a password or deactivating an account signs that user out everywhere

## Groups

Create groups and add members, then grant a whole group access in page permissions. With LDAP, `LDAP_SYNC_GROUPS=true` syncs groups from the directory. A group that is the only entry in some page's permissions can't be deleted until those pages get other permissions: deleting it would leave them open to everyone.

## Templates

Add, edit and delete the site-wide page templates. Four ship by default: Meeting Notes, Tech Doc, Troubleshooting, ADR.

## Library

- **Images & Files** — every upload with its size and the pages that use it; copy a Markdown snippet to reuse it elsewhere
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

## Backup & Restore

**Scheduled backups**: by default JustWiki backs up every 24 hours and keeps the latest 7, in `data/backups/`. They are the same `.zip` as **Download Backup**, so any of them can be restored. Under Admin → Backup & Restore you can:

- Turn scheduled backups on or off and change the interval and how many to keep
- Change the backup folder (an absolute path on the server); it is checked for write access before saving
- Click **Back up now** for an immediate backup, or download any backup from the list

When there are more backups than it keeps, JustWiki deletes only files it named itself (`just-wiki-backup-….zip`); anything else in the folder is left alone.

**Pre-upgrade backup**: when a new version starts and has database migrations to run, it first writes `just-wiki-before-<new version>-<time>.zip` to the backup folder, then migrates. Rotation never deletes this file. If it can't be written, nothing is migrated and the server doesn't start; the log says why and what to do. To go back to the previous version, switch the image back and restore from this backup (steps under "Upgrading" in [[install|Installation]]).

:::tip
A backup on the same disk as the database is lost with it if the disk fails, and the admin page says so. Mount another disk or a NAS into the container and point the backup folder at it:

```yaml
services:
  justwiki:
    volumes:
      - ./data:/app/data
      - /mnt/nas/justwiki-backups:/backups
```

After recreating the container, set the backup folder to `/backups` on the admin page. The admin page also warns when the folder is not on a mounted volume, because such a folder disappears when the container is recreated.
:::

**Back up to S3, MinIO or FTP**: mount the bucket or FTP server as a folder on the server with [rclone](https://rclone.org/), then point the backup folder at it. JustWiki needs nothing else. rclone also covers SFTP, WebDAV and many other services.

1. Create a remote with `rclone config`, for example an S3 remote named `minio`.
2. Mount it, always with `--vfs-cache-mode writes`:

   ```bash
   rclone mount minio:justwiki-backups /mnt/justwiki-backups \
     --vfs-cache-mode writes --allow-other --daemon
   ```

3. With Docker, mount `/mnt/justwiki-backups` into the container as shown above, then set the backup folder to `/backups` in the admin page.

:::warning
- Without `--vfs-cache-mode writes`, backups fail with "disk I/O error": writing a backup needs to write back and forth within a file, which rclone doesn't support by default.
- rclone uploads a finished backup in the background a few seconds later. Don't unmount or stop rclone during that time: the copy in the bucket is still complete, but this machine may later read an empty cached file, so downloads and restores fail. If that happens, unmount, delete rclone's cache folders (`~/.cache/rclone/vfs` and `~/.cache/rclone/vfsMeta` by default) and mount again.
- Docker runs as root, so mount with `--allow-other` (needs `user_allow_other` in `/etc/fuse.conf`) or as root, or the container sees an empty folder. Mount before starting the container.
:::

**Git backup**: pushes the whole site to a git repository on a schedule, so a copy lives on another machine. Under Admin → Backup & Restore → Git backup, enter the repository's HTTPS address, a branch and an access token that can push to it. A commit is added only when something changed. The repository holds:

- `just-wiki.sql`: the whole database as SQL text: pages, history, accounts, permissions, comments and settings
- `media/`: every media file
- `pages/`: each page as Markdown, readable straight on GitHub or Gitea; not used for restoring

:::warning
The repository contains password hashes, API token hashes, SSO secrets and two-step verification keys (encrypted with `SECRET_KEY`), so **keep it private**. The git backup's own access token is never written into it.
:::

To restore from git: clone the repository and run `python3 restore.py` in it, which writes `just-wiki-backup.zip`. Upload that file with "Restore from the web UI" below, then enter the access token again under Git backup, and each sync target's token under Sync targets. Restoring onto a server with a different `SECRET_KEY` stops everyone's authenticator codes from working: people sign in with a recovery code, or an admin resets their two-step verification.

**Sync targets**: push part of the wiki to git repositories on a schedule, for read-only mirror sites to read from. Under Admin → Backup & Restore → Sync targets, add a target and choose which pages it pushes: one page and the pages under it, or all public pages. Then enter the repository's HTTPS address, a branch and an access token. Each target pushes to its own repository and branch, and adds a commit only when something changed. The repository holds:

- `<slug>.md`: one file per page, in the same format as the `jw` command-line client: title, parent and order in front matter, then the page's Markdown
- `media/`: only the files those pages use
- `justwiki-sync.json`: the format version and which pages the target covers

Pages with their own permissions are never pushed, and neither are the pages under them; the target lists them so you can see what was left out. Accounts, permissions, comments and history stay on this site.

:::warning
Anything pushed stays in the repository's history. If a page should not have gone out, for example one that was public and is now restricted, use **Rebuild history** on the target: the branch is replaced by a single commit with what is pushed now. Clones and forks made earlier keep the old content.
:::

**Back up from the web UI**: Admin → Backup & Restore → **Download Backup** gives you a `.zip` with the database and every media file.

**Restore from the web UI**: upload a backup `.zip`. This **replaces all current data**.

**Back up on the server**: everything lives in the `data/` directory (`just-wiki.db` plus `media/`); copying that directory is a complete backup. When running from source, `make backup` copies the database into `backup/` with a timestamp.

:::warning
JustWiki uses SQLite in WAL mode. When copying the database file on the server, stop the service first or copy `just-wiki.db-wal` along with it. **Download Backup** in the UI handles this for you.
:::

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

These live in the server's `.env` and take effect after a restart. The full annotated list is [.env.example](https://github.com/PttCodingMan/JustWiki/blob/main/.env.example).

**General**

| Variable | Meaning |
|----------|---------|
| `SECRET_KEY` | Session signing key, also used to encrypt two-step verification keys; **must be changed**. Changing it later stops existing authenticator codes from working, and people then sign in with a recovery code or ask an admin to reset it |
| `ADMIN_USER` / `ADMIN_PASS` | The first admin account, `admin` / `admin` by default; `ADMIN_PASS` **must be changed** |
| `PUBLIC_BASE_URL` | The public URL, `http://localhost:3000` by default |
| `ALLOWED_ORIGINS` | Origins allowed to send writes, comma-separated; localhost only by default |
| `TRUST_PROXY` | Set to `true` behind a reverse proxy; `false` by default |
| `TRUST_PROXY_HEADER` | Header the client IP is read from when `TRUST_PROXY` is on: `x-forwarded-for` (default) or `x-real-ip`. Only that header is read, so your proxy must overwrite or append to it |
| `CSP_EXTRA_SCRIPT_SRC` | Extra script sources, space-separated `https://` hosts, for a script your proxy injects into pages; Cloudflare Web Analytics needs `https://static.cloudflareinsights.com` |
| `EXPOSE_API_DOCS` | Serve the API docs (`/docs`, `/redoc`) and `/openapi.json`; `true` by default, set to `false` on an exposed site that doesn't need them |
| `COOKIE_SECURE` | Force secure cookies; `false` by default and automatic with an https public URL |
| `HSTS_INCLUDE_SUBDOMAINS` | Over HTTPS, extend HSTS to every subdomain (browsers then refuse plain HTTP on them for a year); `false` by default, turn it on only if all subdomains serve valid HTTPS |
| `ANONYMOUS_READ` | Let signed-out visitors read the whole wiki; `false` by default |
| `CHECK_UPDATES` | Let the dashboard check ghcr.io for new versions; `false` by default |

**SSO (OIDC)**

| Variable | Meaning |
|----------|---------|
| `OIDC_ENABLED` | Turn SSO on |
| `OIDC_PROVIDERS` | Sign-in options to offer, e.g. `google,github,generic` |
| `OIDC_GOOGLE_CLIENT_ID` / `_SECRET` | Google OAuth client |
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
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | Service account used for lookups |
| `LDAP_USER_BASE` / `LDAP_USER_FILTER` | Where and how to find users |
| `LDAP_ATTR_EMAIL` / `LDAP_ATTR_DISPLAY_NAME` | Attribute mapping |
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

Anonymous reading is in [[permissions|Permissions & Accounts]]; connecting AI tools over MCP is in the [[mcp|AI Tools (MCP)]].
