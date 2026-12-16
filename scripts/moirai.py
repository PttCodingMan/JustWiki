"""Shared by the Moirai scripts: running gh and git, settings, and judging CI runs."""
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from typing import NamedTuple

VERSION = "0.1.0"

REPO = "repos/{owner}/{repo}/"  # gh fills in the placeholders from the current repo

RED = ("failure", "timed_out", "startup_failure")
RUNNING = ("queued", "in_progress", "requested", "waiting", "pending")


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
    out = run("gh", "api", REPO + path, *args, stdin=stdin)
    return json.loads(out) if out.strip() else None


def repo():
    """The current repo as the REST API describes it, with the caller's permissions"""
    return json.loads(run("gh", "api", REPO.rstrip("/")))


def setting(name, default):
    return os.environ.get(name) or default


def parse_time(text):
    """Seconds since the epoch for a GitHub timestamp such as 2026-12-15T06:00:00Z"""
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()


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
