#!/usr/bin/env python3
"""start.py                                  see $BASE's CI, who is working on what, and whether Moirai has a newer release
start.py <branch> "<title>" "<scope>"        start: a new worktree and branch, and a draft PR
                                             while $BASE is red it branches from the last green run;
                                             a fix for a red $BASE starts from the tip with FROM_TIP=1
"""
import json
import math
import re
import sys
import time
from pathlib import Path
from typing import NamedTuple, Optional

sys.dont_write_bytecode = True  # keeps __pycache__ out of the scripts/ folder in the user's repo
import moirai


class BaseStatus(NamedTuple):
    kind: str  # green, red or none
    text: str
    green: str  # the last green commit, or ""
    red_hours: Optional[int]


class OpenPr(NamedTuple):
    number: int
    label: str
    text: str


class Survey(NamedTuple):
    base: BaseStatus
    pulls: list
    prs: list

    @property
    def busy(self):
        return sum(pr.label in ("[in progress]", "[ready]") for pr in self.prs)


def base_status(runs, now):
    judged = [(run, kind) for run in runs if (kind := moirai.run_kind(run))]
    green = next((run["head_sha"] for run, kind in judged if kind == "green"), "")
    settled = next((i for i, (_, kind) in enumerate(judged) if kind != "running"), None)
    if settled is None:
        return BaseStatus("none", "no CI result yet" + (", run in progress" if judged else ""), green, None)
    last, kind = judged[settled]
    more = ", newer run in progress" if settled else ""
    if kind == "green":
        return BaseStatus("green", f"green ({last['head_sha'][:7]}){more}", green, None)
    # Red since the first failure after the last green run, so agents can apply the one-hour take-over rule
    streak = []
    for run, kind in judged[settled:]:
        if kind == "green":
            break
        if kind == "red":
            streak.append(run)
    hours = math.floor((now - moirai.parse_time(streak[-1]["created_at"])) / 3600)
    return BaseStatus("red", f"red for {hours}h ({last['head_sha'][:7]}, run {last['id']}){more}", green, hours)


def open_pr(pr, now, stale_hours):
    idle = (now - moirai.parse_time(pr["updated_at"])) / 3600
    # A PR from a fork is an outside contribution: listed, but not work in progress.
    # A PR quiet for long usually means its agent dropped out. It is marked for the person dispatching to decide,
    # not closed, because everyone shares one account and a script can't tell whether it waits for a reply.
    if (pr["head"].get("repo") or {}).get("full_name") != pr["base"]["repo"]["full_name"]:
        label = "[external]"
    elif idle >= stale_hours:
        label = f"[stalled {math.floor(idle)}h]"
    else:
        label = "[in progress]" if pr["draft"] else "[ready]"
    scope = moirai.body_line(pr["body"], "Scope")
    status = moirai.body_line(pr["body"], "Status")
    text = (f"{label} #{pr['number']} {pr['title']} | {'no scope' if scope is None else scope}"
            f" | {'no status' if status is None else status} | {pr['updated_at'][:16]}Z")
    return OpenPr(pr["number"], label, text)


LATEST_RELEASE = "repos/moirai-flow/Moirai/releases/latest"
# A status line for agents, so a slow GitHub must not hold it up
RELEASE_TIMEOUT_S = 5


def is_newer(tag, version):
    """Whether a release tag such as v1.2.3 names a later version than version; False for a tag that isn't one"""
    found = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", tag)
    return bool(found) and tuple(map(int, found.groups())) > tuple(map(int, version.split(".")))


def newer_release():
    """The line telling that Moirai has a newer release than these scripts, or None"""
    # Optional news: no network, a rate limit or no release yet must not stop the status from showing
    result = moirai.execute("gh", "api", LATEST_RELEASE, quiet=True, timeout=RELEASE_TIMEOUT_S)
    if not result.ok:
        return None
    release = json.loads(result.out)
    if not is_newer(release["tag_name"], moirai.VERSION):
        return None
    return f"Moirai: {moirai.VERSION} -> {release['tag_name'].lstrip('v')} available, see {release['html_url']}"


def repo_of(url):
    """owner/repo from a git remote URL, in lower case as GitHub matches names"""
    found = re.search(r"([^/:]+/[^/:]+?)(?:\.git)?/?$", url)
    return found[1].lower() if found else ""


def remote_repo(name):
    return repo_of(moirai.run("git", "remote", "get-url", name).strip())


def upstream_remote(repo):
    """The git remote of the repo the PRs go to; another one than origin means origin is a fork"""
    return next((name for name in moirai.run("git", "remote").split() if remote_repo(name) == repo.lower()), "origin")


def survey(base, workflow, stale_hours):
    """The integration branch's CI and the open PRs into it"""
    status = base_status(moirai.base_runs(base, workflow, 100), time.time())
    pulls = moirai.api(f"pulls?state=open&base={base}&per_page=100")
    now = time.time()
    return Survey(status, pulls, [open_pr(pr, now, stale_hours) for pr in pulls])


def main(args):
    base = moirai.setting("BASE", "beta")
    found = survey(base, moirai.setting("WORKFLOW", "ci.yml"), float(moirai.setting("STALE_H", "3")))
    print(f"{base}: {found.base.text}")
    print(f"{found.busy} in progress")
    for pr in found.prs:
        print(pr.text)
    if not args:
        if notice := newer_release():
            print(notice)
        return 0

    for i, what in enumerate(("branch", "title", "scope")):
        if len(args) <= i or not args[i]:
            sys.exit(f"{what} required")
    branch, title, scope = args[:3]
    # Placed next to the main repo, so running this from another worktree puts it in the same place
    main_repo = Path(moirai.run("git", "rev-parse", "--path-format=absolute", "--git-common-dir").strip()).parent
    worktree = main_repo.with_name(f"{main_repo.name}-worktrees") / branch.replace("/", "-")
    # gh works on the upstream repo of a fork; branching from the fork's own $BASE would start from an old copy
    upstream = upstream_remote(moirai.repo()["full_name"])
    start_point = f"{upstream}/{base}"
    # The red commit stays on $BASE, and wait.py brings the branch up to date before merging, so avoid it while working
    if found.base.kind == "red" and not moirai.setting("FROM_TIP", ""):
        if found.base.green:
            start_point = found.base.green
            print(f"branching from last green {start_point[:7]}")
        else:
            print("no green run found; branching from tip")
    moirai.run("git", "fetch", "-q", upstream, base)
    moirai.run("git", "worktree", "add", "-q", "--no-track", "-b", branch, str(worktree), start_point)
    moirai.run("git", "-C", str(worktree), "commit", "-q", "--allow-empty", "-m", f"Start: {title}")
    moirai.run("git", "-C", str(worktree), "push", "-q", "-u", "origin", branch)
    # A PR from a fork names its head with the fork's owner, or GitHub looks for the branch upstream
    head = branch if upstream == "origin" else f"{remote_repo('origin').split('/')[0]}:{branch}"
    print(moirai.run("gh", "pr", "create", "--draft", "--base", base, "--head", head, "--title", title,
                     "--body", f"Scope: {scope}\nStatus: started"), end="")
    print(f"Worktree: {worktree}")
    return 0


if __name__ == "__main__":
    moirai.launch(main)
