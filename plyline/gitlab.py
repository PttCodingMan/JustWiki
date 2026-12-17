"""GitLab's API for the Plyline scripts, through glab.

Replies come back with the field names of the GitHub replies the scripts read, and only those fields,
so the flow logic in the scripts is the same on both forges.
"""
import json
import re
import sys
import time
from urllib.parse import quote

import plyline

PROJECT = "projects/:id"  # glab fills in :id from the current repo's remote
# GitLab checks a new merge request in seconds; past this it is stuck, and running again is the way out
CHECKING_S = 300

# GitLab keeps a draft's marker in its title; GitHub's titles have none
DRAFT_PREFIX = re.compile(r"^\s*(?:\[draft\]|\(draft\)|draft:)\s*", re.IGNORECASE)


def api(path, *args, stdin=None):
    """Calls the GitLab REST API for the current project and returns the parsed JSON, or None for an empty reply"""
    result = plyline.execute("glab", "api", f"{PROJECT}/{path}", *args, stdin=stdin, quiet=True)
    if not result.ok:
        sys.stderr.write(result.err)
        raise plyline.CommandFailed(f"glab api {path} exited with {result.code}")
    return json.loads(result.out) if result.out.strip() else None


def as_run(pipeline):
    """A pipeline as a workflow run"""
    return {"id": pipeline["id"], "head_sha": pipeline["sha"], "status": pipeline["status"],
            "created_at": pipeline["created_at"], "html_url": pipeline["web_url"]}


def base_runs(base, count):
    """The latest push pipelines on the integration branch, newest first, as workflow runs"""
    # Merging a merge request pushes to its target branch, so its pipeline counts as a push one too
    return [as_run(p) for p in api(f"pipelines?ref={base}&source=push&per_page={count}")]


def as_pull(mr):
    """A merge request as a pull request; the project ids stand for the repos' names"""
    return {"number": mr["iid"], "title": DRAFT_PREFIX.sub("", mr["title"]), "body": mr["description"] or "",
            "draft": mr["draft"], "updated_at": mr["updated_at"],
            "head": {"repo": {"full_name": str(mr["source_project_id"])}},
            "base": {"repo": {"full_name": str(mr["target_project_id"])}}}


def open_pulls(base):
    """The open merge requests into the integration branch, as pull requests"""
    return [as_pull(mr) for mr in api(f"merge_requests?state=opened&target_branch={base}&per_page=100")]


def pull(number):
    """One merge request as a pull request"""
    return as_pull(api(f"merge_requests/{number}"))


def set_body(number, body):
    api(f"merge_requests/{number}", "-X", "PUT", "-f", f"description={body}")


def titled(number):
    """A merge request's title and description as a pull request's title and body, or None when GitLab can't show it"""
    result = plyline.execute("glab", "api", f"{PROJECT}/merge_requests/{number}", quiet=True)
    if not result.ok:
        return None
    mr = json.loads(result.out)
    return {"title": DRAFT_PREFIX.sub("", mr["title"]), "body": mr.get("description")}


def create(source, target, title, body):
    """Opens a merge request and returns it as GitLab does"""
    return api("merge_requests", "-X", "POST", "-f", f"source_branch={source}", "-f", f"target_branch={target}",
               "-f", f"title={title}", "-f", f"description={body}",
               # The project's own setting only ticks the box in GitLab's web form; an MR made through the API keeps its
               # branch after the merge unless it asks for this
               "-F", "remove_source_branch=true")


def open_pull_from(branch, target):
    """The open merge request from this branch into target, as GitLab lists it, or None"""
    found = api(f"merge_requests?state=opened&source_branch={quote(branch, safe='')}&target_branch={target}")
    return found[0] if found else None


def create_draft(source, target, title, body):
    """Opens a draft merge request and returns its URL"""
    # GitLab ignores the draft parameter: only the title's prefix makes a merge request a draft
    return create(source, target, f"Draft: {title}", body)["web_url"]


READY_NOTE = "marked this merge request as **ready**"
CONFLICT = "conflict"
# The lowest role setup.py lets merge into the protected branches
DEVELOPER = 30



def pull_state(iid):
    """One merge request as a pull request with its merge state, and its head pipeline as a run, or None while its head has none"""
    mr = api(f"merge_requests/{iid}")
    pipeline = mr["head_pipeline"]
    found = as_pull(mr)
    found["head"].update(sha=mr["sha"], ref=mr["source_branch"])
    found["base"].update(ref=mr["target_branch"])
    # locked: GitLab is merging it right now
    return {**found, "merged": mr["state"] == "merged", "state": "open" if mr["state"] in ("opened", "locked") else "closed",
            "auto_merge": {"merge_method": "merge"} if mr["merge_when_pipeline_succeeds"] else None,
            # GitLab weighs the branch's protection, the caller's role and admin rights; access levels alone miss admins
            "can_merge": mr["user"]["can_merge"],
            "mergeable": not mr["has_conflicts"],
            "pipeline": as_run(pipeline) if pipeline and pipeline["sha"] == mr["sha"] else None,
            "created_at": mr["created_at"], "merged_at": mr["merged_at"], "merge_commit_sha": mr["merge_commit_sha"]}


def tip(branch):
    """A branch's latest commit: its sha and when it was made"""
    commit = api(f"repository/branches/{quote(branch, safe='')}")["commit"]
    return commit["id"], commit["committed_date"]


def contains(sha, commit):
    """Whether the commit sha has commit in its history"""
    return api(f"repository/merge_base?refs[]={sha}&refs[]={commit}")["id"] == commit


def marked_ready(iid, *, latest):
    """When the merge request was first or last marked ready, or None if it never was a draft"""
    notes = api(f"merge_requests/{iid}/notes?sort={'desc' if latest else 'asc'}&order_by=created_at&per_page=100")
    return next((n["created_at"] for n in notes if n["system"] and n["body"] == READY_NOTE), None)


def notes(iid):
    """All the merge request's notes"""
    page, found = 1, []
    while batch := api(f"merge_requests/{iid}/notes?per_page=100&page={page}"):
        found += batch
        if len(batch) < 100:
            break
        page += 1
    return found


def access_level(user_id):
    """The user's access level in the project, inherited ones included; 0 for someone outside it"""
    result = plyline.execute("glab", "api", f"{PROJECT}/members/all/{user_id}", quiet=True)
    return json.loads(result.out)["access_level"] if result.ok else 0


def merge_when_green(iid, sha):
    """Turns on auto-merge for that head; returns "merged" when GitLab merged at once, "on", or why GitLab refused"""
    result = plyline.execute("glab", "api", "-X", "PUT", f"{PROJECT}/merge_requests/{iid}/merge",
                            "-f", "auto_merge=true", "-f", f"sha={sha}", quiet=True)
    # 405 while GitLab still checks the merge request after a push; the others when it moved meanwhile
    if not result.ok and re.search(r"\(HTTP (405|406|409|422)\)", result.err):
        return result.err.strip()
    if not result.ok:
        sys.stderr.write(result.err)
        raise plyline.CommandFailed(f"glab api merge_requests/{iid}/merge exited with {result.code}")
    return "merged" if json.loads(result.out)["state"] == "merged" else "on"


def merge_when_checked(iid, sha):
    """merge_when_green, once GitLab has checked whether the merge request can merge"""
    every = int(plyline.setting("EVERY", "30"))
    end = time.time() + CHECKING_S
    # GitLab answers 405 while it checks a merge request it just opened or that just got a push
    while "(HTTP 405)" in (merge := merge_when_green(iid, sha)) and time.time() < end:
        time.sleep(every)
    return merge


def cancel_auto_merge(iid):
    plyline.execute("glab", "api", "-X", "POST", f"{PROJECT}/merge_requests/{iid}/cancel_merge_when_pipeline_succeeds",
                   quiet=True)


def update_branch(branch, head, base):
    """Merges the integration branch into a merge request's branch with a merge commit and pushes it, without
    touching any worktree. Returns None when it worked, CONFLICT, or git's error.

    GitLab's API only rebases, which rewrites the branch under the agents' git pull --no-rebase.
    """
    listed = plyline.execute("git", "ls-remote", "origin", f"refs/heads/{base}", quiet=True)
    if not listed.ok or not listed.out.strip():
        return listed.err.strip() or f"origin has no {base}"
    base_sha = listed.out.split()[0]
    # Only the objects: worktrees share their refs, and another wait.py may be fetching at the same moment
    fetched = plyline.execute("git", "fetch", "-q", "--no-write-fetch-head", "--refmap=", "origin",
                             f"refs/heads/{base}", f"refs/heads/{branch}", quiet=True)
    if not fetched.ok:
        return fetched.err.strip()
    tree = plyline.execute("git", "merge-tree", "--write-tree", head, base_sha, quiet=True)
    if tree.code == 1:
        return CONFLICT
    if not tree.ok:
        return (tree.err or tree.out).strip()
    commit = plyline.execute("git", "commit-tree", tree.out.split()[0], "-p", head, "-p", base_sha,
                            "-m", f"Merge branch '{base}' into {branch}", quiet=True)
    if not commit.ok:
        return commit.err.strip()
    pushed = plyline.execute("git", "push", "-q", "origin", f"{commit.out.strip()}:refs/heads/{branch}",
                            f"--force-with-lease=refs/heads/{branch}:{head}", quiet=True)
    return None if pushed.ok else pushed.err.strip()
