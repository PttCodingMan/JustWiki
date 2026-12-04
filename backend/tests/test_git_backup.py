import sqlite3
import subprocess
import sys
import zipfile
from datetime import timedelta
from pathlib import Path

import pytest

from app.config import settings
from app.database import boot_db_context
from app.services import git_backup
from tests.git_http_server import GitHttpServer

TOKEN = "s3cret-token-value"


@pytest.fixture(autouse=True)
async def _reset_git_backup_state(db, tmp_path, monkeypatch):
    # 本機的 git 工作庫放在 DATA_DIR 底下，測試時改到暫存目錄
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(settings, "DATA_DIR", str(data_dir))
    yield
    # 還原會關掉測試綁定的連線，要綁一條新的
    async with boot_db_context() as conn:
        await conn.execute("DELETE FROM site_settings WHERE key LIKE 'git_backup_%'")
        await conn.commit()
    git_backup.reset_state()


@pytest.fixture
def git_server(tmp_path):
    root = tmp_path / "remotes"
    root.mkdir()
    server = GitHttpServer(root, TOKEN)
    server.start()
    yield server
    server.stop()


@pytest.fixture
async def remote(admin_client, git_server):
    git_server.create_repo("wiki.git")
    url = f"{git_server.base_url}/wiki.git"
    res = await admin_client.put(
        "/api/backup/git", json={"remote": url, "branch": "main", "token": TOKEN}
    )
    assert res.status_code == 200, res.text
    return url


def _git(*args: str, cwd: Path | None = None) -> str:
    return subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=True, check=True
    ).stdout.strip()


def _remote_head(git_server) -> str | None:
    repo = git_server.root / "wiki.git"
    result = subprocess.run(
        ["git", "rev-parse", "--verify", "-q", "refs/heads/main"],
        cwd=repo, capture_output=True, text=True,
    )
    return result.stdout.strip() or None


def _clone(git_server, dest: Path) -> Path:
    _git("clone", "-q", str(git_server.root / "wiki.git"), str(dest))
    return dest


def _all_files(root: Path) -> list[str]:
    return sorted(
        str(p.relative_to(root)) for p in root.rglob("*") if p.is_file() and ".git" not in p.parts
    )


async def test_defaults_are_off_with_no_remote(admin_client):
    res = await admin_client.get("/api/backup/git")
    assert res.status_code == 200
    body = res.json()
    assert body["enabled"] is False
    assert body["remote"] == ""
    assert body["branch"] == "main"
    assert body["interval_hours"] == 24
    assert body["token_set"] is False
    assert body["last_success_at"] is None
    assert body["last_commit"] is None
    assert body["error"] is None


async def test_git_backup_is_admin_only(auth_client, client):
    assert (await auth_client.get("/api/backup/git")).status_code == 403
    assert (await auth_client.put("/api/backup/git", json={"branch": "x"})).status_code == 403
    assert (await auth_client.post("/api/backup/git/run")).status_code == 403
    assert (await client.get("/api/backup/git")).status_code == 401


async def test_settings_are_saved_and_the_token_is_never_returned(admin_client, client):
    res = await admin_client.put(
        "/api/backup/git",
        json={
            "enabled": True,
            "remote": "https://git.example.com/team/wiki-backup.git",
            "branch": "backups",
            "token": TOKEN,
            "interval_hours": 6,
        },
    )
    assert res.status_code == 200
    body = (await admin_client.get("/api/backup/git")).json()
    assert body["enabled"] is True
    assert body["remote"] == "https://git.example.com/team/wiki-backup.git"
    assert body["branch"] == "backups"
    assert body["interval_hours"] == 6
    assert body["token_set"] is True
    assert TOKEN not in res.text
    assert TOKEN not in str(body)
    public = (await client.get("/api/settings")).text
    assert TOKEN not in public and "wiki-backup" not in public


async def test_omitted_token_is_kept_and_empty_token_clears_it(admin_client):
    await admin_client.put("/api/backup/git", json={"remote": "https://h/r.git", "token": TOKEN})
    await admin_client.put("/api/backup/git", json={"branch": "other"})
    assert (await admin_client.get("/api/backup/git")).json()["token_set"] is True
    await admin_client.put("/api/backup/git", json={"token": ""})
    assert (await admin_client.get("/api/backup/git")).json()["token_set"] is False


@pytest.mark.parametrize(
    "url",
    [
        "git@github.com:team/wiki.git",
        "ssh://git@github.com/team/wiki.git",
        "file:///tmp/wiki.git",
        "ext::sh -c touch% /tmp/pwned",
        "/tmp/wiki.git",
        "https://user:password@github.com/team/wiki.git",
        "https:///no-host.git",
    ],
)
async def test_remote_must_be_an_http_url_without_a_password(admin_client, url):
    res = await admin_client.put("/api/backup/git", json={"remote": url})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "remote_invalid"
    assert (await admin_client.get("/api/backup/git")).json()["remote"] == ""


@pytest.mark.parametrize("branch", ["", "a b", "-main", "a..b", "main.lock", "x~1"])
async def test_branch_must_be_a_valid_name(admin_client, branch):
    res = await admin_client.put("/api/backup/git", json={"branch": branch})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "branch_invalid"


async def test_enabling_requires_a_remote(admin_client):
    res = await admin_client.put("/api/backup/git", json={"enabled": True})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "remote_required"


async def test_plain_http_remote_warns(admin_client):
    await admin_client.put("/api/backup/git", json={"remote": "HTTP://gitea.lan/team/wiki.git"})
    assert "insecure_remote" in (await admin_client.get("/api/backup/git")).json()["warnings"]
    await admin_client.put("/api/backup/git", json={"remote": "https://gitea.lan/team/wiki.git"})
    assert (await admin_client.get("/api/backup/git")).json()["warnings"] == []


async def test_run_without_a_remote_is_refused(admin_client):
    res = await admin_client.post("/api/backup/git/run")
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "remote_required"


async def test_run_pushes_database_media_and_readable_pages(
    admin_client, remote, git_server, tmp_path
):
    parent = (await admin_client.post(
        "/api/pages", json={"title": "Handbook", "content_md": "# Handbook\n\nWelcome."}
    )).json()
    child = (await admin_client.post(
        "/api/pages",
        json={"title": 'Deploy "steps"', "content_md": "Run it.", "parent_id": parent["id"]},
    )).json()
    await admin_client.post(f"/api/pages/{child['slug']}/tags", json={"name": "ops"})
    gone = (await admin_client.post("/api/pages", json={"title": "Gone", "content_md": "x"})).json()
    await admin_client.delete(f"/api/pages/{gone['slug']}")
    upload = (await admin_client.post(
        "/api/media/upload", files={"file": ("pic.png", b"png bytes", "image/png")}
    )).json()

    res = await admin_client.post("/api/backup/git/run")

    assert res.status_code == 200, res.text
    body = res.json()
    head = _remote_head(git_server)
    assert head and body["last_commit"] == head
    assert body["last_success_at"]
    assert body["error"] is None

    clone = _clone(git_server, tmp_path / "clone")
    files = _all_files(clone)
    assert {"just-wiki.sql", "README.md", "restore.py", ".gitattributes"} <= set(files)
    assert f"media/{upload['filename']}" in files
    assert (clone / "media" / upload["filename"]).read_bytes() == b"png bytes"
    assert f"pages/{gone['slug']}.md" not in files

    page = (clone / "pages" / f"{child['slug']}.md").read_text()
    assert page.startswith("---\n")
    assert 'title: "Deploy \\"steps\\""' in page
    assert f"parent: {parent['slug']}" in page
    assert 'tags: ["ops"]' in page
    assert page.endswith("---\n\nRun it.\n")

    dump = (clone / "just-wiki.sql").read_text()
    assert "Handbook" in dump
    assert "PRAGMA user_version" in dump
    assert "search_index" not in dump
    assert (clone / ".gitattributes").read_text() == "* -text\n"


async def test_unchanged_wiki_makes_no_new_commit(admin_client, remote, git_server):
    await admin_client.post("/api/backup/git/run")
    first = _remote_head(git_server)

    res = await admin_client.post("/api/backup/git/run")

    assert res.status_code == 200
    assert _remote_head(git_server) == first
    assert res.json()["last_commit"] == first


async def test_changes_make_one_commit_on_top_of_the_last(
    admin_client, remote, git_server, tmp_path
):
    page = (await admin_client.post("/api/pages", json={"title": "Temp", "content_md": "a"})).json()
    await admin_client.post("/api/backup/git/run")
    first = _remote_head(git_server)

    await admin_client.delete(f"/api/pages/{page['slug']}")
    await admin_client.post("/api/backup/git/run")

    second = _remote_head(git_server)
    repo = git_server.root / "wiki.git"
    assert second != first
    assert _git("rev-parse", f"{second}^", cwd=repo) == first
    assert f"pages/{page['slug']}.md" not in _git("ls-tree", "-r", "--name-only", second, cwd=repo)


async def test_commits_build_on_history_already_on_the_remote(
    admin_client, remote, git_server, tmp_path
):
    seed = tmp_path / "seed"
    _git("init", "-q", "-b", "main", str(seed))
    (seed / "notes.txt").write_text("existing")
    _git("add", ".", cwd=seed)
    _git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "seed", cwd=seed)
    _git("push", "-q", str(git_server.root / "wiki.git"), "main", cwd=seed)
    existing = _remote_head(git_server)

    res = await admin_client.post("/api/backup/git/run")

    assert res.status_code == 200, res.text
    head = _remote_head(git_server)
    repo = git_server.root / "wiki.git"
    assert _git("rev-parse", f"{head}^", cwd=repo) == existing
    # 遠端是 JustWiki 專用的備份 repo，內容整個換成這次的備份
    assert "notes.txt" not in _git("ls-tree", "-r", "--name-only", head, cwd=repo)


async def test_push_to_a_new_branch_creates_it(admin_client, git_server):
    repo = git_server.create_repo("wiki.git")
    await admin_client.put(
        "/api/backup/git",
        json={"remote": f"{git_server.base_url}/wiki.git", "branch": "wiki/backups", "token": TOKEN},
    )

    res = await admin_client.post("/api/backup/git/run")

    assert res.status_code == 200, res.text
    assert _git("rev-parse", "refs/heads/wiki/backups", cwd=repo) == res.json()["last_commit"]


async def test_the_token_stays_out_of_the_repo_the_dump_and_the_disk(
    admin_client, remote, git_server, tmp_path
):
    res = await admin_client.post("/api/backup/git/run")
    assert res.status_code == 200, res.text
    assert any(h.startswith("Basic ") for h in git_server.auth_headers)

    clone = _clone(git_server, tmp_path / "clone")
    for name in _all_files(clone):
        assert TOKEN not in (clone / name).read_text(errors="replace"), name
    for path in Path(settings.DATA_DIR).rglob("*"):
        if path.is_file():
            assert TOKEN.encode() not in path.read_bytes(), path


async def test_wrong_token_fails_and_reports_without_leaking_it(admin_client, remote, git_server):
    await admin_client.post("/api/backup/git/run")
    good = (await admin_client.get("/api/backup/git")).json()
    await admin_client.put("/api/backup/git", json={"token": "wrong-token"})

    res = await admin_client.post("/api/backup/git/run")

    assert res.status_code == 500
    assert res.json()["detail"]["code"] == "backup_failed"
    assert "wrong-token" not in res.text
    body = (await admin_client.get("/api/backup/git")).json()
    assert body["error"]["message"] and body["error"]["at"]
    assert "wrong-token" not in str(body)
    assert body["last_commit"] == good["last_commit"]


async def test_success_clears_the_previous_error(admin_client, remote, git_server):
    await admin_client.put("/api/backup/git", json={"token": "wrong-token"})
    await admin_client.post("/api/backup/git/run")
    await admin_client.put("/api/backup/git", json={"token": TOKEN})

    body = (await admin_client.post("/api/backup/git/run")).json()

    assert body["error"] is None


async def test_scheduled_check_does_nothing_when_disabled(admin_client, remote, git_server):
    assert await git_backup.run_if_due() is False
    assert _remote_head(git_server) is None


async def test_scheduled_check_runs_then_waits_for_the_interval(
    admin_client, remote, git_server, monkeypatch
):
    await admin_client.put("/api/backup/git", json={"enabled": True, "interval_hours": 12})
    assert await git_backup.run_if_due() is True
    assert _remote_head(git_server)
    assert await git_backup.run_if_due() is False

    later = git_backup._now() + timedelta(hours=13)
    monkeypatch.setattr(git_backup, "_now", lambda: later)
    assert await git_backup.run_if_due() is True


async def test_scheduled_check_does_not_retry_right_after_a_failure(
    admin_client, remote, git_server, monkeypatch
):
    await admin_client.put("/api/backup/git", json={"enabled": True, "token": "wrong-token"})
    assert await git_backup.run_if_due() is False
    assert (await admin_client.get("/api/backup/git")).json()["error"]
    await admin_client.put("/api/backup/git", json={"token": TOKEN})
    assert await git_backup.run_if_due() is False

    later = git_backup._now() + timedelta(hours=1, minutes=1)
    monkeypatch.setattr(git_backup, "_now", lambda: later)
    assert await git_backup.run_if_due() is True


async def test_last_success_survives_a_restart(admin_client, remote, git_server):
    commit = (await admin_client.post("/api/backup/git/run")).json()["last_commit"]
    git_backup.reset_state()

    body = (await admin_client.get("/api/backup/git")).json()

    assert body["last_commit"] == commit
    assert body["last_success_at"]


# ── 從 git 全站還原 ──────────────────────────────────────────────────────

# 還原後由 init_db 重建的索引，以及刻意不備份的 token
_NOT_COMPARED = ("search_index",)


def _snapshot_tables(db_path: Path) -> dict[str, list]:
    conn = sqlite3.connect(db_path)
    try:
        names = [
            r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_stat%'"
            )
            if not r[0].startswith(_NOT_COMPARED)
        ]
        tables = {
            name: sorted(map(repr, conn.execute(f'SELECT * FROM "{name}"'))) for name in names
        }
        tables["__schema__"] = sorted(
            map(repr, conn.execute(
                "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'search_index%'"
            ))
        )
        tables["__user_version__"] = conn.execute("PRAGMA user_version").fetchone()[0]
    finally:
        conn.close()
    return tables


def _copy_live_db(dest: Path) -> Path:
    src = sqlite3.connect(settings.DB_PATH)
    dst = sqlite3.connect(dest)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    return dest


@pytest.fixture
def pre_restore_cleanup():
    yield
    Path(settings.DB_PATH).with_suffix(".db.pre-restore").unlink(missing_ok=True)


async def _populate_wiki(admin_client) -> dict:
    user = (await admin_client.post(
        "/api/users", json={"username": "restore-viewer", "password": "Restore-pass-123", "role": "viewer"}
    )).json()
    root = (await admin_client.post(
        "/api/pages", json={"title": "Restore root", "content_md": "root body with zebra"}
    )).json()
    child = (await admin_client.post(
        "/api/pages",
        json={"title": "Restore child", "content_md": "see [[%s|root]]" % root["slug"],
              "parent_id": root["id"]},
    )).json()
    await admin_client.put(
        f"/api/pages/{child['slug']}",
        json={"content_md": "edited child, line 1\r\nline 2\n", "base_version": child["version"]},
    )
    await admin_client.post(f"/api/pages/{root['slug']}/tags", json={"name": "restore-tag"})
    await admin_client.post(f"/api/pages/{root['slug']}/comments", json={"content": "a comment"})
    await admin_client.put(
        f"/api/pages/{root['slug']}/acl",
        json={"rows": [{"principal_type": "user", "principal_id": user["id"], "permission": "read"}]},
    )
    upload = (await admin_client.post(
        "/api/media/upload", files={"file": ("photo.png", bytes(range(256)) * 4, "image/png")}
    )).json()
    return {"root": root, "child": child, "media": upload["filename"]}


async def test_full_site_restore_from_git(
    admin_client, remote, git_server, tmp_path, pre_restore_cleanup
):
    created = await _populate_wiki(admin_client)
    media_path = Path(settings.MEDIA_DIR) / created["media"]
    media_bytes = media_path.read_bytes()

    res = await admin_client.post("/api/backup/git/run")
    assert res.status_code == 200, res.text
    before = _snapshot_tables(_copy_live_db(tmp_path / "before.db"))

    # 備份之後的變動：還原後都要消失
    await admin_client.post("/api/pages", json={"title": "After backup", "content_md": "x"})
    await admin_client.delete(f"/api/pages/{created['child']['slug']}")
    media_path.unlink()

    clone = _clone(git_server, tmp_path / "clone")
    subprocess.run([sys.executable, "restore.py"], cwd=clone, check=True)
    zip_path = clone / "just-wiki-backup.zip"
    with zipfile.ZipFile(zip_path) as zf:
        assert "just-wiki.db" in zf.namelist()

    res = await admin_client.post(
        "/api/backup/restore",
        files={"file": ("just-wiki-backup.zip", zip_path.read_bytes(), "application/zip")},
    )
    assert res.status_code == 200, res.text

    after = _snapshot_tables(_copy_live_db(tmp_path / "after.db"))
    token_rows = [r for r in before["site_settings"] if "git_backup_token" in r]
    assert token_rows, "the token was saved before the backup"
    before["site_settings"] = [r for r in before["site_settings"] if r not in token_rows]
    assert after == before
    assert media_path.read_bytes() == media_bytes

    titles = [p["title"] for p in (await admin_client.get("/api/pages")).json()["pages"]]
    assert "Restore child" in titles and "After backup" not in titles
    hits = (await admin_client.get("/api/search", params={"q": "zebra"})).json()
    assert any(h["slug"] == created["root"]["slug"] for h in hits["results"])
