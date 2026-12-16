#!/usr/bin/env python3
"""pr-line.py <PR number> <Scope|Status> "<value>": rewrites that line of the PR body and leaves the rest alone
gh pr edit --body replaces the whole body, so using it directly easily loses the other line; this is the one way to change them
"""
import sys

sys.dont_write_bytecode = True  # keeps __pycache__ out of the scripts/ folder in the user's repo
import gitlab
import plyline


def as_line(key, value):
    return f"{key}: " + value.replace("\r", " ").replace("\n", " ")


def replace_line(body, key, value):
    line = as_line(key, value)
    lines = body.split("\n") if body else []
    found = False
    for i, old in enumerate(lines):
        if old.startswith(f"{key}: "):
            lines[i] = line
            found = True
    if not found:
        lines.append(line)
    return "\n".join(lines)


def main(args):
    if not args or not args[0]:
        sys.exit("PR number required")
    pr, key, value = (args + ["", ""])[:3]
    if key not in ("Scope", "Status"):
        sys.exit("The second argument must be Scope or Status")
    if plyline.forge() == "gitlab":
        gitlab.set_body(pr, replace_line(gitlab.pull(pr)["body"], key, value))
    else:
        body = plyline.api(f"pulls/{pr}")["body"]
        plyline.api(f"pulls/{pr}", "-X", "PATCH", "-f", f"body={replace_line(body, key, value)}", "--silent")
    print(f"PR #{pr} {as_line(key, value)}")
    return 0


if __name__ == "__main__":
    plyline.launch(main)
