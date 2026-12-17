#!/usr/bin/env python3
"""hotfix.py <PR number>: lists what a hotfix PR brings into $PROD and, after a y, merges that commit,
  waits for the merge, and opens a PR that brings $PROD back into $BASE.
  For a fix $PROD can't wait for while $BASE holds changes nobody tried yet; a PR into $PROD comes only from hotfix/.
  An agent runs it only as rules.md says under Hotfix: it shows the person the list and gets a yes first.
Exit codes: 0 merged, and the PR into $BASE is open
            1 not merged: no yes, not a hotfix PR, closed, changed after the yes or refused by GitLab
            2 PR red  4 timed out  8 hotfix.py failed (GitHub unreachable, for example), so the PR's state is unknown
"""
import json
import re
import sys
import time
import traceback

sys.dont_write_bytecode = True  # keeps __pycache__ out of the plyline/ folder in the user's repo
import gitlab
import plyline
import risk
from wait import first_red_check

USAGE = "usage: hotfix.py <PR number>"


class Stop(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def check_target(pull, prod):
    if pull["base"]["ref"] != prod:
        raise Stop(1, f"PR #{pull['number']} is not into {prod}")
    if not pull["head"]["ref"].startswith("hotfix/"):
        raise Stop(1, f"PR #{pull['number']} doesn't come from a hotfix/ branch")


def listed_commit(pull, prod):
    """Shows what the PR brings into $PROD and returns the commit shown, the only one a yes lets in"""
    branch = pull["head"]["ref"]
    plyline.run("git", "fetch", "-q", "origin", prod, branch)
    head = plyline.run("git", "rev-parse", f"origin/{branch}").strip()
    print(f"Changes going into {prod} from PR #{pull['number']} {pull.get('title', '')}".rstrip() + ":")
    for line in plyline.run("git", "log", "--format=%h %s", f"origin/{prod}..{head}").splitlines():
        print(f"  {line}")
    print("Files:")
    old = plyline.run("git", "merge-base", f"origin/{prod}", head).strip()
    found = risk.record(old, head)
    # --no-renames, as risk.record: a moved test shows under its old name, where it lost its lines
    for path in plyline.run("git", "diff", "--name-only", "-z", "--no-renames", old, head).split("\0"):
        if path:
            print(f"  {found[path]}  [risk]" if path in found else f"  {path}")
    return head


def on_gitlab():
    return plyline.forge() == "gitlab"


def load(pr):
    return gitlab.pull_state(pr) if on_gitlab() else plyline.api(f"pulls/{pr}")


def merge(pr, head, draft):
    if on_gitlab():
        return merge_on_gitlab(pr, head, draft)
    if draft:
        plyline.run("gh", "pr", "ready", str(pr))
    # GitHub refuses auto-merge for a PR that can already merge; merge the listed commit directly then
    if plyline.execute("gh", "pr", "merge", str(pr), "--auto", "--merge", "--match-head-commit", head, quiet=True).ok:
        print(f"PR #{pr}: will merge once CI passes")
    else:
        plyline.run("gh", "pr", "merge", str(pr), "--merge", "--match-head-commit", head)
        print(f"PR #{pr}: merged directly")


def merge_on_gitlab(pr, head, draft):
    if draft:
        plyline.run("glab", "mr", "update", str(pr), "--ready")
    merge = gitlab.merge_when_checked(pr, head)
    if merge == "merged":
        print(f"PR #{pr}: merged directly")
    elif merge == "on":
        print(f"PR #{pr}: will merge once CI passes")
    elif "(HTTP 409)" in merge:
        raise Stop(1, f"PR #{pr} changed after the yes. Run hotfix.py again for the new commit")
    else:
        # The merge method also refuses a hotfix while $PROD has commits it lacks
        raise Stop(1, f"PR #{pr}: GitLab can't merge it ({merge})")


def is_red(pull, head, check):
    if on_gitlab():
        pipeline = pull["pipeline"]
        # GitLab merges nothing on a skipped pipeline here, as setup.py sets it, so waiting would only time out
        return bool(pipeline) and (pipeline["status"] == "skipped" or plyline.run_kind(pipeline) == "red")
    return bool(first_red_check(plyline.api(f"commits/{head}/check-runs?check_name={check}")["check_runs"]))


def disable_auto_merge(pr):
    if on_gitlab():
        gitlab.cancel_auto_merge(pr)
    else:
        plyline.execute("gh", "pr", "merge", str(pr), "--disable-auto", quiet=True)


def until_merged(pr, head):
    check = plyline.setting("CHECK", "tests-passed")
    every = int(plyline.setting("EVERY", "30"))
    end = time.time() + int(plyline.setting("WAIT_MIN", "90")) * 60
    while True:
        pull = load(pr)
        if pull["merged"]:
            return
        if pull["state"] != "open":
            raise Stop(1, f"PR #{pr} was closed without merging")
        # Auto-merge would take whatever the branch holds when CI passes, and the yes was for the listed commit only
        if pull["head"]["sha"] != head:
            disable_auto_merge(pr)
            raise Stop(1, f"PR #{pr} changed after the yes; auto-merge is off. Run hotfix.py again for the new commit")
        if is_red(pull, head, check):
            disable_auto_merge(pr)
            raise Stop(2, f"PR #{pr} is red; auto-merge is off. Fix it, then run hotfix.py again")
        if time.time() >= end:
            raise Stop(4, f"Timed out: PR #{pr} is not merged yet")
        time.sleep(every)


def open_sync(pr, prod, base):
    """Opens, or finds, the PR that brings $PROD with the hotfix into $BASE; returns its number"""
    plyline.run("git", "fetch", "-q", "origin", prod)
    tip = plyline.run("git", "rev-parse", f"origin/{prod}").strip()
    branch = f"sync/{tip[:7]}"
    plyline.run("git", "push", "-q", "origin", f"{tip}:refs/heads/{branch}")
    title = f"Sync {prod} {tip[:7]} into {base}"
    body = plyline.with_note(f"Scope: bring hotfix #{pr} from {prod} into {base}\nStatus: waiting to merge",
                             plyline.merges_by_itself(base, prod))
    if on_gitlab():
        return (gitlab.open_pull_from(branch, base) or gitlab.create(branch, base, title, body))["iid"]
    found = json.loads(plyline.run("gh", "pr", "list", "--head", branch, "--base", base, "--state", "open", "--json", "number"))
    if found:
        return found[0]["number"]
    url = plyline.run("gh", "pr", "create", "--base", base, "--head", branch, "--title", title, "--body", body)
    return int(re.search(r"/pull/(\d+)", url)[1])


def hotfix(pr):
    prod, base = plyline.setting("PROD", "main"), plyline.setting("BASE", "beta")
    pull = load(pr)
    check_target(pull, prod)
    if not pull["merged"]:
        if pull["state"] != "open":
            raise Stop(1, f"PR #{pr} was closed without merging")
        head = listed_commit(pull, prod)
        sys.stderr.write(f"Merge into {prod}? (y/N) ")
        sys.stderr.flush()
        if sys.stdin.readline().strip() != "y":
            raise Stop(1, "Not merged")
        merge(pr, head, pull["draft"])
        until_merged(pr, head)
    print(f"PR #{pr} is in {prod}")
    sync = open_sync(pr, prod, base)
    print(f"PR #{sync} brings it into {base}. Next: {plyline.script('wait.py')} {sync}")


def main(args):
    if len(args) != 1 or not args[0].isdecimal():
        print(USAGE, file=sys.stderr)
        return 8
    try:
        hotfix(int(args[0]))
    except Stop as stop:
        print(stop)
        return stop.code
    except Exception as e:
        # Ending with Python's usual 1 would read as "not merged"
        if not isinstance(e, plyline.CommandFailed):
            traceback.print_exc()
        print(f"hotfix.py failed; can't tell the state of PR #{args[0]}", file=sys.stderr)
        return 8
    return 0


if __name__ == "__main__":
    plyline.setup_output()
    sys.exit(main(sys.argv[1:]))
