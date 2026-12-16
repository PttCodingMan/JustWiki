#!/usr/bin/env python3
"""promote.py <verified commit>: puts this version of $BASE into $PROD. For people only, not agents."""
import json
import sys

sys.dont_write_bytecode = True  # keeps __pycache__ out of the scripts/ folder in the user's repo
import moirai


def is_ancestor(commit, of):
    return moirai.execute("git", "merge-base", "--is-ancestor", commit, of, quiet=True).ok


def risky_files(commit, risk_paths):
    # Each word is a pathspec git matches itself; the root commit has no parent to compare with
    return moirai.execute("git", "diff", "--name-only", f"{commit}^", commit, "--", *risk_paths, quiet=True).out.splitlines()


def main(args):
    if not args or not args[0]:
        sys.exit("verified commit required")
    base, prod = moirai.setting("BASE", "beta"), moirai.setting("PROD", "main")
    moirai.run("git", "fetch", "-q", "origin", prod, base)
    sha = moirai.run("git", "rev-parse", "--verify", f"{args[0]}^{{commit}}").strip()
    if not is_ancestor(sha, f"origin/{base}"):
        print(f"{sha} is not on {base}")
        return 1
    if is_ancestor(sha, f"origin/{prod}"):
        print(f"This version is already in {prod}")
        return 0

    print(f"Changes going into {prod}:")
    risk_paths = moirai.setting("RISK_PATHS", "").split()
    for line in moirai.run("git", "log", "--first-parent", "--format=%H %h %s", f"origin/{prod}..{sha}").splitlines():
        commit, summary = line.split(" ", 1)
        hits = risky_files(commit, risk_paths) if risk_paths else []
        print(f"  {summary}  [risk]" if hits else f"  {summary}")
        for path in hits:
            print(f"      {path}")
    sys.stderr.write("Promote? (y/N) ")
    sys.stderr.flush()
    if sys.stdin.readline().strip() != "y":
        print("Not promoted")
        return 1

    branch = f"promote/{sha[:7]}"
    moirai.run("git", "push", "-q", "origin", f"{sha}:refs/heads/{branch}")
    if not json.loads(moirai.run("gh", "pr", "list", "--head", branch, "--base", prod, "--state", "open", "--json", "number")):
        print(moirai.run("gh", "pr", "create", "--base", prod, "--head", branch, "--title", f"Promote {base} {sha[:7]} to {prod}",
                         "--body", f"Verified on {base} at {sha}."), end="")
    # Tested on $BASE already, the PR can often merge the moment it opens, and then GitHub refuses auto-merge: merge it directly.
    # A direct merge goes through the ruleset too and skips no check.
    if moirai.execute("gh", "pr", "merge", branch, "--auto", "--merge", "--match-head-commit", sha, quiet=True).ok:
        print(f"Will merge into {prod} once CI passes")
    else:
        moirai.run("gh", "pr", "merge", branch, "--merge", "--match-head-commit", sha)
        print(f"Merged into {prod}")
    return 0


if __name__ == "__main__":
    moirai.launch(main)
