"""Shared by the Plyline scripts: running gh and git, settings, and judging CI runs."""
import functools
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import NamedTuple

VERSION = "0.5.0"

REPO = "repos/{owner}/{repo}/"  # gh fills in the placeholders from the current repo

# GitHub's workflow run results, and after them GitLab's pipeline statuses
RED = ("failure", "timed_out", "startup_failure", "failed")
RUNNING = ("queued", "in_progress", "requested", "waiting", "pending",
           "created", "preparing", "waiting_for_resource", "running", "scheduled")

# GitHub's answer to every ruleset call in a private repo on GitHub Free
PLAN_ERROR = "Upgrade to GitHub Pro or make this repository public"
PLAN_HINT = ("Plyline needs GitHub rulesets, and private repos get them only on GitHub Pro or higher. "
             "Make the repo public or upgrade the plan; running this again won't help.")


class CommandFailed(Exception):
    pass


class Result(NamedTuple):
    code: int
    out: str
    err: str

    @property
    def ok(self):
        return self.code == 0


def _spawn(args, stdin, capture_stderr, timeout=None):
    r = subprocess.run(args, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE if capture_stderr else None,
                       timeout=timeout)
    return r.returncode, r.stdout, r.stderr or b""


def execute(*args, stdin=None, quiet=False, timeout=None):
    """Runs a command without stopping on failure. quiet keeps its stderr in the result instead of showing it.
    A command still running after timeout seconds is stopped and counts as failed."""
    try:
        # Decoded by hand: text mode would use the Windows code page and turn \r\n into \n
        code, out, err = _spawn(list(args), None if stdin is None else stdin.encode("utf-8"), quiet, timeout)
    except subprocess.TimeoutExpired:
        return Result(-1, "", f"timed out after {timeout}s")
    return Result(code, out.decode("utf-8"), err.decode("utf-8", "replace"))


def run(*args, stdin=None):
    """Runs a command and returns its stdout; its stderr goes to ours"""
    result = execute(*args, stdin=stdin)
    if not result.ok:
        raise CommandFailed(f"{' '.join(args[:3])} exited with {result.code}")
    return result.out


def api(path, *args, stdin=None):
    """Calls the GitHub REST API for the current repo and returns the parsed JSON, or None for an empty reply"""
    result = execute("gh", "api", REPO + path, *args, stdin=stdin, quiet=True)
    if not result.ok:
        sys.stderr.write(result.err)
        if PLAN_ERROR in result.err:
            print(PLAN_HINT, file=sys.stderr)
        raise CommandFailed(f"gh api {path} exited with {result.code}")
    return json.loads(result.out) if result.out.strip() else None


def repo():
    """The current repo as the REST API describes it, with the caller's permissions"""
    return json.loads(run("gh", "api", REPO.rstrip("/")))


def setting(name, default):
    return os.environ.get(name) or default


def parse_time(text):
    """Seconds since the epoch for a timestamp such as GitHub's 2026-12-15T06:00:00Z or GitLab's 2026-12-15T06:00:00.000Z"""
    # Python 3.9's fromisoformat doesn't take Z
    text = re.sub(r"Z$", "+00:00", text)
    # and before 3.11 it takes a fraction of 3 or 6 digits only
    text = re.sub(r"\.([0-9]+)", lambda m: "." + m[1][:6].ljust(6, "0"), text)
    return datetime.fromisoformat(text).astimezone(timezone.utc).timestamp()


def forge_of(url):
    """github or gitlab for a git remote URL; GitLab when the host's name says so"""
    host = re.match(r"(?:[a-z+]+://)?(?:[^@/]+@)?([^/:]+)", url)
    return "gitlab" if host and "gitlab" in host[1].lower() else "github"


@functools.lru_cache(maxsize=None)
def forge():
    """github or gitlab: $FORGE, or else what origin's URL tells"""
    name = setting("FORGE", "")
    if not name:
        return forge_of(run("git", "remote", "get-url", "origin").strip())
    if name not in ("github", "gitlab"):
        print("FORGE must be github or gitlab", file=sys.stderr)
        raise CommandFailed("FORGE")
    return name


def run_kind(workflow_run):
    """green, red or running; None for a run that tested nothing, such as a cancelled or skipped one"""
    result = workflow_run.get("conclusion") or workflow_run.get("status")
    if result == "success":
        return "green"
    if result in RED:
        return "red"
    if result in RUNNING:
        return "running"
    return None


def base_runs(base, workflow, count):
    """The latest push runs of the workflow on the integration branch, newest first"""
    return api(f"actions/workflows/{workflow}/runs?branch={base}&event=push&per_page={count}")["workflow_runs"]


def body_line(body, key):
    """The value of the "<key>: " line in a PR body, or None"""
    for line in (body or "").split("\n"):
        if line.startswith(f"{key}: "):
            return line[len(key) + 2:].removesuffix("\r")
    return None


# Someone who never heard of Plyline learns from this last line of a body what it is and what happens next
OPENED_WITH = "Opened with [Plyline](https://github.com/plyline-flow/Plyline): "


def with_note(body, note):
    """A PR or issue body ending with Plyline's line, which says what happens to that PR or issue"""
    return f"{body}\n\n{OPENED_WITH}{note}"


def merges_by_itself(base, prod):
    """The note for a PR into $BASE"""
    return (f"this PR merges into {base} by itself once its CI passes on top of the latest {base}. "
            f"A person tries {base} as a whole before it goes into {prod}.")


def is_fix(pull, base):
    """Whether an open PR claims the fix for a red integration branch"""
    # rules.md has a fix for a red $BASE scoped "$BASE red at ..."; a stalled fix still counts, as someone claimed it.
    # Only the Scope line counts: titles and statuses may mention the same words.
    return any(line.startswith(f"Scope: {base} red at ") for line in (pull["body"] or "").split("\n"))


def script(name):
    """How to run the script with this name, next to this file, from the current directory"""
    folder = os.path.dirname(os.path.abspath(__file__))
    try:
        relative = os.path.relpath(folder)
    except ValueError:  # on another drive, on Windows
        relative = os.pardir
    return Path(folder if relative.startswith(os.pardir) else relative, name).as_posix()


def setup_output():
    # Agents read this output as UTF-8 lines while the script still runs, often from a pipe or a file.
    # Python would otherwise buffer it until exit, and on Windows write it in the code page with \r\n.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", newline="\n", line_buffering=True)


def launch(main):
    """Runs a script's main(args); a failed command ends it with 1, after the command's own error output"""
    setup_output()
    try:
        sys.exit(main(sys.argv[1:]))
    except CommandFailed:
        sys.exit(1)
