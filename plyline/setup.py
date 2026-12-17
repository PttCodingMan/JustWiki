#!/usr/bin/env python3
"""setup.py [--dry-run] [--merge-queue] [--base-only]: protects the branches of the current repo and turns on auto-merge
(once per pair of $BASE and $PROD, needs admin rights). --merge-queue puts $BASE behind GitHub's merge queue,
also on a repo set up before. --base-only protects $BASE alone and leaves $PROD's rules as they are.
On GitLab it protects the branches and sets the project's merge settings instead; --merge-queue isn't available there.
"""
import json
import sys
from urllib.parse import quote

sys.dont_write_bytecode = True  # keeps __pycache__ out of the plyline/ folder in the user's repo
import gitlab
import plyline

GITHUB_ACTIONS_APP = 15368  # the check must come from GitHub Actions, not from anyone setting a status
OPTIONS = ("--dry-run", "--merge-queue", "--base-only")
USAGE = "usage: setup.py [--dry-run] [--merge-queue] [--base-only]"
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
    for commit in plyline.api(f"commits?sha={base}&per_page=10"):
        if plyline.api(f"commits/{commit['sha']}/check-runs?check_name={check}")["total_count"]:
            return True
    return False


# Moirai, this project's former name, made rulesets named like ours with this prefix
FORMER_PREFIX = "moirai"


def former_ruleset(rulesets, role, branch):
    """The ruleset Moirai made to protect the branch in this role, or None"""
    former = role.replace("plyline", FORMER_PREFIX)
    for found in rulesets:
        if found["name"] == f"{former}: {branch}":
            return found
        # Moirai's older versions named it after the role alone, whatever the branch, so look at the branch it covers
        if found["name"] == former:
            covered = plyline.api(f"rulesets/{found['id']}")["conditions"]["ref_name"]["include"]
            if f"refs/heads/{branch}" in covered:
                return found
    return None


def existing_ruleset(rulesets, role, branch):
    """The ruleset that already protects the branch in this role, or None; one Moirai made is renamed first"""
    name = f"{role}: {branch}"
    found = next((found for found in rulesets if found["name"] == name), None)
    if found:
        return found
    found = former_ruleset(rulesets, role, branch)
    if found:
        plyline.api(f"rulesets/{found['id']}", "-X", "PUT", "--input", "-", stdin=json.dumps({"name": name}))
        print(f"renamed {found['name']} to {name}")
        found = {**found, "name": name}
    return found

# Nobody pushes, Developers and Maintainers merge, nobody rewrites the branch
GITLAB_PROTECTION = {"push_access_level": 0, "merge_access_level": 30, "allow_force_push": False}
# Semi-linear history: a merge commit, made only when the merge request contains the target's tip and its pipeline
# passed, as GitHub's up-to-date rule. GitLab sets these for the whole project, so $PROD gets them too.
GITLAB_PROJECT = {"merge_method": "rebase_merge", "only_allow_merge_if_pipeline_succeeds": True,
                  "allow_merge_on_skipped_pipeline": False, "remove_source_branch_after_merge": True}
GITLAB_MERGE_QUEUE = "Merge trains need GitLab Premium, and Plyline supports GitLab Free"


def gitlab_pipeline_has_run(base):
    # Requiring a pipeline that never runs would keep every merge request from merging, so make sure one has run.
    # A docs-only commit may have no pipeline, so look back a few commits. A skipped pipeline ran nothing.
    recent = {commit["id"] for commit in gitlab.api(f"repository/commits?ref_name={base}&per_page=10")}
    return any(pipeline["sha"] in recent and pipeline["status"] != "skipped"
               for pipeline in gitlab.api(f"pipelines?ref={base}&per_page=100"))


def is_gitlab_protection(found):
    def levels(kind):
        return [level["access_level"] for level in found[f"{kind}_access_levels"]]
    return (levels("push") == [GITLAB_PROTECTION["push_access_level"]]
            and levels("merge") == [GITLAB_PROTECTION["merge_access_level"]]
            and found["allow_force_push"] == GITLAB_PROTECTION["allow_force_push"])


def describe_protection(found):
    push, merge = (", ".join(level["access_level_description"] for level in found[f"{kind}_access_levels"])
                   for kind in ("push", "merge"))
    return f"push {push}; merge {merge}; force push {'on' if found['allow_force_push'] else 'off'}"


def describe_settings(settings):
    values = {name: settings[name] for name in GITLAB_PROJECT}
    return " ".join(f"{name}={value if isinstance(value, str) else json.dumps(value)}" for name, value in values.items())


def protect_on_gitlab(branch, existing):
    found = next((protection for protection in existing if protection["name"] == branch), None)
    if found and is_gitlab_protection(found):
        print(f"{branch} already protected, skipped")
        return
    if found:
        # GitLab Free ignores changes to a protection's access levels; only removing and adding it again works
        gitlab.api(f"protected_branches/{quote(branch, safe='')}", "-X", "DELETE")
    created = gitlab.api("protected_branches", "-X", "POST", "--input", "-",
                         stdin=json.dumps({"name": branch, **GITLAB_PROTECTION}))
    replaced = f"{branch} was protected with {describe_protection(found)}, replaced" if found else f"protected {branch}"
    print(f"{replaced}: {describe_protection(created)}")


def setup_gitlab(protected, dry_run, merge_queue):
    if merge_queue:
        print(GITLAB_MERGE_QUEUE)
        return 1
    for branch in protected:
        if not plyline.execute("glab", "api", f"{gitlab.PROJECT}/repository/branches/{quote(branch, safe='')}",
                              quiet=True).ok:
            print(f"No {branch} branch; create it first")
            return 1
    if not gitlab_pipeline_has_run(protected[0]):
        print(f"No recent {protected[0]} commit has a pipeline. Let CI run first: merges wait for a passing pipeline")
        return 1
    if dry_run:
        for branch in protected:
            print(f"--- protected branch {branch}")
            print(json.dumps({"name": branch, **GITLAB_PROTECTION}, indent=2))
        print("--- project settings")
        print(json.dumps(GITLAB_PROJECT, indent=2))
        return 0

    existing = gitlab.api("protected_branches?per_page=100")
    for branch in protected:
        protect_on_gitlab(branch, existing)
    project = gitlab.api("")  # the path of the project itself
    if all(project[name] == value for name, value in GITLAB_PROJECT.items()):
        print(f"project settings already right, skipped: {describe_settings(project)}")
    else:
        project = gitlab.api("", "-X", "PUT", "--input", "-", stdin=json.dumps(GITLAB_PROJECT))
        print(f"project settings updated: {describe_settings(project)}")
    return 0


def main(args):
    base, prod = plyline.setting("BASE", "beta"), plyline.setting("PROD", "main")
    check = plyline.setting("CHECK", "tests-passed")
    if any(arg not in OPTIONS for arg in args):
        print(USAGE, file=sys.stderr)
        return 1
    dry_run, merge_queue, base_only = "--dry-run" in args, "--merge-queue" in args, "--base-only" in args
    protected = (base,) if base_only else (base, prod)
    if plyline.forge() == "gitlab":
        return setup_gitlab(protected, dry_run, merge_queue)

    for branch in protected:
        if not plyline.execute("gh", "api", f"{plyline.REPO}branches/{branch}", quiet=True).ok:
            print(f"No {branch} branch; create it first")
            return 1
    if not check_has_run(base, check):
        print(f"No recent {base} commit has the {check} check. Let CI run first, or set the name with CHECK=")
        return 1
    # GitHub offers merge queues only there; without this the ruleset is refused with a less clear error
    if merge_queue and json.loads(plyline.run("gh", "api", "repos/{owner}/{repo}"))["owner"]["type"] != "Organization":
        print("A merge queue needs a repo owned by an organization")
        return 1

    existing = [] if dry_run else plyline.api("rulesets?per_page=100")
    # Named after the branch too, so several pairs, such as one per feature branch, can share a repo
    rulesets = [
        # $BASE: every PR gets in only after it was tested with the latest $BASE
        ("plyline-base", base,
         ruleset(f"plyline-base: {base}", base, check, True, ["merge", "squash", "rebase"], merge_queue)),
        # $PROD: no update required. It has merge commits $BASE lacks, and an update would change the commit you verified.
        # Merge commits only: a squash makes the two branches diverge, and the next promotion conflicts.
        ("plyline-prod", prod, ruleset(f"plyline-prod: {prod}", prod, check, False, ["merge"])),
    ]
    if base_only:
        # Used when $PROD keeps its own process, such as a main that the feature branch reaches through a reviewed PR
        rulesets = rulesets[:1]
    for role, branch, rules in rulesets:
        if dry_run:
            print(f"--- {rules['name']}")
            print(json.dumps(rules, indent=2))
            continue
        found = existing_ruleset(existing, role, branch)
        if found and merge_queue and role == "plyline-base":
            rules["name"] = found["name"]
            plyline.api(f"rulesets/{found['id']}", "-X", "PUT", "--input", "-", stdin=json.dumps(rules))
            print(f"updated {found['name']}: merge queue on")
        elif found:
            print(f"{found['name']} already exists, skipped")
        else:
            created = plyline.api("rulesets", "-X", "POST", "--input", "-", stdin=json.dumps(rules))
            print(f"created {created['name']}")

    # After the rulesets: their deletion rule keeps the automatic branch deletion away from $BASE and $PROD
    if dry_run:
        print("--- repo settings")
        print("allow_auto_merge=true delete_branch_on_merge=true")
    else:
        repo = json.loads(plyline.run("gh", "api", "-X", "PATCH", "repos/{owner}/{repo}", "-F", "allow_auto_merge=true",
                                     "-F", "delete_branch_on_merge=true"))
        print(f"auto-merge: {json.dumps(repo['allow_auto_merge'])},"
              f" delete branch on merge: {json.dumps(repo['delete_branch_on_merge'])}")
    return 0


if __name__ == "__main__":
    plyline.launch(main)
