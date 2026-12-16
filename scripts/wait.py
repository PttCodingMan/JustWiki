#!/usr/bin/env python3
"""wait.py <PR number> [--wait-red]: marks the PR ready, turns on auto-merge, and waits until it is in $BASE and $BASE is green.
  Updates the branch when it falls behind, but only the PR at the front: $BASE takes one at a time,
  so updating them all would retest every PR that doesn't get in.
  With GitHub's merge queue on $BASE, it puts the PR in the queue once green and leaves the updating to the queue.
  --wait-red: while $BASE is red, wait for the fix instead of ending with 3 or 9
Exit codes: 0 ready to try  1 PR closed  2 PR red while $BASE is green  3 this PR turned $BASE red  4 timed out
            5 conflict  6 ready, but you can't write to the repo, so a maintainer merges it
            7 CI waits for a person to approve its run  8 wait.py failed (GitHub unreachable, for example), so the PR's state is unknown
            9 red, but $BASE was red before this PR
"""
import json
import sys
import time
import traceback
from typing import NamedTuple, Optional

sys.dont_write_bytecode = True  # keeps __pycache__ out of the scripts/ folder in the user's repo
import moirai

USAGE = "usage: wait.py <PR number> [--wait-red]"
# A branch just updated takes a moment before its CI shows up; for this many seconds it counts as being tested
SETTLE = 120


class Exit(NamedTuple):
    code: int
    message: str


def first_red_check(check_runs):
    # GitHub counts a skipped required check as passing, so a red PR could merge
    return next((r["conclusion"] for r in check_runs if r["conclusion"] in ("failure", "timed_out", "skipped")), None)


def latest_result(runs):
    """The kind of the newest run with a result, and that run; ("none", None) without one"""
    return next(((kind, run) for run in runs if (kind := moirai.run_kind(run))), ("none", None))


def queue_turn(nodes, pr, now):
    """The PR whose branch is updated next, or None while a PR ahead is being tested.

    Another PR waits in the queue only with auto-merge on: one without it won't merge after its tests and would block
    everyone. Red and conflicting PRs wait for their own agents. This PR always counts; the caller reports its red or conflict.
    """
    queue = []
    for n in nodes:
        if n["number"] == pr or n["autoMergeRequest"] is None or n["isDraft"] or n["isCrossRepository"] \
                or n["mergeable"] == "CONFLICTING":
            continue
        commit = n["commits"]["nodes"][0]["commit"]
        ci = (commit["statusCheckRollup"] or {}).get("state") or ""
        if ci in ("FAILURE", "ERROR"):
            continue
        behind_by = ((n["headRef"] or {}).get("compare") or {}).get("aheadBy") or 0
        testing = ci == "PENDING" or now - moirai.parse_time(commit["committedDate"]) < SETTLE
        queue.append((n["number"], behind_by > 0, testing))
    if any(testing and not behind for _, behind, testing in queue):
        return None
    return min([number for number, behind, _ in queue if behind] + [pr])


QUEUE_QUERY = """
query($owner: String!, $repo: String!, $base: String!) {
  repository(owner: $owner, name: $repo) {
    pullRequests(states: OPEN, baseRefName: $base, first: 100) { nodes {
      number isDraft isCrossRepository mergeable
      autoMergeRequest { enabledAt }
      headRef { compare(headRef: $base) { aheadBy } }
      commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
    } }
  }
}"""


def open_prs(base):
    out = moirai.run("gh", "api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-f", f"base={base}",
                     "-f", f"query={QUEUE_QUERY}")
    return json.loads(out)["data"]["repository"]["pullRequests"]["nodes"]


QUEUE_STATE_QUERY = """
query($owner: String!, $repo: String!, $pr: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      isInMergeQueue
      mergeQueueEntry { position }
      timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) {
        nodes { ... on RemovedFromMergeQueueEvent { id reason } }
      }
    }
  }
}"""


class QueueState(NamedTuple):
    position: Optional[int]  # None while the PR isn't in the queue
    removal: Optional[dict]  # the latest time the queue took it out, with the id and reason; merging counts too


def has_merge_queue(base):
    return any(rule["type"] == "merge_queue" for rule in moirai.api(f"rules/branches/{base}"))


def queue_state(pr):
    out = moirai.run("gh", "api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-F", f"pr={pr}",
                     "-f", f"query={QUEUE_STATE_QUERY}")
    node = json.loads(out)["data"]["repository"]["pullRequest"]
    removals = node["timelineItems"]["nodes"]
    position = (node["mergeQueueEntry"] or {}).get("position") if node["isInMergeQueue"] else None
    return QueueState(position, removals[-1] if removals else None)


def base_verdict(runs, contains, *, pr, base, wait_red, late):
    """How the wait ends once the PR is in $BASE, from $BASE's runs, newest first; None to keep waiting.

    contains(sha) tells whether that commit includes the PR. late: the grace period for CI to show up is over.
    """
    found = running = False
    green = red = before = before_run = None
    inside = True
    # A newer push may cancel an older run, or a later PR may turn $BASE red, so one green run with this PR is enough.
    # When the runs with this PR are only red, the last result before the merge tells whether this PR turned it red.
    for run in runs:
        if inside:
            if contains(run["head_sha"]):
                found = True
            else:
                # Runs come newest first and $BASE's history can't be rewritten:
                # if this one lacks the PR, the older ones do too, so stop comparing
                inside = False
        kind = moirai.run_kind(run)
        if kind is None:
            continue  # cancelled, skipped, neutral and the like tested nothing; look at the one before
        if not inside:
            before, before_run = kind, run
            break
        if kind == "green":
            green = run
            break
        if kind == "red":
            red = red or run
        if kind == "running":
            running = True
    if green:
        return Exit(0, f"PR #{pr} is ready to try in {base} {green['head_sha'][:7]}")
    # A run still going may be the fix, or may decide whose red it is: wait for it
    if not running and before != "running" and not wait_red:
        if before == "red" and (red or (not found and late)):
            return Exit(9, f"{base} is red ({before_run['head_sha'][:7]}, run {before_run['id']}) and already was before"
                           f" PR #{pr} merged; it isn't this PR's. To wait for the fix: wait.py {pr} --wait-red")
        if red:
            return Exit(3, f"{base} is red ({red['head_sha'][:7]}); PR #{pr} can't be tried yet")
    if not found and late and before not in ("red", "running"):
        return Exit(0, f"PR #{pr} is in {base}; it didn't trigger CI (a docs-only change, for example)")
    return None


class Waiter:
    def __init__(self, pr, wait_red):
        self.pr = pr
        self.wait_red = wait_red
        self.base = moirai.setting("BASE", "beta")
        self.check = moirai.setting("CHECK", "tests-passed")
        self.workflow = moirai.setting("WORKFLOW", "ci.yml")
        self.every = int(moirai.setting("EVERY", "30"))
        self.end = time.time() + int(moirai.setting("WAIT_MIN", "90")) * 60
        self.grace_min = int(moirai.setting("GRACE_MIN", "5"))
        self.handled_removal = None  # the queue's latest removal this wait has dealt with
        self.red_removal = None  # a removal while $BASE was red, queued again with --wait-red once it is fixed
        # A contributor from a fork can't turn on auto-merge, update other PRs or merge
        self.can_push = moirai.repo()["permissions"]["push"]

    def tick(self, why):
        if time.time() >= self.end:
            self.finish(Exit(4, f"Timed out: {why}"))
        time.sleep(self.every)

    @staticmethod
    def finish(verdict):
        print(verdict.message)
        raise SystemExit(verdict.code)

    def until_merged(self):
        """Waits for the merge and returns the merged pull"""
        pr = self.pr
        if has_merge_queue(self.base):
            step = self.queue_step
            self.handled_removal = queue_state(pr).removal  # earlier removals are history
        else:
            step = self.update_step
        while True:
            pull = moirai.api(f"pulls/{pr}")
            if pull["merged"]:
                return pull
            if pull["state"] != "open":
                self.finish(Exit(1, f"PR #{pr} was closed without merging"))
            if pull["draft"]:
                print(f"PR #{pr} is a draft; marking it ready")
                moirai.run("gh", "pr", "ready", str(pr))
            if not self.can_push:
                self.finish(Exit(6, f"PR #{pr} is ready; you can't write to this repo, so a maintainer merges it"))
            why = step(pull)
            if why:
                self.tick(why)

    def update_step(self, pull):
        """One look at the PR without a merge queue; returns why the wait goes on, or None to look again now"""
        pr = self.pr
        why = f"PR #{pr} is not merged yet"
        head = pull["head"]["sha"]
        # mergeable_state doesn't always say behind (it may say only blocked), so compare the commits
        if moirai.api(f"compare/{self.base}...{head}")["behind_by"] != 0:
            why = f"PR #{pr} is behind {self.base}; waiting for its turn"
            turn = queue_turn(open_prs(self.base), pr, time.time())
            if turn == pr:
                print(f"PR #{pr} is behind {self.base}; updating and retesting")
                # A conflict shows only in update-branch's result: mergeable_state stays at an old dirty for a while
                # after a push, and a branch not behind already contains all of $BASE, so it can't conflict
                if self.conflicts(head):
                    self.finish(Exit(5, f"PR #{pr} conflicts with {self.base}; resolve it first"))
            elif turn is not None:
                print(f"PR #{turn} is ahead of PR #{pr} in the queue; updating it")
                # Its own wait.py may be gone; without an update, every PR behind it is stuck
                moirai.execute("gh", "api", "-X", "PUT", f"{moirai.REPO}pulls/{turn}/update-branch", "--silent",
                               quiet=True)
        else:
            checks = moirai.api(f"commits/{head}/check-runs?check_name={self.check}")["check_runs"]
            red = first_red_check(checks)
            if red == "skipped":
                return self.stop_skipped(pull)
            self.stop_unapproved(checks, head)
            if red:
                # Not behind, the PR contains $BASE's latest commit and its CI tests the same base as $BASE's CI;
                # when $BASE is red too, the red may not be this PR's
                why = self.red_pr()
            # Report red before turning on auto-merge: a red PR whose check was skipped merges the moment it is on
            elif pull["auto_merge"] is None:
                # GitHub refuses auto-merge for a PR that can already merge; merge the commit just checked instead
                if moirai.execute("gh", "pr", "merge", str(pr), "--auto", "--merge", quiet=True).ok:
                    print(f"PR #{pr}: auto-merge on")
                else:
                    moirai.run("gh", "pr", "merge", str(pr), "--merge", "--match-head-commit", head)
                    print(f"PR #{pr}: merged directly")
        return why

    def queue_step(self, pull):
        """One look at the PR when $BASE has a merge queue; returns why the wait goes on, or None to look again now.

        The queue tests the PR merged with $BASE and the PRs ahead of it, and merges exactly what it tested,
        so the branch is never updated here.
        """
        pr, head = self.pr, pull["head"]["sha"]
        queue = queue_state(pr)
        if queue.removal != self.handled_removal:
            if queue.removal["reason"] == "merged":
                return f"PR #{pr} left the merge queue merged; waiting for GitHub to show it"
            why = self.after_removal(queue.removal)
            if why:
                return why
            self.handled_removal = queue.removal
        if queue.position is not None:
            return f"PR #{pr} is number {queue.position} in the merge queue"
        checks = moirai.api(f"commits/{head}/check-runs?check_name={self.check}")["check_runs"]
        red = first_red_check(checks)
        if red == "skipped":
            return self.stop_skipped(pull)
        if red:
            return self.red_pr()
        self.stop_unapproved(checks, head)
        # Queued only once green: the queue takes a PR whose check was skipped as passing and would merge it
        if not any(c["conclusion"] == "success" for c in checks):
            return f"PR #{pr}: waiting for {self.check} before queueing it"
        # A PR queued while GitHub still works out whether it conflicts keeps auto-merge on after it turns out to
        if pull["mergeable"] is None:
            return f"PR #{pr}: waiting for GitHub to tell whether it conflicts with {self.base}"
        # mergeable stays false for a while after a push; only update-branch tells a conflict for sure.
        # Without one, update-branch may have moved the head: look again.
        if pull["mergeable"] is False:
            if self.conflicts(head):
                self.finish(Exit(5, f"PR #{pr} conflicts with {self.base}; resolve it first"))
            return f"PR #{pr}: GitHub said it conflicts with {self.base}, but it doesn't; looking again"
        moirai.run("gh", "pr", "merge", str(pr), "--auto", "--match-head-commit", head)
        print(f"PR #{pr}: in the merge queue")
        return None

    def after_removal(self, removal):
        """Ends the wait for a PR the queue took out; returns why the wait goes on, or None to queue it again"""
        pr, reason = self.pr, removal["reason"]
        if reason == "merge_conflict":
            self.finish(Exit(5, f"PR #{pr} conflicts with {self.base} or a PR ahead of it in the merge queue;"
                                " resolve it first"))
        if reason == "manual":
            self.finish(Exit(1, f"PR #{pr} was taken out of the merge queue by hand"))
        if reason == "checks_timed_out":
            self.finish(Exit(2, f"PR #{pr}: the merge queue got no {self.check} in time; CI must run on merge_group"))
        if reason != "failed_checks":
            self.finish(Exit(8, f"PR #{pr} was taken out of the merge queue ({reason})"))
        kind, run = latest_result(moirai.base_runs(self.base, self.workflow, 10))
        if kind == "running":
            return f"PR #{pr} failed in the merge queue; waiting for {self.base} CI to tell whether {self.base} is red too"
        if kind == "red":
            if not self.wait_red:
                self.finish(Exit(9, f"PR #{pr} failed in the merge queue, and {self.base} is red ({run['head_sha'][:7]},"
                                    f" run {run['id']}); it may not be yours. To wait for the fix: wait.py {pr} --wait-red"))
            self.red_removal = removal
            return f"PR #{pr} failed in the merge queue and {self.base} is red; {self.base} isn't fixed yet"
        if removal == self.red_removal:
            print(f"{self.base} is fixed; queueing PR #{pr} again")
            return None
        group = next((r for r in moirai.api(f"actions/workflows/{self.workflow}/runs?event=merge_group&per_page=30")
                      ["workflow_runs"] if r["head_branch"].startswith(f"gh-readonly-queue/{self.base}/pr-{pr}-")
                      and moirai.run_kind(r) == "red"), None)
        tested = f" (run {group['id']})" if group else ""
        self.finish(Exit(2, f"PR #{pr} failed in the merge queue{tested}, tested with {self.base} and the PRs ahead of it;"
                            " fix it first"))

    def conflicts(self, head):
        """Updates the branch; True when it conflicts. Any other failure ends the wait, because retrying won't help"""
        update = moirai.execute("gh", "api", "-X", "PUT", f"{moirai.REPO}pulls/{self.pr}/update-branch",
                                "-f", f"expected_head_sha={head}", "--silent", quiet=True)
        # GitHub gives an error when the PR merges at that moment too
        if update.ok or moirai.api(f"pulls/{self.pr}")["merged"]:
            return False
        if "merge conflict" in update.err:
            return True
        hint = ""
        if "permission to update head repository" in update.err:
            hint = (f". The PR comes from a fork that doesn't allow edits by maintainers: ask its author to turn on"
                    f" Allow edits by maintainers, or to merge {self.base} into the branch and push")
        self.finish(Exit(8, f"PR #{self.pr}: updating its branch failed: {update.err.strip()}{hint}"))

    def stop_skipped(self, pull):
        """Ends the wait for a PR whose check was skipped; None when it merged anyway, to go on as for a merged PR"""
        # Auto-merge turned on while CI ran merges the PR the moment the check is skipped: stop it, and
        # if it is too late, go on as for any merged PR so its red $BASE gets an owner
        if pull["auto_merge"] is not None:
            moirai.execute("gh", "pr", "merge", str(self.pr), "--disable-auto", quiet=True)
            if moirai.api(f"pulls/{self.pr}")["merged"]:
                return None
        self.finish(Exit(2, f"PR #{self.pr}: {self.skipped_check()}"))

    def stop_unapproved(self, checks, head):
        """Ends the wait when CI hasn't run because its run waits for a person to approve it"""
        # GitHub holds CI for a first-time contributor's PR from a fork; without this the wait only times out
        if any(c["conclusion"] for c in checks):
            return
        held = moirai.api(f"actions/runs?head_sha={head}&status=action_required")["workflow_runs"]
        if held:
            self.finish(Exit(7, f"PR #{self.pr}: CI waits for a person to approve run {held[0]['id']}"
                                f" ({held[0]['html_url']}); read the PR's changes before approving, then wait again"))

    def red_pr(self):
        """Ends the wait for a red PR, unless $BASE may be red too; then returns why the wait goes on"""
        pr = self.pr
        kind, run = latest_result(moirai.base_runs(self.base, self.workflow, 10))
        if kind == "running":
            return f"PR #{pr} is red; waiting for {self.base} CI to tell whether {self.base} is red too"
        if kind == "red":
            if not self.wait_red:
                self.finish(Exit(9, f"PR #{pr} is red, and so is {self.base} ({run['head_sha'][:7]},"
                                    f" run {run['id']}); it may not be yours. To wait for the fix:"
                                    f" wait.py {pr} --wait-red"))
            return f"PR #{pr} is red and so is {self.base} ({run['head_sha'][:7]}); {self.base} isn't fixed yet"
        self.finish(Exit(2, f"PR #{pr} is red; fix it first"))

    def skipped_check(self):
        return (f"{self.check} was skipped, so nothing was tested. The CI summary job needs if: always()"
                " and must fail when any of its needs fails")

    def report_merge(self, pull):
        # GitHub usually merges a PR whose check was skipped before the loop above sees the skip
        checks = moirai.api(f"commits/{pull['head']['sha']}/check-runs?check_name={self.check}")["check_runs"]
        if first_red_check(checks) == "skipped":
            print(f"PR #{self.pr} merged although {self.skipped_check()}")
        # The time spent queueing and the number of updates; when these grow, one-at-a-time merging slows delivery
        events = moirai.api(f"issues/{self.pr}/events?per_page=100")
        ready = next((e["created_at"] for e in events if e["event"] == "ready_for_review"), pull["created_at"])
        took = int((moirai.parse_time(pull["merged_at"]) - moirai.parse_time(ready)) // 60)
        commits = moirai.api(f"pulls/{self.pr}/commits?per_page=100")
        updates = sum(len(c["parents"]) > 1 for c in commits)
        print(f"PR #{self.pr} merged {took}m after it was ready; updates from {self.base}: {updates}")

    def until_base_judged(self, merge_commit):
        grace_end = time.time() + self.grace_min * 60

        def contains(sha):
            return moirai.api(f"compare/{merge_commit}...{sha}")["status"] in ("ahead", "identical")

        while True:
            runs = moirai.base_runs(self.base, self.workflow, 10)
            verdict = base_verdict(runs, contains, pr=self.pr, base=self.base, wait_red=self.wait_red,
                                   late=time.time() >= grace_end)
            if verdict:
                self.finish(verdict)
            self.tick(f"PR #{self.pr} is merged; waiting for {self.base} CI")

    def wait(self):
        """Ends the process with the exit code that tells the agent what to do next"""
        pull = self.until_merged()
        self.report_merge(pull)
        self.until_base_judged(pull["merge_commit_sha"])


def main(args):
    if not args or not args[0].isdigit() or args[1:] not in ([], ["--wait-red"]):
        print(USAGE, file=sys.stderr)
        return 8
    pr = int(args[0])
    try:
        Waiter(pr, wait_red=len(args) == 2).wait()
    except Exception as e:
        # Ending with Python's usual 1 would read as "PR closed"
        if not isinstance(e, moirai.CommandFailed):
            traceback.print_exc()
        print(f"wait.py failed; can't tell the state of PR #{pr}", file=sys.stderr)
        return 8


if __name__ == "__main__":
    moirai.setup_output()
    sys.exit(main(sys.argv[1:]))
