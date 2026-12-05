"""Publishing a tree of files to a git remote over smart HTTP with a token.

Shared by the git backup and the sync targets. A local bare repository holds
the objects between runs; files are hashed straight into it from wherever
they are on disk, so nothing is copied into a working tree. The branch's
remote state is fetched before every commit and becomes the parent, so
pushes are fast-forwards and the remote is the only history that matters.

The token never touches disk: it reaches git as an http.extraHeader through
GIT_CONFIG_* environment variables, and remote URLs stay credential-free.
"""
import base64
import hashlib
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import urlsplit, urlunsplit

# A full push of a large media folder over a slow link can take a while.
GIT_TIMEOUT_SECONDS = 1800
# GitHub and Gitea take any username with a token; GitLab wants the account
# name, which admins put in the URL (https://name@gitlab.com/...).
DEFAULT_USERNAME = "x-access-token"
COMMIT_IDENTITY = ("JustWiki", "justwiki@localhost")


class GitError(Exception):
    pass


class RemoteConfigError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def validate_remote(raw: str) -> str:
    """The remote URL to store, or '' for none."""
    url = raw.strip()
    if not url:
        return ""
    try:
        parts = urlsplit(url)
    except ValueError as exc:
        raise RemoteConfigError("remote_invalid") from exc
    # Only smart HTTP: ssh needs keys we don't manage, and file:// or ext::
    # would let the setting reach into the server itself.
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.password is not None:
        raise RemoteConfigError("remote_invalid")
    return url


def validate_branch(raw: str) -> str:
    branch = raw.strip()
    if not branch or branch.startswith("-"):
        raise RemoteConfigError("branch_invalid")
    result = subprocess.run(
        ["git", "check-ref-format", f"refs/heads/{branch}"], capture_output=True
    )
    if result.returncode != 0:
        raise RemoteConfigError("branch_invalid")
    return branch


def is_insecure(remote: str) -> bool:
    return urlsplit(remote).scheme == "http"


def clean_remote(remote: str) -> tuple[str, str]:
    """The remote without userinfo, and the username to send with the token."""
    parts = urlsplit(remote)
    netloc = parts.hostname or ""
    if ":" in netloc:
        netloc = f"[{netloc}]"
    if parts.port:
        netloc = f"{netloc}:{parts.port}"
    url = urlunsplit((parts.scheme, netloc, parts.path, parts.query, ""))
    return url, parts.username or DEFAULT_USERNAME


def tracking_ref(namespace: str, remote: str, branch: str) -> str:
    """Local ref tracking a remote and branch; changing either starts a new
    one, so a new target never inherits another one's history."""
    digest = hashlib.sha256(f"{remote}\n{branch}".encode()).hexdigest()[:16]
    return f"refs/{namespace}/{digest}"


def git_env(remote: str = "", token: str = "") -> dict[str, str]:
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
    if token:
        _, username = clean_remote(remote)
        basic = base64.b64encode(f"{username}:{token}".encode()).decode()
        env.update({
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": "http.extraHeader",
            "GIT_CONFIG_VALUE_0": f"Authorization: Basic {basic}",
        })
    return env


class LocalRepo:
    def __init__(self, path: Path):
        self.path = path

    def git(
        self,
        *args: str,
        env: dict[str, str],
        input: Optional[bytes] = None,
        secret: str = "",
    ) -> str:
        try:
            result = subprocess.run(
                ["git", "--git-dir", str(self.path), *args],
                input=input,
                env=env,
                capture_output=True,
                timeout=GIT_TIMEOUT_SECONDS,
            )
        except FileNotFoundError as exc:
            raise GitError("git is not installed on the server") from exc
        except subprocess.TimeoutExpired as exc:
            raise GitError(f"git {args[0]} timed out") from exc
        if result.returncode != 0:
            message = result.stderr.decode(errors="replace").strip() or f"git {args[0]} failed"
            if secret:
                message = message.replace(secret, "***")
            raise GitError(message)
        return result.stdout.decode().strip()

    def ensure(self) -> None:
        if not (self.path / "HEAD").exists():
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.git("init", "--bare", "-q", env=git_env())

    def write_tree(self, entries: list[tuple[str, Path]], scratch: Path) -> str:
        """Hash every (path in the repo, file on disk) into a tree; `scratch`
        is an empty folder for the temporary index."""
        env = git_env()
        for repo_path, _ in entries:
            if "\n" in repo_path:
                raise GitError(f"File name not supported: {repo_path!r}")
        paths = "\n".join(str(fs_path) for _, fs_path in entries) + "\n"
        shas = self.git("hash-object", "-w", "--no-filters", "--stdin-paths", env=env, input=paths.encode()).split()
        index_info = "".join(
            f"100644 {sha}\t{repo_path}\0" for (repo_path, _), sha in zip(entries, shas)
        )
        index_env = {**env, "GIT_INDEX_FILE": str(scratch / "index")}
        self.git("update-index", "-z", "--add", "--index-info", env=index_env, input=index_info.encode())
        return self.git("write-tree", env=index_env)

    def publish(
        self,
        tree: str,
        *,
        remote: str,
        branch: str,
        token: str,
        ref: str,
        message: str,
        replace_history: bool = False,
    ) -> str:
        """Commit `tree` to the remote branch if it differs from what is
        there; returns the branch's commit afterwards. `replace_history`
        force-pushes a new root commit instead, dropping everything before."""
        env = git_env(remote, token)
        url, _ = clean_remote(remote)
        branch_ref = f"refs/heads/{branch}"

        parent = None
        if not replace_history and self.git("ls-remote", url, branch_ref, env=env, secret=token):
            self.git("fetch", "-q", "--no-tags", url, f"+{branch_ref}:{ref}", env=env, secret=token)
            parent = self.git("rev-parse", ref, env=env)
            if self.git("rev-parse", f"{parent}^{{tree}}", env=env) == tree:
                return parent

        commit = self.git("commit-tree", tree, *(["-p", parent] if parent else []), "-m", message, env=env)
        refspec = f"{'+' if replace_history else ''}{commit}:{branch_ref}"
        self.git("push", "-q", url, refspec, env=env, secret=token)
        self.git("update-ref", ref, commit, env=env)
        self.git("gc", "--auto", "-q", env=env)
        return commit

    def last_commit(self, ref: str) -> Optional[tuple[str, datetime]]:
        if not (self.path / "HEAD").exists():
            return None
        try:
            out = self.git("log", "-1", "--format=%H %cI", ref, "--", env=git_env())
        except GitError:
            return None
        commit, _, when = out.partition(" ")
        return commit, datetime.fromisoformat(when).astimezone(timezone.utc)
