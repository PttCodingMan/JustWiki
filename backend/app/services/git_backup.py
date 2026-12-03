"""Scheduled full backups pushed to a git remote.

Each run commits the whole wiki to the configured branch: the database as a
SQL text dump (so git stores and diffs it as text), the media files, a
readable Markdown copy of every page, and a stdlib-only restore.py that turns
a clone back into the .zip that Admin → Backup → Restore accepts.

A local bare repository under DATA_DIR holds the objects between runs. Blobs
are written straight from the media folder and a staging folder into it, so
media are never copied into a working tree. The branch's remote state is
fetched before every commit and becomes the parent, so pushes are
fast-forwards and the remote is the only history that matters.

The token never touches disk: it reaches git as an http.extraHeader through
GIT_CONFIG_* environment variables, the remote URL stays credential-free, and
the token's settings row is left out of the dump.
"""
import asyncio
import base64
import hashlib
import json
import logging
import os
import sqlite3
import subprocess
import tempfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit, urlunsplit

from app.config import settings
from app.database import get_db, request_db_context, write_transaction
from app.services import auto_backup, git_backup_restore

logger = logging.getLogger(__name__)

DEFAULT_BRANCH = "main"
DEFAULT_INTERVAL_HOURS = 24
INTERVAL_HOURS_RANGE = auto_backup.INTERVAL_HOURS_RANGE
# A full push of a large media folder over a slow link can take a while.
GIT_TIMEOUT_SECONDS = 1800
# GitHub and Gitea take any username with a token; GitLab wants the account
# name, which admins put in the URL (https://name@gitlab.com/...).
DEFAULT_USERNAME = "x-access-token"

TOKEN_KEY = "git_backup_token"
_KEYS = (
    "git_backup_enabled",
    "git_backup_remote",
    "git_backup_branch",
    TOKEN_KEY,
    "git_backup_interval_hours",
)

DUMP_NAME = git_backup_restore.DUMP_NAME
COMMIT_IDENTITY = ("JustWiki", "justwiki@localhost")
# The dump and media are bytes, not text: line-ending conversion on a
# Windows checkout would change page content inside the SQL strings.
GITATTRIBUTES = "* -text\n"
README = """# JustWiki backup

Full backup of a JustWiki site, pushed by JustWiki's git backup.

- `just-wiki.sql`: the whole database as SQL (pages, history, users,
  permissions, comments, settings). The git backup token is left out.
- `media/`: uploaded files.
- `pages/`: a readable Markdown copy of each page. Not used for restoring.

This repository contains password hashes, API token hashes and SSO secrets.
Keep it private.

## Restore

1. Clone this repository.
2. Run `python3 restore.py` in it. It writes `just-wiki-backup.zip`.
3. In JustWiki, open Admin → Backup → Restore and upload that file.
4. Enter the git backup token again in Admin → Backup → Git backup.
"""


class GitBackupError(Exception):
    pass


class GitBackupConfigError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class GitBackupBusy(Exception):
    pass


@dataclass(frozen=True)
class GitBackupConfig:
    enabled: bool
    remote: str
    branch: str
    token: str
    interval_hours: int

    @property
    def target_ref(self) -> str:
        """Local ref tracking this remote and branch; changing either starts
        a new one, so a new target never inherits another one's history."""
        digest = hashlib.sha256(f"{self.remote}\n{self.branch}".encode()).hexdigest()[:16]
        return f"refs/justwiki/{digest}"


_lock = asyncio.Lock()
_last_error: Optional[dict] = None
_last_failure_at: Optional[datetime] = None
# (target_ref, time): runs that found nothing to commit don't move the ref.
_last_success: Optional[tuple[str, datetime]] = None


def reset_state() -> None:
    global _lock, _last_error, _last_failure_at, _last_success
    _lock = asyncio.Lock()
    _last_error = None
    _last_failure_at = None
    _last_success = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def repo_dir() -> Path:
    return Path(settings.DATA_DIR).resolve() / "git-backup"


async def read_config() -> GitBackupConfig:
    db = await get_db()
    placeholders = ", ".join("?" for _ in _KEYS)
    rows = await db.execute_fetchall(
        f"SELECT key, value FROM site_settings WHERE key IN ({placeholders})", _KEYS
    )
    values = {r["key"]: r["value"] for r in rows}
    return GitBackupConfig(
        enabled=values.get("git_backup_enabled") == "1",
        remote=values.get("git_backup_remote", ""),
        branch=values.get("git_backup_branch") or DEFAULT_BRANCH,
        token=values.get(TOKEN_KEY, ""),
        interval_hours=auto_backup.clamp(
            values.get("git_backup_interval_hours"), DEFAULT_INTERVAL_HOURS, INTERVAL_HOURS_RANGE
        ),
    )


def _validate_remote(raw: str) -> str:
    url = raw.strip()
    if not url:
        return ""
    try:
        parts = urlsplit(url)
    except ValueError as exc:
        raise GitBackupConfigError("remote_invalid") from exc
    # Only smart HTTP: ssh needs keys we don't manage, and file:// or ext::
    # would let the setting reach into the server itself.
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.password is not None:
        raise GitBackupConfigError("remote_invalid")
    return url


def _validate_branch(raw: str) -> str:
    branch = raw.strip()
    if not branch or branch.startswith("-"):
        raise GitBackupConfigError("branch_invalid")
    result = subprocess.run(
        ["git", "check-ref-format", f"refs/heads/{branch}"], capture_output=True
    )
    if result.returncode != 0:
        raise GitBackupConfigError("branch_invalid")
    return branch


async def save_config(
    *,
    enabled: Optional[bool] = None,
    remote: Optional[str] = None,
    branch: Optional[str] = None,
    token: Optional[str] = None,
    interval_hours: Optional[int] = None,
) -> None:
    """Persist the given fields; raises GitBackupConfigError before saving
    anything. An empty token clears it; an omitted one is kept."""
    current = await read_config()
    updates: dict[str, Optional[str]] = {}
    if remote is not None:
        updates["git_backup_remote"] = _validate_remote(remote) or None
    if branch is not None:
        updates["git_backup_branch"] = await asyncio.to_thread(_validate_branch, branch)
    if token is not None:
        updates[TOKEN_KEY] = token.strip() or None
    if enabled is not None:
        updates["git_backup_enabled"] = "1" if enabled else "0"
    if interval_hours is not None:
        updates["git_backup_interval_hours"] = str(interval_hours)

    will_enable = enabled if enabled is not None else current.enabled
    will_remote = updates["git_backup_remote"] if "git_backup_remote" in updates else current.remote
    if will_enable and not will_remote:
        raise GitBackupConfigError("remote_required")

    db = await get_db()
    async with write_transaction(db):
        for key, value in updates.items():
            if value is None:
                await db.execute("DELETE FROM site_settings WHERE key = ?", (key,))
                continue
            await db.execute(
                """INSERT INTO site_settings (key, value, updated_at)
                   VALUES (?, ?, CURRENT_TIMESTAMP)
                   ON CONFLICT(key) DO UPDATE SET
                       value = excluded.value,
                       updated_at = CURRENT_TIMESTAMP""",
                (key, value),
            )


# ── git plumbing ─────────────────────────────────────────────────────────


def _clean_remote(remote: str) -> tuple[str, str]:
    """The remote without userinfo, and the username to send with the token."""
    parts = urlsplit(remote)
    netloc = parts.hostname or ""
    if ":" in netloc:
        netloc = f"[{netloc}]"
    if parts.port:
        netloc = f"{netloc}:{parts.port}"
    url = urlunsplit((parts.scheme, netloc, parts.path, parts.query, ""))
    return url, parts.username or DEFAULT_USERNAME


def _git_env(config: Optional[GitBackupConfig] = None) -> dict[str, str]:
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "LANG": "C",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_ALLOW_PROTOCOL": "http:https",
        "GIT_AUTHOR_NAME": COMMIT_IDENTITY[0],
        "GIT_AUTHOR_EMAIL": COMMIT_IDENTITY[1],
        "GIT_COMMITTER_NAME": COMMIT_IDENTITY[0],
        "GIT_COMMITTER_EMAIL": COMMIT_IDENTITY[1],
    }
    if config and config.token:
        _, username = _clean_remote(config.remote)
        basic = base64.b64encode(f"{username}:{config.token}".encode()).decode()
        env.update({
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": "http.extraHeader",
            "GIT_CONFIG_VALUE_0": f"Authorization: Basic {basic}",
        })
    return env


def _git(
    *args: str,
    env: dict[str, str],
    input: Optional[bytes] = None,
    secret: str = "",
) -> str:
    try:
        result = subprocess.run(
            ["git", "--git-dir", str(repo_dir()), *args],
            input=input,
            env=env,
            capture_output=True,
            timeout=GIT_TIMEOUT_SECONDS,
        )
    except FileNotFoundError as exc:
        raise GitBackupError("git is not installed on the server") from exc
    except subprocess.TimeoutExpired as exc:
        raise GitBackupError(f"git {args[0]} timed out") from exc
    if result.returncode != 0:
        message = result.stderr.decode(errors="replace").strip() or f"git {args[0]} failed"
        if secret:
            message = message.replace(secret, "***")
        raise GitBackupError(message)
    return result.stdout.decode().strip()


def _write_dump(snapshot: Path, dest: Path) -> None:
    conn = sqlite3.connect(str(snapshot))
    try:
        # Rebuilt from pages by init_db after a restore; FTS shadow tables
        # don't survive a plain SQL dump anyway.
        conn.execute("DROP TABLE IF EXISTS search_index")
        conn.execute("DELETE FROM site_settings WHERE key = ?", (TOKEN_KEY,))
        conn.commit()
        user_version = conn.execute("PRAGMA user_version").fetchone()[0]
        with open(dest, "w", encoding="utf-8", newline="") as out:
            for statement in conn.iterdump():
                out.write(statement + "\n")
            # iterdump leaves it out, and init_db reads it to skip backfills.
            out.write(f"PRAGMA user_version={user_version};\n")
    finally:
        conn.close()


def _page_markdown(page: sqlite3.Row, tags: list[str]) -> str:
    front = [f"title: {json.dumps(page['title'], ensure_ascii=False)}"]
    if page["parent_slug"]:
        front.append(f"parent: {page['parent_slug']}")
    if tags:
        front.append(f"tags: {json.dumps(tags, ensure_ascii=False)}")
    front.append(f"updated_at: {json.dumps(str(page['updated_at']))}")
    body = page["content_md"]
    if body and not body.endswith("\n"):
        body += "\n"
    return "---\n" + "\n".join(front) + "\n---\n\n" + body


def _write_pages(snapshot: Path, pages_dir: Path) -> list[Path]:
    conn = sqlite3.connect(str(snapshot))
    conn.row_factory = sqlite3.Row
    try:
        pages = conn.execute(
            """SELECT p.id, p.slug, p.title, p.content_md, p.updated_at,
                      parent.slug AS parent_slug
               FROM pages p LEFT JOIN pages parent ON parent.id = p.parent_id
               WHERE p.deleted_at IS NULL"""
        ).fetchall()
        tags: dict[int, list[str]] = {}
        for row in conn.execute(
            "SELECT pt.page_id, t.name FROM page_tags pt JOIN tags t ON t.id = pt.tag_id "
            "ORDER BY t.name"
        ):
            tags.setdefault(row["page_id"], []).append(row["name"])
    finally:
        conn.close()
    pages_dir.mkdir()
    written = []
    for page in pages:
        path = pages_dir / f"{page['slug']}.md"
        path.write_text(_page_markdown(page, tags.get(page["id"], [])), encoding="utf-8")
        written.append(path)
    return written


def _stage_files(staging: Path) -> list[tuple[str, Path]]:
    """Every file of the backup as (path in the repo, file on disk)."""
    snapshot = staging / "snapshot.db"
    auto_backup.snapshot_db(snapshot)
    content = staging / "content"
    content.mkdir()
    pages = _write_pages(snapshot, content / "pages")
    _write_dump(snapshot, content / DUMP_NAME)
    (content / "README.md").write_text(README, encoding="utf-8")
    (content / ".gitattributes").write_text(GITATTRIBUTES, encoding="utf-8")
    (content / "restore.py").write_bytes(Path(git_backup_restore.__file__).read_bytes())

    entries = [
        (name, content / name) for name in (DUMP_NAME, "README.md", ".gitattributes", "restore.py")
    ]
    entries += [(f"pages/{p.name}", p) for p in pages]
    media_dir = Path(settings.MEDIA_DIR)
    if media_dir.exists():
        for path in media_dir.iterdir():
            if path.is_file():
                if "\n" in path.name:
                    raise GitBackupError(f"Media file name not supported: {path.name!r}")
                entries.append((f"media/{path.name}", path))
    return entries


def _build_tree(staging: Path, env: dict[str, str]) -> str:
    entries = _stage_files(staging)
    paths = "\n".join(str(fs_path) for _, fs_path in entries) + "\n"
    shas = _git("hash-object", "-w", "--no-filters", "--stdin-paths", env=env, input=paths.encode()).split()
    index_info = "".join(
        f"100644 {sha}\t{repo_path}\0" for (repo_path, _), sha in zip(entries, shas)
    )
    index_env = {**env, "GIT_INDEX_FILE": str(staging / "index")}
    _git("update-index", "-z", "--add", "--index-info", env=index_env, input=index_info.encode())
    return _git("write-tree", env=index_env)


def _push_backup(config: GitBackupConfig) -> str:
    """Commit the wiki to the remote branch if it changed; returns the
    branch's commit afterwards."""
    repo = repo_dir()
    env = _git_env(config)
    secret = config.token
    if not (repo / "HEAD").exists():
        repo.parent.mkdir(parents=True, exist_ok=True)
        _git("init", "--bare", "-q", env=env)
    url, _ = _clean_remote(config.remote)
    branch_ref = f"refs/heads/{config.branch}"

    parent = None
    if _git("ls-remote", url, branch_ref, env=env, secret=secret):
        _git("fetch", "-q", "--no-tags", url, f"+{branch_ref}:{config.target_ref}", env=env, secret=secret)
        parent = _git("rev-parse", config.target_ref, env=env)

    with tempfile.TemporaryDirectory(dir=settings.DATA_DIR, prefix=".git-backup-staging-") as staging:
        tree = _build_tree(Path(staging), env)

    if parent and _git("rev-parse", f"{parent}^{{tree}}", env=env) == tree:
        return parent
    message = f"JustWiki backup {_now().strftime('%Y-%m-%d %H:%M:%S UTC')}"
    commit = _git("commit-tree", tree, *(["-p", parent] if parent else []), "-m", message, env=env)
    _git("push", "-q", url, f"{commit}:{branch_ref}", env=env, secret=secret)
    _git("update-ref", config.target_ref, commit, env=env)
    _git("gc", "--auto", "-q", env=env)
    return commit


def _last_pushed(config: GitBackupConfig) -> Optional[tuple[str, datetime]]:
    if not (repo_dir() / "HEAD").exists():
        return None
    try:
        out = _git("log", "-1", "--format=%H %cI", config.target_ref, "--", env=_git_env())
    except GitBackupError:
        return None
    commit, _, when = out.partition(" ")
    return commit, datetime.fromisoformat(when).astimezone(timezone.utc)


# ── runs and status ──────────────────────────────────────────────────────


async def run_backup() -> None:
    """Push one backup now. Raises GitBackupBusy if one is already running,
    GitBackupConfigError without a remote, or GitBackupError if it fails."""
    global _last_error, _last_failure_at, _last_success
    if _lock.locked():
        raise GitBackupBusy()
    async with _lock:
        config = await read_config()
        if not config.remote:
            raise GitBackupConfigError("remote_required")
        try:
            await asyncio.to_thread(_push_backup, config)
        except Exception as exc:
            now = _now()
            _last_failure_at = now
            _last_error = {"at": now.isoformat(), "message": str(exc) or type(exc).__name__}
            logger.error("Git backup to %s failed: %s", _clean_remote(config.remote)[0], _last_error["message"])
            raise
        _last_error = None
        _last_failure_at = None
        _last_success = (config.target_ref, _now())


def _last_success_at(
    config: GitBackupConfig, pushed: Optional[tuple[str, datetime]]
) -> Optional[datetime]:
    if _last_success and _last_success[0] == config.target_ref:
        return _last_success[1]
    # After a restart: when the last commit to this target was made.
    return pushed[1] if pushed else None


async def run_if_due() -> bool:
    """Push a backup if git backups are on and the interval has passed.
    Returns whether a backup ran."""
    config = await read_config()
    if not config.enabled or not config.remote:
        return False
    now = _now()
    if _last_failure_at is not None and now - _last_failure_at < auto_backup.RETRY_AFTER:
        return False
    last = _last_success_at(config, await asyncio.to_thread(_last_pushed, config))
    if last and now - last < timedelta(hours=config.interval_hours):
        return False
    try:
        await run_backup()
    except Exception:
        return False
    return True


async def status() -> dict:
    config = await read_config()
    pushed = await asyncio.to_thread(_last_pushed, config) if config.remote else None
    last_success = _last_success_at(config, pushed) if config.remote else None
    return {
        "enabled": config.enabled,
        "remote": config.remote,
        "branch": config.branch,
        "interval_hours": config.interval_hours,
        "token_set": bool(config.token),
        "warnings": ["insecure_remote"] if urlsplit(config.remote).scheme == "http" else [],
        "running": _lock.locked(),
        "last_success_at": last_success.isoformat() if last_success else None,
        "last_commit": pushed[0] if pushed else None,
        "error": _last_error,
    }


async def git_backup_loop() -> None:
    """Background task started from the app lifespan."""
    await asyncio.sleep(auto_backup.INITIAL_DELAY_SECONDS)
    while True:
        try:
            async with request_db_context():
                if await run_if_due():
                    logger.info("Git backup pushed")
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Git backup check failed")
        await asyncio.sleep(auto_backup.CHECK_INTERVAL_SECONDS)
