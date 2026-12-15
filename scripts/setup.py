#!/usr/bin/env python3
"""setup.py [--dry-run] [--merge-queue]: protects the branches of the current repo and turns on auto-merge
(once per repo, needs admin rights). --merge-queue puts $BASE behind GitHub's merge queue, also on a repo set up before.
"""
import json
import sys

sys.dont_write_bytecode = True  # keeps __pycache__ out of the scripts/ folder in the user's repo
import moirai

GITHUB_ACTIONS_APP = 15368  # the check must come from GitHub Actions, not from anyone setting a status
USAGE = "usage: setup.py [--dry-run] [--merge-queue]"
# Merge commits, as wait.py makes without a queue. The rest are GitHub's usual values; the API has no defaults.
MERGE_QUEUE = {
    "type": "merge_queue", "parameters": {
        "merge_method": "MERGE", "grouping_strategy": "ALLGREEN", "max_entries_to_build": 5, "max_entries_to_merge": 5,
        "min_entries_to_merge": 1, "min_entries_to_merge_wait_minutes": 5, "check_response_timeout_minutes": 60},
}


def ruleset(name, branch, check, up_to_date, merge_methods, merge_queue=False):
    rules = {
        "name": name, "target": "branch", "enforcement": "active",
        "conditions": {"ref_name": {"include": [f"refs/heads/{branch}"], "exclude": []}},
        "rules": [
            {"type": "deletion"},
            {"type": "non_fast_forward"},
            {"type": "pull_request", "parameters": {
                "required_approving_review_count": 0, "dismiss_stale_reviews_on_push": False,
                "require_code_owner_review": False, "require_last_push_approval": False,
                "required_review_thread_resolution": False, "allowed_merge_methods": merge_methods}},
            {"type": "required_status_checks", "parameters": {
                "strict_required_status_checks_policy": up_to_date,
                "required_status_checks": [{"context": check, "integration_id": GITHUB_ACTIONS_APP}]}},
        ],
    }
    if merge_queue:
        rules["rules"].append(MERGE_QUEUE)
    return rules


def check_has_run(base, check):
    # Requiring a check that never runs would keep every PR from merging, so make sure it has run.
    # A docs-only commit may have no CI run, so look back a few commits.
    for commit in moirai.api(f"commits?sha={base}&per_page=10"):
        if moirai.api(f"commits/{commit['sha']}/check-runs?check_name={check}")["total_count"]:
            return True
    return False


def main(args):
    base, prod = moirai.setting("BASE", "beta"), moirai.setting("PROD", "main")
    check = moirai.setting("CHECK", "tests-passed")
    if any(arg not in ("--dry-run", "--merge-queue") for arg in args):
        print(USAGE, file=sys.stderr)
        return 1
    dry_run, merge_queue = "--dry-run" in args, "--merge-queue" in args

    for branch in (base, prod):
        if not moirai.execute("gh", "api", f"{moirai.REPO}branches/{branch}", quiet=True).ok:
            print(f"No {branch} branch; create it first")
            return 1
    if not check_has_run(base, check):
        print(f"No recent {base} commit has the {check} check. Let CI run first, or set the name with CHECK=")
        return 1
    # GitHub offers merge queues only there; without this the ruleset is refused with a less clear error
    if merge_queue and json.loads(moirai.run("gh", "api", "repos/{owner}/{repo}"))["owner"]["type"] != "Organization":
        print("A merge queue needs a repo owned by an organization")
        return 1

    existing = {} if dry_run else {r["name"]: r["id"] for r in moirai.api("rulesets")}
    rulesets = [
        # $BASE: every PR gets in only after it was tested with the latest $BASE
        ruleset("moirai-base", base, check, True, ["merge", "squash", "rebase"], merge_queue),
        # $PROD: no update required. It has merge commits $BASE lacks, and an update would change the commit you verified.
        # Merge commits only: a squash makes the two branches diverge, and the next promotion conflicts.
        ruleset("moirai-prod", prod, check, False, ["merge"]),
    ]
    for rules in rulesets:
        if dry_run:
            print(f"--- {rules['name']}")
            print(json.dumps(rules, indent=2))
            continue
        if rules["name"] in existing and merge_queue and rules["name"] == "moirai-base":
            moirai.api(f"rulesets/{existing[rules['name']]}", "-X", "PUT", "--input", "-", stdin=json.dumps(rules))
            print(f"updated {rules['name']}: merge queue on")
        elif rules["name"] in existing:
            print(f"{rules['name']} already exists, skipped")
        else:
            created = moirai.api("rulesets", "-X", "POST", "--input", "-", stdin=json.dumps(rules))
            print(f"created {created['name']}")

    # After the rulesets: their deletion rule keeps the automatic branch deletion away from $BASE and $PROD
    if dry_run:
        print("--- repo settings")
        print("allow_auto_merge=true delete_branch_on_merge=true")
    else:
        repo = json.loads(moirai.run("gh", "api", "-X", "PATCH", "repos/{owner}/{repo}", "-F", "allow_auto_merge=true",
                                     "-F", "delete_branch_on_merge=true"))
        print(f"auto-merge: {json.dumps(repo['allow_auto_merge'])},"
              f" delete branch on merge: {json.dumps(repo['delete_branch_on_merge'])}")
    return 0


if __name__ == "__main__":
    moirai.launch(main)
