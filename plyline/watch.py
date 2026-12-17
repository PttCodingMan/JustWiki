#!/usr/bin/env python3
"""watch.py    for a scheduled GitHub Actions run: when $BASE has been red for over an hour with nobody fixing it,
            or a PR has stalled, open an issue to call a person
"""
import sys

sys.dont_write_bytecode = True  # keeps __pycache__ out of the plyline/ folder in the user's repo
import plyline
import start

# The keys already notified are kept on this line of the issue body, so the next run knows what is new
MARK = "<!-- plyline-watch: "
# Moirai, this project's former name, opened its issues under this title and mark; a run takes such an issue over
FORMER_TITLE = "Moirai: {base} needs a person"
FORMER_MARK = "<!-- moirai-watch: "


def findings(found, base):
    """What needs a person: (key, report) pairs"""
    needs = []
    if found.base.kind == "red" and found.base.red_hours >= 1 and not any(plyline.is_fix(p, base) for p in found.pulls):
        needs.append(("red", f"{base}: {found.base.text}, and no open PR is fixing it"))
    needs += [(f"#{pr.number}", pr.text) for pr in found.prs if pr.label.startswith("[stalled ")]
    return needs


def notified_keys(body):
    """The keys on the mark line of a watch issue's body"""
    for line in (body or "").split("\n"):
        line = line.removesuffix("\r")
        for mark in (MARK, FORMER_MARK):
            if line.startswith(mark):
                return line[len(mark):].removesuffix(" -->").split()
    return []


def watch_issues(title, former_title):
    """The open watch issues, oldest first, each with the keys it already notified about"""
    issues = []
    # This API lists PRs among the issues
    for issue in plyline.api("issues?state=open&per_page=100", "--paginate"):
        if "pull_request" in issue or issue["title"] not in (title, former_title):
            continue
        issues.append((issue["number"], notified_keys(issue["body"])))
    return sorted(issues)


def main(args):
    # A scheduled pipeline's job token can't open issues, and gitlab.com Free has no project access tokens to do it
    if plyline.forge() == "gitlab":
        print("watch.py runs on GitHub only: on GitLab, agents tell a person what start.py shows", file=sys.stderr)
        return 1
    base = plyline.setting("BASE", "beta")
    title = f"Plyline: {base} needs a person"
    needs = findings(start.survey(base, plyline.setting("WORKFLOW", "ci.yml"), float(plyline.setting("STALE_H", "3"))),
                     base)
    issues = watch_issues(title, FORMER_TITLE.format(base=base))
    number, notified = issues[0] if issues else (None, [])
    # A new issue takes a moment to show up in the list, and a run in that moment opens another; keep the earliest
    for duplicate, _ in issues[1:]:
        print(plyline.run("gh", "issue", "close", str(duplicate), "--comment", f"Duplicate of #{number}."), end="")

    if not needs:
        if number is None:
            print("Nothing to report")
        else:
            print(plyline.run("gh", "issue", "close", str(number), "--comment", "All clear."), end="")
        return 0

    note = f"it checks {base} and its open PRs on a schedule and closes this issue once nothing needs a person."
    body = plyline.with_note("\n".join(text for _, text in needs), note) + f"\n\n{MARK}{' '.join(key for key, _ in needs)} -->"
    fresh = "\n".join(text for key, text in needs if key not in notified)
    if number is None:
        print(plyline.run("gh", "issue", "create", "--title", title, "--body", body), end="")
    else:
        # Editing the body notifies nobody; it only keeps the hours current. A comment for new situations sends the email.
        print(plyline.run("gh", "issue", "edit", str(number), "--title", title, "--body", body), end="")
        if fresh:
            print(plyline.run("gh", "issue", "comment", str(number), "--body", fresh), end="")
    return 0


if __name__ == "__main__":
    plyline.launch(main)
