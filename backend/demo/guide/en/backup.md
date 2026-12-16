# Backup & Restore

Everything JustWiki stores is in the `data` folder: the SQLite database and the media files (see "Data and backups" in [[install|Installation]]). Admins find the options below under **Admin → Backup & Restore**.

## Reading your data without JustWiki

You can read everything JustWiki stores without running JustWiki, and take all of it with you if you switch tools:

- **The database**: `just-wiki.db` is an ordinary SQLite file. Open it with the `sqlite3` command or DB Browser for SQLite; each page's Markdown is in the `content_md` column of the `pages` table. While the server is running, open the copy inside a **Download Backup** `.zip` instead of the live file.
- **One Markdown file per page**: the `pages/` folder of a Git backup (below) holds every page, with its title, parent, tags and last update at the top of the file. For only some pages, `jw clone` pulls them into a folder (see "Command-line sync (jw)" in [[developer|Developer Guide]]), and **Download .md** on a page saves that page (see "Exporting a page" in [[browse|Search & Browse]]).
- **Who changed what**: every save keeps a version, and you can compare any two (see "Version history" in [[collaboration|Collaboration]]). **Recent Changes** in the sidebar lists who created, updated or deleted which page and when. In a Git backup repository, comparing two commits shows which lines of each page changed between those backups.
- **Moving elsewhere**: `just-wiki.sql` in a Git backup is the whole database as SQL text, old versions, comments and permissions included. The `restore.py` next to it uses only the Python standard library and turns it back into a `.zip` with the SQLite database and media files, without installing JustWiki.

## From the web UI

**Download Backup** gives you a `.zip` with the database and every media file.

**Restore** uploads a backup `.zip`. This **replaces all current data**.

Before a large change such as an import, download a backup first so you can go back.

## On the server

Copying the `data` folder is a complete backup. When running from source, `make backup` copies the database into `backup/` with a timestamp.

:::warning
JustWiki uses SQLite in WAL mode. When copying the database file on the server, stop the service first or copy `just-wiki.db-wal` along with it. **Download Backup** in the UI handles this for you.
:::

To move to a new machine, put `.env`, `docker-compose.yml` and the `data` folder there and start it.

## Scheduled backups

By default JustWiki backs up every 24 hours and keeps the latest 7, in `data/backups/`. They are the same `.zip` as **Download Backup**, so any of them can be restored. You can:

- Turn scheduled backups on or off and change the interval and how many to keep
- Change the backup folder (an absolute path on the server); it is checked for write access before saving
- Click **Back up now** for an immediate backup, or download any backup from the list

When there are more backups than it keeps, JustWiki deletes only files it named itself (`just-wiki-backup-….zip`); anything else in the folder is left alone.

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

## Pre-upgrade backup

When a new version starts and has database migrations to run, it first writes `just-wiki-before-<new version>-<time>.zip` to the backup folder, then migrates. Rotation never deletes this file. If it can't be written, nothing is migrated and the server doesn't start; the log says why and what to do. To go back to the previous version, switch the image back and restore from this backup (steps under "Upgrading" in [[install|Installation]]).

## Backing up to S3, MinIO or FTP

Mount the bucket or FTP server as a folder on the server with [rclone](https://rclone.org/), then point the backup folder at it. JustWiki needs nothing else. rclone also covers SFTP, WebDAV and many other services.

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

## Git backup

Pushes the whole site to a git repository on a schedule, so a copy lives on another machine. Under **Git backup**, enter the repository's HTTPS address, a branch and an access token that can push to it. A commit is added only when something changed. The repository holds:

- `just-wiki.sql`: the whole database as SQL text: pages, history, accounts, permissions, comments and settings
- `media/`: every media file
- `pages/`: each page as Markdown, readable straight on GitHub or Gitea; not used for restoring

:::warning
The repository contains password hashes, API token hashes, SSO secrets and two-step verification keys (encrypted with `SECRET_KEY`), so **keep it private**. The git backup's own access token is never written into it.
:::

To restore from git: clone the repository and run `python3 restore.py` in it, which writes `just-wiki-backup.zip`. Upload that file with **Restore**, then enter the access token again under Git backup, and each sync target's token under Sync targets. Restoring onto a server with a different `SECRET_KEY` stops everyone's authenticator codes from working (see `SECRET_KEY` in [[admin|Admin Guide]]).

## Sync targets

Push part of the wiki to git repositories on a schedule, for read-only mirror sites to read from. Under **Sync targets**, add a target and choose which pages it pushes: one page and the pages under it, or all public pages. Then enter the repository's HTTPS address, a branch and an access token. Each target pushes to its own repository and branch, and adds a commit only when something changed.

The repository holds one Markdown file per page, in the same format as the `jw` command-line client, plus the media files those pages use; the format is described in [docs/sync-format.md](https://github.com/PttCodingMan/JustWiki/blob/main/docs/sync-format.md). Pages with their own permissions are never pushed, and neither are the pages under them; the target lists them so you can see what was left out. Accounts, permissions, comments and history stay on this site.

A target can also build a static website from the public pages instead of page files; see [[static-site|Publishing a Static Site]].

:::warning
Anything pushed stays in the repository's history. If a page should not have gone out, for example one that was public and is now restricted, use **Rebuild history** on the target: the branch is replaced by a single commit with what is pushed now. Clones and forks made earlier keep the old content.
:::
