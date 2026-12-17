#!/usr/bin/env python3
"""wait.py <PR number> [--wait-red]: marks the PR ready, turns on auto-merge, and waits until it is in $BASE and $BASE is green.
  Updates the branch when it falls behind, but only the PR at the front: $BASE takes one at a time,
  so updating them all would retest every PR that doesn't get in.
  With GitHub's merge queue on $BASE, it puts the PR in the queue once green and leaves the updating to the queue.
  On GitLab it works on merge requests, and updates a branch by merging $BASE into it with git and pushing.
  --wait-red: while $BASE is red, wait for the fix instead of ending with 9. It ends with 3 only when this PR
  turned $BASE red and no open PR claims the fix
Exit codes: 0 ready to try  1 PR closed  2 PR red while $BASE is green  3 this PR turned $BASE red  4 timed out
            5 conflict  6 ready, but you can't write to the repo, so a maintainer merges it
            7 CI waits for a person to approve its run or start a manual job
            8 wait.py failed (GitHub or GitLab unreachable, for example), so the PR's state is unknown
            9 red, but $BASE was red before this PR
            10 the PR removes more tests than it adds, or adds a skip or only marker, and no person approved it
            11 the PR changes CI files or scripts, or test files lose lines, and its Risk line doesn't say why
Every exit before the PR merged leaves its auto-merge off, so a later push can't merge unchecked.
"""
import json
import sys
import time
import traceback
from typing import NamedTuple, Optional
from urllib.parse import quote

sys.dont_write_bytecode = True  # keeps __pycache__ out of the plyline/ folder in the user's repo
import gitlab
import plyline
import risk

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
    return next(((kind, run) for run in runs if (kind := plyline.run_kind(run))), ("none", None))


class Queued(NamedTuple):
    """Another open PR that waits in the update queue, as either forge tells it"""
    number: int
    behind: bool
    running: bool  # its CI is running
    pushed: float  # when its latest commit was made
    turn_started: float


def queue_turn(queued, pr, now, turn_min):
    """The PR whose branch is updated next, or None while a PR ahead is being tested.

    A PR that had its turn for turn_min minutes without merging no longer makes the others wait: its CI may hang,
    or its agent keeps pushing. It can still merge. This PR always counts; the caller reports its red or conflict.
    """
    queue = []
    for q in queued:
        if q.number == pr:
            continue
        testing = (q.running or now - q.pushed < SETTLE) and now - q.turn_started < turn_min * 60
        queue.append((q.number, q.behind, testing))
    if any(testing and not behind for _, behind, testing in queue):
        return None
    return min([number for number, behind, _ in queue if behind] + [pr])


def turn_started(node, commit, base_moved):
    """When the PR got its turn: the latest of $BASE moving, its auto-merge going on, and its update from $BASE"""
    # Pushes of its own don't count, or a PR that keeps pushing would keep its turn forever
    times = [base_moved, node["autoMergeRequest"]["enabledAt"]]
    if commit["parents"]["totalCount"] > 1:
        times.append(commit["committedDate"])
    return max(plyline.parse_time(t) for t in times if t)  # GitHub may leave enabledAt empty


def github_queue(nodes, base_moved):
    """The open PRs from QUEUE_QUERY that wait in the update queue.

    A PR waits in the queue only with auto-merge on: one without it won't merge after its tests and would block
    everyone. Red and conflicting PRs wait for their own agents.
    """
    queued = []
    for n in nodes:
        if n["autoMergeRequest"] is None or n["isDraft"] or n["isCrossRepository"] or n["mergeable"] == "CONFLICTING":
            continue
        commit = n["commits"]["nodes"][0]["commit"]
        ci = (commit["statusCheckRollup"] or {}).get("state") or ""
        if ci in ("FAILURE", "ERROR"):
            continue
        behind_by = ((n["headRef"] or {}).get("compare") or {}).get("aheadBy") or 0
        queued.append(Queued(n["number"], behind_by > 0, ci == "PENDING", plyline.parse_time(commit["committedDate"]),
                             turn_started(n, commit, base_moved)))
    return queued


QUEUE_QUERY = """
query($owner: String!, $repo: String!, $base: String!) {
  repository(owner: $owner, name: $repo) {
    ref(qualifiedName: $base) { target { ... on Commit { committedDate } } }
    pullRequests(states: OPEN, baseRefName: $base, first: 100) { nodes {
      number isDraft isCrossRepository mergeable
      autoMergeRequest { enabledAt }
      headRef { compare(headRef: $base) { aheadBy } }
      commits(last: 1) { nodes { commit {
        committedDate parents(first: 1) { totalCount } statusCheckRollup { state }
      } } }
    } }
  }
}"""


def open_prs(base):
    """The open PRs into $BASE, and when $BASE last moved"""
    out = plyline.run("gh", "api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-f", f"base={base}",
                     "-f", f"query={QUEUE_QUERY}")
    found = json.loads(out)["data"]["repository"]
    return found["pullRequests"]["nodes"], found["ref"]["target"]["committedDate"]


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
    return any(rule["type"] == "merge_queue" for rule in plyline.api(f"rules/branches/{base}"))


def queue_state(pr):
    out = plyline.run("gh", "api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-F", f"pr={pr}",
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
        kind = plyline.run_kind(run)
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
    if not running and before != "running":
        if before == "red" and (red or (not found and late)):
            if wait_red:
                return None
            return Exit(9, f"{base} is red ({before_run['head_sha'][:7]}, run {before_run['id']}) and already was before"
                           f" PR #{pr} merged; it isn't this PR's. To wait for the fix: wait.py {pr} --wait-red")
        if red:
            return Exit(3, f"{base} is red ({red['head_sha'][:7]}); PR #{pr} can't be tried yet")
    if not found and late and before not in ("red", "running"):
        return Exit(0, f"PR #{pr} is in {base}; it didn't trigger CI (a docs-only change, for example)")
    return None


class Waiter:
    FORGE = "GitHub"
    def __init__(self, pr, wait_red):
        self.pr = pr
        self.wait_red = wait_red
        self.base = plyline.setting("BASE", "beta")
        self.prod = plyline.setting("PROD", "main")
        self.check = plyline.setting("CHECK", "tests-passed")
        self.workflow = plyline.setting("WORKFLOW", "ci.yml")
        self.every = int(plyline.setting("EVERY", "30"))
        self.end = time.time() + int(plyline.setting("WAIT_MIN", "90")) * 60
        self.grace_min = int(plyline.setting("GRACE_MIN", "5"))
        self.turn_min = int(plyline.setting("TURN_MIN", "30"))
        self.handled_removal = None  # the queue's latest removal this wait has dealt with
        self.red_removal = None  # a removal while $BASE was red, queued again with --wait-red once it is fixed
        self.can_push = None  # read once, when first needed
        self.gated = None  # the latest head the gate let through

    def tick(self, why):
        if time.time() >= self.end:
            self.finish(Exit(4, f"Timed out: {why}"))
        time.sleep(self.every)

    @staticmethod
    def finish(verdict):
        print(verdict.message)
        raise SystemExit(verdict.code)

    def may_merge(self, pull):
        # A contributor from a fork can't turn on auto-merge, update other PRs or merge
        if self.can_push is None:
            self.can_push = plyline.repo()["permissions"]["push"]
        return self.can_push

    def has_merge_queue(self):
        return has_merge_queue(self.base)

    def load_pull(self):
        return plyline.api(f"pulls/{self.pr}")

    def mark_ready(self):
        plyline.run("gh", "pr", "ready", str(self.pr))

    def mark_draft(self):
        plyline.run("gh", "pr", "ready", str(self.pr), "--undo")

    def head_ref(self):
        return f"refs/pull/{self.pr}/head"

    def branch(self, pull):
        """Where the PR's branch is, as a git remote and a ref there"""
        head = pull["head"]
        if "repo" in head and head["repo"] is None:  # its fork is gone
            return "origin", self.head_ref()
        if head.get("repo") and head["repo"]["full_name"] != pull["base"]["repo"]["full_name"]:
            return head["repo"]["clone_url"], f"refs/heads/{head['ref']}"
        return "origin", f"refs/heads/{head['ref']}"

    def approved(self, digest):
        """Whether someone who can write to the repo commented on the PR with the approval of this digest"""
        page, comments = 1, []
        while batch := plyline.api(f"issues/{self.pr}/comments?per_page=100&page={page}"):
            comments += batch
            if len(batch) < 100:
                break
            page += 1
        approvers = {c["user"]["login"] for c in comments if c["body"].strip() == f"{risk.APPROVED} {digest}"}
        # Anyone can comment on a public repo, the author of a PR from a fork too
        return any(plyline.api(f"collaborators/{login}/permission")["permission"] in ("admin", "write")
                   for login in approvers)

    def approve_command(self, digest):
        return f'gh pr comment {self.pr} --body "{risk.APPROVED} {digest}"'

    # Both forges compare the branch itself: a PR shows a push only moments later, and wait.py often runs right after one
    def changes_nothing(self, pull):
        return not plyline.api(f"compare/{self.base}...{pull['head']['label']}")["files"]

    def is_behind(self, head):
        # mergeable_state doesn't always say behind (it may say only blocked), so compare the commits
        return plyline.api(f"compare/{self.base}...{head}")["behind_by"] != 0

    def queued(self):
        nodes, base_moved = open_prs(self.base)
        return github_queue(nodes, base_moved)

    def update_other(self, turn):
        plyline.execute("gh", "api", "-X", "PUT", f"{plyline.REPO}pulls/{turn}/update-branch", "--silent", quiet=True)

    def base_runs(self):
        return plyline.base_runs(self.base, self.workflow, 10)

    def contains(self, sha, merge_commit):
        return plyline.api(f"compare/{merge_commit}...{sha}")["status"] in ("ahead", "identical")

    def until_merged(self):
        """Waits for the merge and returns the merged pull"""
        pr = self.pr
        if self.has_merge_queue():
            step = self.queue_step
            self.handled_removal = queue_state(pr).removal  # earlier removals are history
        else:
            step = self.update_step
        while True:
            pull = self.load_pull()
            if pull["merged"]:
                return pull
            if pull["state"] != "open":
                self.finish(Exit(1, f"PR #{pr} was closed without merging"))
            if not self.may_merge(pull):
                self.ready(pull)
                self.finish(Exit(6, f"PR #{pr} is ready; you can't write to this repo, so a maintainer merges it"))
            # Before anything that can merge it: marking it ready puts it in the update queue on GitLab
            merged, why = self.gate(pull)
            if merged:
                return merged
            if why:
                self.tick(why)
                continue
            self.ready(pull)
            why = step(pull)
            if why:
                self.tick(why)

    def ready(self, pull):
        if pull["draft"]:
            if self.changes_nothing(pull):
                # Its head is the start commit CI skips, so no check would ever come
                self.finish(Exit(2, f"PR #{self.pr} changes nothing yet, so CI has nothing to test;"
                                    " push your work, then wait again"))
            print(f"PR #{self.pr} is a draft; marking it ready")
            self.mark_ready()

    def gate(self, pull):
        """Ends the wait with 11 when the PR's Risk line doesn't say why it makes its risky changes, and with 10 when
        it changes tests in a way no person approved. Returns the PR when it merged before auto-merge was off, and why
        the wait goes on while the forge doesn't show the branch's latest commit yet."""
        pr, head = self.pr, pull["head"]["sha"]
        if head == self.gated:
            return None, None
        found = risk.check(head, self.head_ref(), self.branch(pull), self.base, self.prod)
        if found is None:
            return None, f"PR #{pr}: waiting for {self.FORGE} to show the latest push"
        if found.record:
            digest = risk.digest(found.old, head, found.record)
            if not risk.on_record(pull["body"], digest):
                message = risk.unrecorded(pr, found.record, digest, plyline.script("pr-line.py"))
                return self.stop_risky(11, found.record, "whose reason isn't on record", message), None
        if found.tests.blocks():
            digest = risk.digest(found.old, head, found.tests.losing())
            if not self.approved(digest):
                message = risk.unapproved(pr, found.tests, self.approve_command(digest))
                return self.stop_risky(10, found.record, "no person approved", message), None
            print(f"PR #{pr}: a person approved its changes to tests ({digest})")
        self.gated = head
        return None, None

    def stop_risky(self, code, found, what, message):
        pr = self.pr
        self.disable_auto_merge()
        pull = self.load_pull()
        if pull["merged"]:
            files = "".join(f"\n  {line}" for line in found.values())
            print(f"PR #{pr} merged before auto-merge was off, with changes {what}:{files}")
            return pull
        # A draft leaves the update queue on both forges, so it doesn't hold up the PRs behind it
        if not pull["draft"]:
            self.mark_draft()
        self.finish(Exit(code, message))

    def update_step(self, pull):
        """One look at the PR without a merge queue; returns why the wait goes on, or None to look again now"""
        pr = self.pr
        if self.is_behind(pull["head"]["sha"]):
            turn = queue_turn(self.queued(), pr, time.time(), self.turn_min)
            if turn == pr:
                print(f"PR #{pr} is behind {self.base}; updating and retesting")
                # A conflict shows only in the update's result: mergeable_state stays at an old dirty for a while
                # after a push, and a branch not behind already contains all of $BASE, so it can't conflict
                if self.conflicts(pull):
                    self.finish(Exit(5, f"PR #{pr} conflicts with {self.base}; resolve it first"))
            elif turn is not None:
                print(f"PR #{turn} is ahead of PR #{pr} in the queue; updating it")
                # Its own wait.py may be gone; without an update, every PR behind it is stuck
                self.update_other(turn)
            return f"PR #{pr} is behind {self.base}; waiting for its turn"
        return self.up_to_date_step(pull)

    def up_to_date_step(self, pull):
        """One look at a PR that contains $BASE's latest commit; returns why the wait goes on, or None to look again now"""
        pr, head = self.pr, pull["head"]["sha"]
        why = f"PR #{pr} is not merged yet"
        checks = plyline.api(f"commits/{head}/check-runs?check_name={self.check}")["check_runs"]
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
            if plyline.execute("gh", "pr", "merge", str(pr), "--auto", "--merge", quiet=True).ok:
                print(f"PR #{pr}: auto-merge on")
            else:
                plyline.run("gh", "pr", "merge", str(pr), "--merge", "--match-head-commit", head)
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
        checks = plyline.api(f"commits/{head}/check-runs?check_name={self.check}")["check_runs"]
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
            if self.conflicts(pull):
                self.finish(Exit(5, f"PR #{pr} conflicts with {self.base}; resolve it first"))
            return f"PR #{pr}: GitHub said it conflicts with {self.base}, but it doesn't; looking again"
        plyline.run("gh", "pr", "merge", str(pr), "--auto", "--match-head-commit", head)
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
        kind, run = latest_result(plyline.base_runs(self.base, self.workflow, 10))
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
        group = next((r for r in plyline.api(f"actions/workflows/{self.workflow}/runs?event=merge_group&per_page=30")
                      ["workflow_runs"] if r["head_branch"].startswith(f"gh-readonly-queue/{self.base}/pr-{pr}-")
                      and plyline.run_kind(r) == "red"), None)
        tested = f" (run {group['id']})" if group else ""
        self.finish(Exit(2, f"PR #{pr} failed in the merge queue{tested}, tested with {self.base} and the PRs ahead of it;"
                            " fix it first"))

    def conflicts(self, pull):
        """Updates the branch; True when it conflicts. Any other failure ends the wait, because retrying won't help"""
        update = plyline.execute("gh", "api", "-X", "PUT", f"{plyline.REPO}pulls/{self.pr}/update-branch",
                                "-f", f"expected_head_sha={pull['head']['sha']}", "--silent", quiet=True)
        # GitHub gives an error when the PR merges at that moment too
        if update.ok or self.load_pull()["merged"]:
            return False
        if "merge conflict" in update.err:
            return True
        # Right after a push GitHub may still give the old head, and another wait.py may have updated the branch
        # first; either fails the update, and the next look sees the new head
        if "expected head sha" in update.err:
            return False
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
            self.disable_auto_merge()
            if self.load_pull()["merged"]:
                return None
        self.finish(Exit(2, f"PR #{self.pr}: {self.skipped_check()}"))

    def disable_auto_merge(self):
        plyline.execute("gh", "pr", "merge", str(self.pr), "--disable-auto", quiet=True)

    def stop_unapproved(self, checks, head):
        """Ends the wait when CI hasn't run because its run waits for a person to approve it"""
        # GitHub holds CI for a first-time contributor's PR from a fork; without this the wait only times out
        if any(c["conclusion"] for c in checks):
            return
        held = plyline.api(f"actions/runs?head_sha={head}&status=action_required")["workflow_runs"]
        if held:
            self.finish(Exit(7, f"PR #{self.pr}: CI waits for a person to approve run {held[0]['id']}"
                                f" ({held[0]['html_url']}); read the PR's changes before approving, then wait again"))

    def red_pr(self):
        """Ends the wait for a red PR, unless $BASE may be red too; then returns why the wait goes on"""
        pr = self.pr
        kind, run = latest_result(self.base_runs())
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
        checks = plyline.api(f"commits/{pull['head']['sha']}/check-runs?check_name={self.check}")["check_runs"]
        if first_red_check(checks) == "skipped":
            print(f"PR #{self.pr} merged although {self.skipped_check()}")
        events = plyline.api(f"issues/{self.pr}/events?per_page=100")
        ready = next((e["created_at"] for e in events if e["event"] == "ready_for_review"), pull["created_at"])
        commits = [(c["commit"]["committer"]["date"], len(c["parents"]))
                   for c in plyline.api(f"pulls/{self.pr}/commits?per_page=100")]
        self.print_merge_summary(pull, ready, commits)

    def print_merge_summary(self, pull, ready, commits):
        """commits: when each commit of the PR was made, and its number of parents"""
        # The time spent queueing and the number of updates; when these grow, one-at-a-time merging slows delivery
        took = int((plyline.parse_time(pull["merged_at"]) - plyline.parse_time(ready)) // 60)
        # A branch may start with merge commits, as a sync PR from hotfix.py starts with $PROD's; those were no update
        opened = plyline.parse_time(pull["created_at"])
        updates = sum(parents > 1 and plyline.parse_time(date) >= opened for date, parents in commits)
        print(f"PR #{self.pr} merged {took}m after it was ready; updates from {self.base}: {updates}")

    def fix_is_open(self):
        pulls = plyline.api(f"pulls?state=open&base={self.base}&per_page=100")
        return any(plyline.is_fix(pull, self.base) for pull in pulls)

    def until_base_judged(self, merge_commit):
        grace_end = time.time() + self.grace_min * 60

        def contains(sha):
            return self.contains(sha, merge_commit)

        unclaimed_since = None
        while True:
            verdict = base_verdict(self.base_runs(), contains, pr=self.pr, base=self.base, wait_red=self.wait_red,
                                   late=time.time() >= grace_end)
            if verdict and verdict.code == 3 and self.wait_red:
                # This PR turned $BASE red. Wait only while somebody is on the fix, or nobody would ever start one.
                # A fix that just merged is no longer open and its CI takes a moment to show up, hence the grace period.
                if self.fix_is_open():
                    unclaimed_since = None
                else:
                    unclaimed_since = unclaimed_since or time.time()
                if unclaimed_since is None or time.time() < unclaimed_since + self.grace_min * 60:
                    verdict = None
            if verdict:
                self.finish(verdict)
            self.tick(f"PR #{self.pr} is merged; waiting for {self.base} CI")

    def merged_meanwhile(self):
        """Turns auto-merge off as the wait ends before the merge; returns the PR if it merged meanwhile"""
        # Left on, auto-merge would merge whatever the branch holds once CI passes, a push the gate never saw too
        try:
            pull = self.load_pull()
            if not pull["merged"] and pull["auto_merge"] is not None:
                self.disable_auto_merge()
                pull = self.load_pull()
        except Exception:
            return None  # the wait failed, maybe for the same reason; its own error says so
        if not pull["merged"]:
            return None
        print(f"PR #{self.pr} merged meanwhile; going on as for a merged PR")
        return pull

    def wait(self):
        """Ends the process with the exit code that tells the agent what to do next"""
        try:
            pull = self.until_merged()
        except BaseException:
            pull = self.merged_meanwhile()
            if pull is None:
                raise
        self.report_merge(pull)
        self.until_base_judged(pull["merge_commit_sha"])


class GitLabWaiter(Waiter):
    """The same wait on GitLab, where merge requests take the place of PRs and pipelines that of checks.

    GitLab has no merge queue on its Free tier, and drops auto-merge from a merge request that falls behind,
    so a merge request waits in the update queue while it is ready, not red and not conflicting.
    """
    FORGE = "GitLab"

    def may_merge(self, pull):
        return pull["can_merge"]

    def has_merge_queue(self):
        return False

    def load_pull(self):
        return gitlab.pull_state(self.pr)

    def mark_ready(self):
        plyline.run("glab", "mr", "update", str(self.pr), "--ready")

    def mark_draft(self):
        plyline.run("glab", "mr", "update", str(self.pr), "--draft")

    def head_ref(self):
        return f"refs/merge-requests/{self.pr}/head"

    def branch(self, pull):
        if pull["head"]["repo"] != pull["base"]["repo"]:
            return "origin", self.head_ref()
        return "origin", f"refs/heads/{pull['head']['ref']}"

    def approved(self, digest):
        return any(gitlab.access_level(note["author"]["id"]) >= gitlab.DEVELOPER for note in gitlab.notes(self.pr)
                   if not note["system"] and note["body"].strip() == f"{risk.APPROVED} {digest}")

    def approve_command(self, digest):
        return f'glab mr note {self.pr} -m "{risk.APPROVED} {digest}"'

    def changes_nothing(self, pull):
        branch = quote(pull["head"]["ref"], safe="")
        return not gitlab.api(f"repository/compare?from={self.base}&to={branch}&straight=false")["diffs"]

    def is_behind(self, head):
        return not gitlab.contains(head, gitlab.tip(self.base)[0])

    def queued(self):
        tip, moved = gitlab.tip(self.base)
        queued = []
        for mr in gitlab.api(f"merge_requests?state=opened&target_branch={self.base}&per_page=100"):
            if mr["iid"] == self.pr or mr["draft"] or mr["source_project_id"] != mr["target_project_id"]:
                continue
            # Only a merge request read alone has its pipeline, and has GitLab look at its conflicts again
            pull = gitlab.pull_state(mr["iid"])
            kind = pull["pipeline"] and plyline.run_kind(pull["pipeline"])
            if not pull["mergeable"] or kind == "red":
                continue
            head = pull["head"]["sha"]
            commit = gitlab.api(f"repository/commits/{head}")
            pushed = commit["committed_date"]
            # Its turn starts when $BASE moves, when it joins the queue by being marked ready, and with its update
            times = [moved, gitlab.marked_ready(mr["iid"], latest=True) or pull["created_at"]]
            if len(commit["parent_ids"]) > 1:
                times.append(pushed)
            queued.append(Queued(mr["iid"], not gitlab.contains(head, tip), kind == "running",
                                 plyline.parse_time(pushed), max(plyline.parse_time(t) for t in times)))
        return queued

    def update_other(self, turn):
        other = gitlab.pull_state(turn)
        # A failure is left to its own agent, as GitHub's update-branch is
        gitlab.update_branch(other["head"]["ref"], other["head"]["sha"], self.base)

    def conflicts(self, pull):
        if pull["head"]["repo"] != pull["base"]["repo"]:
            self.finish(Exit(8, f"PR #{self.pr} comes from a fork, so its branch can't be updated here: ask its"
                                f" author to merge {self.base} into the branch and push"))
        error = gitlab.update_branch(pull["head"]["ref"], pull["head"]["sha"], self.base)
        if error is None:
            return False
        # The branch is gone once the merge request merged, and another wait.py may have updated it first;
        # either fails the push
        now = self.load_pull()
        if now["merged"] or now["head"]["sha"] != pull["head"]["sha"]:
            return False
        if error == gitlab.CONFLICT:
            return True
        self.finish(Exit(8, f"PR #{self.pr}: updating its branch failed: {error}"))

    def up_to_date_step(self, pull):
        pr, run = self.pr, pull["pipeline"]
        status = run and run["status"]
        if status == "skipped":
            # Right after a push the merge request still shows the start commit, whose pipeline is skipped on purpose
            if gitlab.tip(pull["head"]["ref"])[0] != pull["head"]["sha"]:
                return f"PR #{pr}: waiting for GitLab to show the latest push"
            return self.stop_skipped(pull)
        if status == "manual":
            self.finish(Exit(7, f"PR #{pr}: CI waits for a person to start a manual job of pipeline {run['id']}"
                                f" ({run['html_url']}); read the PR's changes before starting it, then wait again"))
        if run and plyline.run_kind(run) == "red":
            return self.red_pr()
        if pull["auto_merge"] is None:
            merge = gitlab.merge_when_green(pr, pull["head"]["sha"])
            if merge == "merged":
                print(f"PR #{pr}: merged directly")
                return None
            if merge != "on":
                return f"PR #{pr}: GitLab can't merge it yet ({merge}); looking again"
            print(f"PR #{pr}: auto-merge on")
        return f"PR #{pr} is not merged yet"

    def disable_auto_merge(self):
        gitlab.cancel_auto_merge(self.pr)

    def skipped_check(self):
        return ("its pipeline was skipped, so nothing was tested. Push a commit without [ci skip] in its message"
                " or the ci.skip push option")

    def base_runs(self):
        return gitlab.base_runs(self.base, 10)

    def contains(self, sha, merge_commit):
        return gitlab.contains(sha, merge_commit)

    def report_merge(self, pull):
        if (pull["pipeline"] or {}).get("status") == "skipped":
            print(f"PR #{self.pr} merged although {self.skipped_check()}")
        ready = gitlab.marked_ready(self.pr, latest=False) or pull["created_at"]
        commits = [(c["committed_date"], len(c["parent_ids"]))
                   for c in gitlab.api(f"merge_requests/{self.pr}/commits?per_page=100")]
        self.print_merge_summary(pull, ready, commits)

    def fix_is_open(self):
        return any(plyline.is_fix(pull, self.base) for pull in gitlab.open_pulls(self.base))


def main(args):
    if not args or not args[0].isdecimal() or args[1:] not in ([], ["--wait-red"]):
        print(USAGE, file=sys.stderr)
        return 8
    pr = int(args[0])
    try:
        waiter = GitLabWaiter if plyline.forge() == "gitlab" else Waiter
        waiter(pr, wait_red=len(args) == 2).wait()
    except Exception as e:
        # Ending with Python's usual 1 would read as "PR closed"
        if not isinstance(e, plyline.CommandFailed):
            traceback.print_exc()
        print(f"wait.py failed; can't tell the state of PR #{pr}", file=sys.stderr)
        return 8


if __name__ == "__main__":
    plyline.setup_output()
    sys.exit(main(sys.argv[1:]))
