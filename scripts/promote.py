#!/usr/bin/env python3
"""promote.py <verified commit>: lists what this version of $BASE brings and, after a y, puts it into $PROD.
An agent runs it only as rules.md says under Promote: it shows the person the list and gets a yes first.
"""
import json
import re
import sys
from difflib import SequenceMatcher

sys.dont_write_bytecode = True  # keeps __pycache__ out of the scripts/ folder in the user's repo
import plyline


def is_ancestor(commit, of):
    return plyline.execute("git", "merge-base", "--is-ancestor", commit, of, quiet=True).ok


# An agent's PR runs the CI files and tests the PR itself brings, so it can turn itself green by changing them.
# Nobody reviewed that PR, so the person promoting has to see it.
RISK_PATHS = ".github/ scripts/"
# Where the common languages and test runners keep tests
TEST_FILES = [f":(glob)**/{name}" for name in (
    "test/**", "tests/**", "__tests__/**", "test_*", "*_test.*", "*.test.*", "*.spec.*", "*Test.*", "*Tests.*")]
# git shows a changed line as removed and added again; an added line this close to a removed one is that change.
# A new import or another expected value scores above 0.9, an assertion turned into assertTrue(True) or pass below 0.6.
SIMILAR = 0.75
# GitHub's subject for a PR merged with a merge commit names only the PR's number and branch
MERGED_PR = re.compile(r"Merge pull request #(\d+) from \S+")


def changed_files(commit, paths):
    """The files the commit changed under these pathspecs, each with the number of lines it removed"""
    # Without rename detection a moved test shows as removed, which is right: CI may not run it in its new place.
    # The root commit has no parent to compare with.
    # -z keeps names as they are; otherwise git quotes non-ASCII ones, and they no longer match as a pathspec
    out = plyline.execute("git", "diff", "--numstat", "-z", "--no-renames", f"{commit}^", commit, "--", *paths,
                         quiet=True).out
    files = [record.split("\t", 2) for record in out.split("\0") if record]
    return {path: 0 if removed == "-" else int(removed) for _, removed, path in files}


def removed_lines(commit, path):
    """The lines the commit removed from this file that no added line in the same hunk resembles"""
    diff = plyline.run("git", "diff", "-U0", "--no-renames", f"{commit}^", commit, "--", f":(literal){path}")
    hunks = diff.split("\n@@")[1:]
    return sum(unmatched(hunk.splitlines()[1:]) for hunk in hunks)


def unmatched(hunk):
    added = [line[1:].strip() for line in hunk if line.startswith("+")]
    count = 0
    for line in (line[1:].strip() for line in hunk if line.startswith("-")):
        # Each added line stands for one changed line, so five removed assertions and one new one still count four
        match = next((a for a in added if SequenceMatcher(None, line, a).ratio() >= SIMILAR), None)
        if match is None:
            count += 1
        else:
            added.remove(match)
    return count


def described(subject):
    """A merged PR's commit subject with the PR's title in place of its branch; other subjects as they are"""
    found = MERGED_PR.fullmatch(subject)
    if not found:
        return subject
    # Only the list reads better with it, so a PR GitHub can't show now keeps the subject and promoting goes on
    pull = plyline.execute("gh", "api", f"{plyline.REPO}pulls/{found[1]}", quiet=True)
    return f"#{found[1]} {json.loads(pull.out)['title']}" if pull.ok else subject


def risks(commit, risk_paths):
    """What to read first in this commit: files under the risky paths, and tests that lost lines"""
    found = {path: path for path in changed_files(commit, risk_paths)}
    # Every feature adds tests, so only removed lines stand out
    for path, removed in changed_files(commit, TEST_FILES).items():
        if removed and (lost := removed_lines(commit, path)):
            found[path] = f"{path} (test lines removed: {lost})"
    return [found[path] for path in sorted(found)]


def main(args):
    plyline.github_only("promote.py")
    if not args or not args[0]:
        sys.exit("verified commit required")
    base, prod = plyline.setting("BASE", "beta"), plyline.setting("PROD", "main")
    plyline.run("git", "fetch", "-q", "origin", prod, base)
    sha = plyline.run("git", "rev-parse", "--verify", f"{args[0]}^{{commit}}").strip()
    if not is_ancestor(sha, f"origin/{base}"):
        print(f"{sha} is not on {base}")
        return 1
    if is_ancestor(sha, f"origin/{prod}"):
        print(f"This version is already in {prod}")
        return 0

    # Only merges of $BASE belong on $PROD; anything else got there around $BASE, and nobody tried it with this version
    if missing := plyline.run("git", "log", "--no-merges", "--format=%h %s", f"{sha}..origin/{prod}").splitlines():
        print(f"Already in {prod} but not in this version, so never tried together with it:")
        for summary in missing:
            print(f"  {summary}")

    print(f"Changes going into {prod}:")
    risk_paths = plyline.setting("RISK_PATHS", RISK_PATHS).split()
    for line in plyline.run("git", "log", "--first-parent", "--format=%H %h %s", f"origin/{prod}..{sha}").splitlines():
        commit, short, subject = line.split(" ", 2)
        summary = f"{short} {described(subject)}"
        hits = risks(commit, risk_paths)
        print(f"  {summary}  [risk]" if hits else f"  {summary}")
        for hit in hits:
            print(f"      {hit}")
    sys.stderr.write("Promote? (y/N) ")
    sys.stderr.flush()
    if sys.stdin.readline().strip() != "y":
        print("Not promoted")
        return 1

    branch = f"promote/{sha[:7]}"
    plyline.run("git", "push", "-q", "origin", f"{sha}:refs/heads/{branch}")
    if not json.loads(plyline.run("gh", "pr", "list", "--head", branch, "--base", prod, "--state", "open", "--json", "number")):
        print(plyline.run("gh", "pr", "create", "--base", prod, "--head", branch, "--title", f"Promote {base} {sha[:7]} to {prod}",
                         "--body", f"Verified on {base} at {sha}."), end="")
    # Tested on $BASE already, the PR can often merge the moment it opens, and then GitHub refuses auto-merge: merge it directly.
    # A direct merge goes through the ruleset too and skips no check.
    if plyline.execute("gh", "pr", "merge", branch, "--auto", "--merge", "--match-head-commit", sha, quiet=True).ok:
        print(f"Will merge into {prod} once CI passes")
    else:
        plyline.run("gh", "pr", "merge", branch, "--merge", "--match-head-commit", sha)
        print(f"Merged into {prod}")
    return 0


if __name__ == "__main__":
    plyline.launch(main)
