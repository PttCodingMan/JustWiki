"""Shared by the Plyline scripts: the changes a person reads first, because an agent can turn its own PR green with them.

An agent's PR runs the CI files and tests the PR itself brings. promote.py and hotfix.py mark these changes in their
lists. wait.py stops a PR with them until its Risk line says why, and one that removes more tests than it adds, or
adds a marker that skips tests or runs only some, until a person approves it.
"""
import hashlib
import re
import sys
from collections import Counter
from difflib import SequenceMatcher
from typing import NamedTuple

import plyline

# Test runner config files can turn tests off for the whole repo. Files that also hold other settings, such as
# pyproject.toml or package.json, are left to each repo: every dependency bump would need a Risk line.
# :(glob) makes **/ match at any depth, the root included, and * stop at a /
RISK_PATHS = (".github/ plyline/ .gitlab-ci.yml :(glob)**/conftest.py :(glob)**/pytest.ini :(glob)**/jest.config.*"
              " :(glob)**/vitest.config.*")
# Where the common languages and test runners keep tests
TEST_FILES = [f":(glob)**/{name}" for name in (
    "test/**", "tests/**", "__tests__/**", "spec/**", "test_*", "*_test.*", "*_spec.*", "*.test.*", "*.spec.*",
    "*Test.*", "*Tests.*")]
# git shows a changed line as removed and added again; an added line this close to a removed one is that change.
# A new import or another expected value scores above 0.9, an assertion turned into assertTrue(True) or pass below 0.6.
SIMILAR = 0.75
APPROVED = "plyline-approved"

# The languages whose tests are counted, by file extension. Others, such as C#, PHP, Swift or C++, only go on record.
LANGUAGES = {"py": "python", "go": "go", "rs": "rust", "rb": "ruby", "java": "jvm", "kt": "jvm", "kts": "jvm",
             **dict.fromkeys(("js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts"), "js")}
# Each is matched at the start of a line, after its indentation, so a test commented out counts as removed.
# A group, where there is one, is the test's name.
DECLARATIONS = {
    "python": [r"(?:async\s+)?def\s+(test\w*)\s*\("],
    # Not it.skip, it.todo, xit and the like, which declare a test that doesn't run
    "js": [r"(?:it|test)(?:\.concurrent)?(?:\.each)?\s*[(`]"],
    "go": [r"func\s+(Test\w*)\s*\("],
    "jvm": [r"@(?:Test|ParameterizedTest)\b"],
    "rust": [r"#\[(?:\w+::)*test\b"],
    "ruby": [r"def\s+(test_\w*)", r"(?:it|test)\s"],
}
# Annotations name the function on the next line; the others name the test in their first quoted text
ANNOTATED = ("jvm", "rust")
# A call that skips from inside a test often follows a condition on its line, so it counts anywhere but in a comment
MARKERS = {
    "python": r"@(?:pytest\.mark\.(?:skip|xfail)|(?:unittest\.)?skip(?:If|Unless)?\b)"
              r"|pytestmark\s*=.*\bmark\.(?:skip|xfail)"
              r"|(?!#)(?:.*[^\w.])?(?:self\.skipTest|pytest\.skip)\s*\(",
    "js": r"(?:(?:test\.describe|it|test|describe)(?:\.concurrent)?\.(?:skip|skipIf|runIf)|x(?:it|test|describe))\b"
          r"|[\w.]+\.only\s*\(|(?!//)(?:.*[^\w.])?this\.skip\s*\(",
    "go": r"\w+\.Skip(?:f|Now)?\s*\(",
    "jvm": r"@(?:Disabled|Ignore)\b",
    "rust": r"#\[ignore\b",
    "ruby": r"(?:skip|xit)\b",
}
QUOTED = re.compile(r"""(['"`])(.+?)\1""")
CALLED = re.compile(r"(\w+)\s*\(")
# The escapes git writes in a quoted file name, besides a backslash and three octal digits for a byte
ESCAPES = {b"a": b"\a", b"b": b"\b", b"t": b"\t", b"n": b"\n", b"v": b"\v", b"f": b"\f", b"r": b"\r", b'"': b'"',
           b"\\": b"\\"}


def paths():
    return plyline.setting("RISK_PATHS", RISK_PATHS).split()


def changed_files(old, new, pathspecs):
    """The files changed from old to new under these pathspecs, each with the number of lines it removed"""
    # Without rename detection a moved test shows as removed, which is right: CI may not run it in its new place.
    # The root commit has no parent to compare with.
    # -z keeps names as they are; otherwise git quotes non-ASCII ones, and they no longer match as a pathspec
    out = plyline.execute("git", "diff", "--numstat", "-z", "--no-renames", old, new, "--", *pathspecs,
                         quiet=True).out
    files = [record.split("\t", 2) for record in out.split("\0") if record]
    return {path: 0 if removed == "-" else int(removed) for _, removed, path in files}


def removed_lines(old, new, path):
    """The lines removed from this file from old to new that no added line in the same hunk resembles"""
    diff = plyline.run("git", "diff", "-U0", "--no-renames", old, new, "--", f":(literal){path}")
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


def hits(old, new, risk_paths):
    """The files to read first from old to new, each with the test lines it lost: files under the risky paths
    (0 lost unless it is also a test), and tests that lost lines"""
    found = dict.fromkeys(changed_files(old, new, risk_paths), 0)
    # Every feature adds tests, so only removed lines stand out
    for path, removed in changed_files(old, new, TEST_FILES).items():
        if removed and (lost := removed_lines(old, new, path)):
            found[path] = lost
    return found


def language(path):
    name = path.rpartition("/")[2]
    return LANGUAGES.get(name.rpartition(".")[2]) if "." in name else None


def declaration(path, line, following):
    """The name of the test the line declares, or None; following is the next line, for an annotation's function"""
    lang = language(path)
    text = line.strip()
    for pattern in DECLARATIONS.get(lang, []):
        found = re.match(pattern, text)
        if not found:
            continue
        if found.groups():
            return found[1]
        named = CALLED.search(following) if lang in ANNOTATED else QUOTED.search(text)
        return named[1 if lang in ANNOTATED else 2] if named else text
    return None


def marker(path, line):
    """Whether the line skips tests or runs only some"""
    pattern = MARKERS.get(language(path))
    return bool(pattern and re.match(pattern, line.lstrip()))


class Tests(NamedTuple):
    """The tests a change declares and no longer declares, and the markers it adds, each as (path, name or line)"""
    added: list
    removed: list
    markers: list

    def without(self, paths):
        return Tests(*([(path, x) for path, x in found if path not in paths] for found in self))

    def touched(self):
        """The files that lose a test or gain a marker"""
        return {path for path, _ in self.removed + self.markers}

    def lost(self):
        """The removed tests whose names the change doesn't declare again, in the same file or another"""
        again = Counter(name for _, name in self.added)
        lost = []
        for path, name in self.removed:
            if again[name]:
                again[name] -= 1
            else:
                lost.append((path, name))
        return lost

    def blocks(self):
        """Whether a person approves the change: it removes more tests than it adds, or adds a marker"""
        return len(self.removed) > len(self.added) or bool(self.markers)

    def losing(self):
        """The files that lose more tests than they gain, or gain a marker"""
        net = Counter(path for path, _ in self.removed)
        net.subtract(path for path, _ in self.added)
        return {path for path, count in net.items() if count > 0} | {path for path, _ in self.markers}


def test_changes(old, new):
    """The tests the change from old to new declares and no longer declares, in the languages it reads"""
    # Without rename detection a moved test shows as removed here and added there, so it nets out
    diff = plyline.execute("git", "-c", "core.quotepath=off", "diff", "-U0", "--no-renames", "--no-color", old, new,
                           "--", *TEST_FILES, quiet=True).out
    tests = Tests([], [], [])
    for path, hunk in hunks(diff):
        if not language(path):
            continue
        for sign, found in (("-", tests.removed), ("+", tests.added)):
            lines = [line[1:] for line in hunk if line.startswith(sign)]
            for i, line in enumerate(lines):
                name = declaration(path, line, lines[i + 1] if i + 1 < len(lines) else "")
                if name:
                    found.append((path, name))
                if sign == "+" and marker(path, line):
                    tests.markers.append((path, line.strip()))
    return tests


def hunks(diff):
    """Each hunk of a diff, as the file it changes and its lines"""
    path = old_name = None
    lines = None  # None outside a hunk, in a file's header
    for line in diff.split("\n"):
        if line.startswith("diff --git ") or line.startswith("@@"):
            if lines:
                yield path, lines
            lines = [] if line.startswith("@@") else None
        elif lines is not None:
            lines.append(line)
        elif line.startswith("--- "):
            old_name = unquoted(line[4:].rstrip("\t"))
        elif line.startswith("+++ "):
            new_name = unquoted(line[4:].rstrip("\t"))
            # a/ and b/ go before the names; a deleted file has only its old name
            path = (old_name if new_name == "/dev/null" else new_name)[2:]
    if lines:
        yield path, lines


def unquoted(name):
    """A file name from a diff header as it is"""
    # git quotes a name with ", \ or a control character even with core.quotepath=off
    if not name.startswith('"'):
        return name
    raw = re.sub(rb"\\([0-7]{3}|.)", lambda m: bytes([int(m[1], 8)]) if len(m[1]) == 3 else ESCAPES[m[1]],
                 name[1:-1].encode("utf-8"))
    return raw.decode("utf-8")


def record(old, new, found=None, tests=None):
    """The changes whose reason goes on record, each as the lists describe it: files under the risky paths, tests
    that lost lines, and when a person has to approve the change, the files that make it so"""
    found = hits(old, new, paths()) if found is None else found
    tests = test_changes(old, new) if tests is None else tests
    files = set(found) | (tests.losing() if tests.blocks() else set())
    lost = tests.lost()
    described = {}
    for path in sorted(files):
        notes = [f"test lines removed: {found[path]}"] if found.get(path) else []
        names = [name for where, name in lost if where == path]
        if names:
            notes.append(f"tests removed: {', '.join(names)}")
        notes += [f"marker added: {line}" for where, line in tests.markers if where == path]
        described[path] = f"{path} ({'; '.join(notes)})" if notes else path
    return described


def blob(commit, path):
    """The file's object id in the commit, or None when the commit doesn't have it"""
    found = plyline.execute("git", "rev-parse", "--verify", "-q", f"{commit}:{path}", quiet=True)
    return found.out.strip() if found.ok else None


def fail(message):
    print(message, file=sys.stderr)
    raise plyline.CommandFailed(message)


def remote_tips(remote, refs):
    """The latest commit of each of these refs on the remote"""
    listed = plyline.execute("git", "ls-remote", remote, *refs, quiet=True)
    tips = {ref: sha for sha, ref in (line.split("\t") for line in listed.out.splitlines()) if ref in refs}
    if not listed.ok or len(tips) != len(refs):
        names = [ref.removeprefix("refs/heads/") for ref in refs]
        fail(f"Can't read {' and '.join([', '.join(names[:-1]), names[-1]] if len(names) > 1 else names)}"
             f" from {remote}: {listed.err.strip()}")
    return tips


def fetch(head, head_ref, branches, branch):
    """Fetches the branches' tips, and the head unless it is here already, without writing refs. Returns the tips, or
    None while the PR's branch (a remote and a ref there) holds another commit than the head the forge shows.

    Worktrees share their refs, and another script may be fetching at the same moment.
    """
    if plyline.run("git", "rev-parse", "--is-shallow-repository").strip() == "true":
        fail("This clone is shallow, so the PR's changes can't be compared with its base: run git fetch --unshallow")
    remote, ref = branch
    refs = [f"refs/heads/{b}" for b in branches]
    tips = remote_tips("origin", refs + [ref] if remote == "origin" else refs)
    tip = tips[ref] if remote == "origin" else remote_tips(remote, [ref])[ref]
    if not plyline.execute("git", "cat-file", "-e", f"{head}^{{commit}}", quiet=True).ok:
        refs.append(head_ref)
    fetched = plyline.execute("git", "fetch", "-q", "--no-write-fetch-head", "--refmap=", "origin", *refs, quiet=True)
    if not fetched.ok:
        fail(f"Can't fetch the PR's head and its base: {fetched.err.strip()}")
    shown = plyline.execute("git", "rev-parse", "--verify", "-q", f"{head}^{{commit}}", quiet=True)
    if not shown.ok:
        fail(f"The PR's head {head} isn't on origin's {head_ref}")
    if shown.out.strip() != tip:
        return None
    return {b: tips[f"refs/heads/{b}"] for b in branches}


class Check(NamedTuple):
    old: str  # where the PR's changes start on $BASE
    record: dict  # the changes whose reason goes on record, as the lists describe them
    tests: Tests  # the tests the PR declares and no longer declares, and the markers it adds


def check(head, head_ref, branch, base, prod):
    """What the PR's head changes that goes on record or needs a person, against $BASE as the PR changes it; None
    while the forge doesn't show the branch's latest commit yet.

    Two kinds of file are left out, as content a person already let in, or as a change taken back whole.
    """
    tips = fetch(head, head_ref, [base, prod], branch)
    if tips is None:
        return None
    old = plyline.run("git", "merge-base", tips[base], head).strip()
    promoted = plyline.run("git", "merge-base", tips[prod], tips[base]).strip()
    found, tests = hits(old, head, paths()), test_changes(old, head)
    exempt = {path for path in set(found) | tests.touched()
              if from_prod(head, path, tips[prod], promoted) or reverted(head, path, tips[prod], tips[base])}
    found = {path: lost for path, lost in found.items() if path not in exempt}
    tests = tests.without(exempt)
    return Check(old, record(old, head, found, tests), tests)


def from_prod(head, path, prod_tip, promoted):
    """Whether the head brings $PROD's own change to the file, as hotfix.py's PR from $PROD into $BASE does"""
    # $PROD having the same content isn't enough: deleting a test $PROD never had, or taking a test back to $PROD's
    # version while $BASE has newer assertions, would pass too
    return blob(head, path) == blob(prod_tip, path) != blob(promoted, path)


def reverted(head, path, prod_tip, base_tip):
    """Whether the head takes back, whole, a change to the file that reached $BASE but not $PROD.

    A test goes together with the code it came with: deleting one PR's tests while its code stays is still a hit.
    A revert of a PR that later PRs built on, a partial one, or one of a PR merged without a merge commit isn't let
    through.
    """
    commits = plyline.run("git", "log", "--first-parent", "--format=%H", f"{prod_tip}..{base_tip}", "--",
                          f":(literal){path}").split()
    return any(blob(commit, path) != blob(prod_tip, path) and taken_back(head, commit) for commit in commits)


def taken_back(head, commit):
    """Whether every file the commit changed has, at head, the content it had before the commit"""
    out = plyline.run("git", "diff", "--name-only", "-z", "--no-renames", f"{commit}^1", commit)
    return all(blob(head, path) == blob(f"{commit}^1", path) for path in out.split("\0") if path)


def digest(old, head, found):
    """A short hash of the PR's own changes to the files, which a Risk line or a person's approval names.

    An update from $BASE leaves it as it is, even one that changes other lines of these files; a change the PR makes
    to one of them, or another file found, changes it.
    """
    changes = [f"{path}\0{own_changes(old, head, path)}" for path in sorted(found)]
    return hashlib.sha256("\0".join(changes).encode("utf-8")).hexdigest()[:8]


def own_changes(old, head, path):
    """The lines the PR adds and removes in the file, or its content at head when git shows no lines, as for a binary"""
    diff = plyline.run("git", "diff", "-U0", "--no-renames", old, head, "--", f":(literal){path}")
    # The file header names blobs and hunk headers line numbers, both of which an update from $BASE changes
    hunks = diff.split("\n@@")[1:]
    return "\n".join(hunk.partition("\n")[2] for hunk in hunks) or blob(head, path) or "deleted"


def on_record(body, digest):
    """Whether the PR body's Risk line starts with this digest and gives a reason"""
    words = (plyline.body_line(body, "Risk") or "").split(None, 1)
    return len(words) == 2 and words[0] == digest


def unrecorded(pr, found, digest, command):
    files = "".join(f"\n  {line}" for line in found.values())
    return (f"PR #{pr} changes files whose reason goes on record before it merges:{files}\n"
            f"It is a draft and auto-merge is off. Write why the PR needs these changes, then run wait.py {pr} again:\n"
            f'  {command} {pr} Risk "{digest} <reason>"')


def unapproved(pr, tests, command):
    why = []
    if len(tests.removed) > len(tests.added):
        why.append(f"removes more tests than it adds (removed {len(tests.removed)}, added {len(tests.added)})")
    if tests.markers:
        why.append("adds markers that skip tests or run only some")
    lost = "".join(f"\n  {path}: {name}" for path, name in tests.lost())
    markers = "".join(f"\n  {path}: {line}" for path, line in tests.markers)
    return (f"PR #{pr} {' and '.join(why)}, so a person approves it before it merges."
            + (f"\nTests removed:{lost}" if lost else "") + (f"\nMarkers added:{markers}" if markers else "")
            + f"\nIt is a draft and auto-merge is off. A person reads these changes and approves them with:\n"
            f"  {command}\nThen run wait.py {pr} again")
