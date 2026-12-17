#!/usr/bin/env python3
"""promote.py <verified commit>: lists what this version of $BASE brings and, after a y, puts it into $PROD.
An agent runs it only as rules.md says under Promote: it shows the person the list and gets a yes first.
"""
import json
import os
import re
import sys

sys.dont_write_bytecode = True  # keeps __pycache__ out of the plyline/ folder in the user's repo
import gitlab
import plyline
import risk


def is_ancestor(commit, of):
    return plyline.execute("git", "merge-base", "--is-ancestor", commit, of, quiet=True).ok


# GitHub's subject for a PR merged with a merge commit names only the PR's number and branch
MERGED_PR = re.compile(r"Merge pull request #(\d+) from \S+")
# GitLab names the merge request at the end of its merge commit's message
MERGED_MR = re.compile(r"^See merge request \S*!(\d+)$", re.MULTILINE)


def described(commit, subject):
    """A merged PR's commit subject with the PR's title in place of its branch, and the reason on its Risk line;
    other subjects as they are, with no reason"""
    # Only the list reads better with the title, so a PR the forge can't show now keeps the subject and promoting goes on
    if plyline.forge() == "gitlab":
        found = MERGED_MR.search(plyline.run("git", "show", "-s", "--format=%b", commit))
        pull = found and gitlab.titled(found[1])
    else:
        found = MERGED_PR.fullmatch(subject)
        result = found and plyline.execute("gh", "api", f"{plyline.REPO}pulls/{found[1]}", quiet=True)
        pull = result and result.ok and json.loads(result.out)
    if not pull:
        return subject, None
    # The Risk line starts with the hash wait.py asked for, which tells the person nothing
    reason = (plyline.body_line(pull["body"], "Risk") or "").partition(" ")[2].strip()
    return f"#{found[1]} {pull['title']}", reason or None


def main(args):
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
    for line in plyline.run("git", "log", "--first-parent", "--format=%H %h %s", f"origin/{prod}..{sha}").splitlines():
        commit, short, subject = line.split(" ", 2)
        title, reason = described(commit, subject)
        hits = risk.record(f"{commit}^", commit).values()
        print(f"  {short} {title}  [risk]" if hits else f"  {short} {title}")
        if hits and reason:
            print(f"      Risk: {reason}")
        for hit in hits:
            print(f"      {hit}")
    sys.stderr.write("Promote? (y/N) ")
    sys.stderr.flush()
    if sys.stdin.readline().strip() != "y":
        print("Not promoted")
        return 1

    return promote_on_gitlab(sha, base, prod) if plyline.forge() == "gitlab" else promote_on_github(sha, base, prod)


def promotion_body(sha, base, prod):
    return plyline.with_note(f"Verified on {base} at {sha}.",
                             f"a person tried this commit on {base}, where CI passed, and is promoting it to {prod}.")


def promote_on_github(sha, base, prod):
    branch = f"promote/{sha[:7]}"
    plyline.run("git", "push", "-q", "origin", f"{sha}:refs/heads/{branch}")
    if not json.loads(plyline.run("gh", "pr", "list", "--head", branch, "--base", prod, "--state", "open", "--json", "number")):
        print(plyline.run("gh", "pr", "create", "--base", prod, "--head", branch, "--title", f"Promote {base} {sha[:7]} to {prod}",
                         "--body", promotion_body(sha, base, prod)), end="")
    # Tested on $BASE already, the PR can often merge the moment it opens, and then GitHub refuses auto-merge: merge it directly.
    # A direct merge goes through the ruleset too and skips no check.
    if plyline.execute("gh", "pr", "merge", branch, "--auto", "--merge", "--match-head-commit", sha, quiet=True).ok:
        print(f"Will merge into {prod} once CI passes")
    else:
        plyline.run("gh", "pr", "merge", branch, "--merge", "--match-head-commit", sha)
        print(f"Merged into {prod}")
    return 0


def with_prod(sha, prod):
    """The commit to merge into $PROD: sha itself when it holds $PROD's tip, or else a merge of the two;
    None on a conflict"""
    tip = plyline.run("git", "rev-parse", f"origin/{prod}").strip()
    if is_ancestor(tip, sha):
        return sha
    tree = plyline.execute("git", "merge-tree", "--write-tree", tip, sha, quiet=True)
    if tree.code == 1:
        return None
    if not tree.ok:
        sys.stderr.write(tree.err)
        raise plyline.CommandFailed("git merge-tree")
    # Dated as sha, so running again makes the same commit and finds the merge request it already opened unchanged
    date = plyline.run("git", "show", "-s", "--format=%cI", sha).strip()
    os.environ.update(GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date)
    try:
        return plyline.run("git", "commit-tree", tree.out.split()[0], "-p", tip, "-p", sha,
                           "-m", f"Merge {sha[:7]} into {prod}").strip()
    finally:
        del os.environ["GIT_AUTHOR_DATE"], os.environ["GIT_COMMITTER_DATE"]


def promote_on_gitlab(sha, base, prod):
    # A merge needs $PROD's tip in the merge request, by the merge method setup.py sets for the whole project,
    # and an earlier promotion left a merge commit on $PROD that $BASE lacks
    head = with_prod(sha, prod)
    if head is None:
        print(f"{sha[:7]} conflicts with {prod}: bring {prod} into {base} with a PR and try that version instead")
        return 1
    branch = f"promote/{sha[:7]}"
    # $PROD may have moved since an earlier run pushed this branch
    plyline.run("git", "push", "-q", "--force", "origin", f"{head}:refs/heads/{branch}")
    mr = (gitlab.open_pull_from(branch, prod)
          or gitlab.create(branch, prod, f"Promote {base} {sha[:7]} to {prod}", promotion_body(sha, base, prod)))
    print(mr["web_url"])
    merge = gitlab.merge_when_checked(mr["iid"], head)
    if merge == "merged":
        print(f"Merged into {prod}")
    elif merge == "on":
        print(f"Will merge into {prod} once CI passes")
    else:
        print(f"GitLab can't merge it now ({merge}); run promote.py again")
        return 1
    return 0


if __name__ == "__main__":
    plyline.launch(main)
