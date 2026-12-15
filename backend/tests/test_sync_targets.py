"""同步目標：把指定範圍的頁面以 jw 的頁面檔格式推到 git repo，給唯讀鏡像站讀。"""
import json
import subprocess
from datetime import timedelta
from pathlib import Path

import pytest

from app.config import settings
from app.database import boot_db_context
from app.services import git_backup, sync_targets
from justwiki_cli.page_file import parse
from tests.git_http_server import GitHttpServer

TOKEN = "sync-s3cret-token"
PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


@pytest.fixture(autouse=True)
async def _isolated_state(db, tmp_path, monkeypatch):
    # 本機的 git 工作庫放在 DATA_DIR 底下，測試時改到暫存目錄
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(settings, "DATA_DIR", str(data_dir))
    yield
    async with boot_db_context() as conn:
        await conn.execute("DELETE FROM sync_targets")
        await conn.execute("DELETE FROM site_settings WHERE key LIKE 'git_backup_%'")
        await conn.commit()
    sync_targets.reset_state()
    git_backup.reset_state()


@pytest.fixture
def git_server(tmp_path):
    root = tmp_path / "remotes"
    root.mkdir()
    server = GitHttpServer(root, TOKEN)
    server.start()
    yield server
    server.stop()


def _git(*args: str, cwd: Path | None = None) -> str:
    return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=True).stdout.strip()


def _head(git_server, repo="mirror.git") -> str | None:
    result = subprocess.run(
        ["git", "rev-parse", "--verify", "-q", "refs/heads/main"],
        cwd=git_server.root / repo, capture_output=True, text=True,
    )
    return result.stdout.strip() or None


def _clone(git_server, dest: Path, repo="mirror.git") -> Path:
    _git("clone", "-q", str(git_server.root / repo), str(dest))
    return dest


def _files(root: Path) -> set[str]:
    return {str(p.relative_to(root)) for p in root.rglob("*") if p.is_file() and ".git" not in p.parts}


async def _page(client, title, content="", parent=None, **extra):
    body = {"title": title, "content_md": content, "parent_id": parent["id"] if parent else None, **extra}
    r = await client.post("/api/pages", json=body)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture
async def site(admin_client, admin_user):
    """docs ─┬─ guide ── deep
             └─ team（自己設了權限）── secret
       outside（範圍外，有自己的圖片）"""
    docs = await _page(admin_client, "Docs", "docs home\n")
    upload = (await admin_client.post("/api/media/upload", files={"file": ("in.png", PNG, "image/png")})).json()
    guide = await _page(
        admin_client, 'Guide "one"',
        f"![shot](/api/media/{upload['filename']})\n", docs,
    )
    deep = await _page(admin_client, "Deep", "deep body\n", guide)
    team = await _page(admin_client, "Team", "team only\n", docs)
    r = await admin_client.put(f"/api/pages/{team['slug']}/acl", json={"rows": [
        {"principal_type": "user", "principal_id": admin_user["user"]["id"], "permission": "manage"},
    ]})
    assert r.status_code == 200, r.text
    secret = await _page(admin_client, "Secret", "secret body\n", team)
    other = (await admin_client.post("/api/media/upload", files={"file": ("out.png", PNG + b"x", "image/png")})).json()
    outside = await _page(admin_client, "Outside", f"![o](/api/media/{other['filename']})\n")
    return {
        "docs": docs, "guide": guide, "deep": deep, "team": team, "secret": secret, "outside": outside,
        "upload": upload, "other": other,
    }


@pytest.fixture
async def target(admin_client, git_server, site):
    git_server.create_repo("mirror.git")
    r = await admin_client.post("/api/sync-targets", json={
        "name": "Docs mirror",
        "remote": f"{git_server.base_url}/mirror.git",
        "token": TOKEN,
        "scope_kind": "subtree",
        "scope_slug": site["docs"]["slug"],
    })
    assert r.status_code == 201, r.text
    return r.json()


# ── 設定 ──


async def test_sync_targets_are_admin_only(auth_client):
    assert (await auth_client.get("/api/sync-targets")).status_code == 403
    r = await auth_client.post("/api/sync-targets", json={
        "name": "x", "remote": "https://git.example.com/x.git", "scope_kind": "public",
    })
    assert r.status_code == 403


async def test_a_target_is_saved_and_its_token_is_never_returned(admin_client, target, site):
    targets = (await admin_client.get("/api/sync-targets")).json()

    assert [t["id"] for t in targets] == [target["id"]]
    saved = targets[0]
    assert saved["name"] == "Docs mirror"
    assert (saved["branch"], saved["scope_kind"], saved["scope_slug"]) == ("main", "subtree", site["docs"]["slug"])
    assert saved["scope_title"] == "Docs"
    assert saved["token_set"] is True
    assert saved["enabled"] is False
    assert TOKEN not in json.dumps(targets)


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"remote": "ssh://git@example.com/x.git"}, "remote_invalid"),
        ({"remote": "https://user:pw@example.com/x.git"}, "remote_invalid"),
        ({"remote": ""}, "remote_required"),
        ({"branch": "bad..name"}, "branch_invalid"),
        ({"name": "  "}, "name_required"),
        ({"scope_kind": "subtree", "scope_slug": "nosuchpg"}, "scope_page_missing"),
    ],
)
async def test_settings_are_checked_before_saving(admin_client, body, code):
    base = {"name": "x", "remote": "https://git.example.com/x.git", "scope_kind": "public"}

    r = await admin_client.post("/api/sync-targets", json={**base, **body})

    assert r.status_code == 400
    assert r.json()["detail"]["code"] == code
    assert (await admin_client.get("/api/sync-targets")).json() == []


async def test_two_targets_cannot_push_to_the_same_branch(admin_client, target):
    r = await admin_client.post("/api/sync-targets", json={
        "name": "again", "remote": target["remote"], "scope_kind": "public",
    })

    assert r.status_code == 409
    assert r.json()["detail"]["code"] == "target_exists"


async def test_an_omitted_token_is_kept_and_an_empty_one_clears_it(admin_client, target):
    r = await admin_client.put(f"/api/sync-targets/{target['id']}", json={"interval_hours": 6, "enabled": True})
    assert r.status_code == 200, r.text
    assert (r.json()["interval_hours"], r.json()["enabled"], r.json()["token_set"]) == (6, True, True)

    r = await admin_client.put(f"/api/sync-targets/{target['id']}", json={"token": ""})

    assert r.json()["token_set"] is False


async def test_a_deleted_target_is_gone(admin_client, target):
    r = await admin_client.delete(f"/api/sync-targets/{target['id']}")

    assert r.status_code == 204
    assert (await admin_client.get("/api/sync-targets")).json() == []
    assert (await admin_client.put(f"/api/sync-targets/{target['id']}", json={"enabled": True})).status_code == 404


async def test_a_plain_http_remote_warns(admin_client, target):
    assert target["warnings"] == ["insecure_remote"]


# ── 匯出 ──


async def test_run_exports_the_subtree_as_page_files_with_its_media(
    admin_client, git_server, target, site, tmp_path
):
    r = await admin_client.post(f"/api/sync-targets/{target['id']}/run")

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["last_commit"] == _head(git_server)
    assert body["last_success_at"] and body["error"] is None
    clone = _clone(git_server, tmp_path / "clone")
    assert _files(clone) == {
        "justwiki-sync.json", ".gitattributes",
        f"{site['docs']['slug']}.md", f"{site['guide']['slug']}.md", f"{site['deep']['slug']}.md",
        f"media/{site['upload']['filename']}",
    }
    assert json.loads((clone / "justwiki-sync.json").read_text()) == {
        "format": 1, "scope": f"subtree:{site['docs']['slug']}",
    }
    guide = parse((clone / f"{site['guide']['slug']}.md").read_text(encoding="utf-8"))
    assert (guide.title, guide.parent, guide.public) == ('Guide "one"', site["docs"]["slug"], False)
    assert guide.content == f"![shot](/api/media/{site['upload']['filename']})\n"
    assert parse((clone / f"{site['docs']['slug']}.md").read_text(encoding="utf-8")).parent is None
    assert (clone / "media" / site["upload"]["filename"]).read_bytes() == PNG


async def test_pages_with_their_own_permissions_are_skipped_with_their_subpages(admin_client, target, site):
    body = (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()

    assert body["exported_count"] == 3
    assert body["skipped"] == [
        {"slug": site["secret"]["slug"], "title": "Secret"},
        {"slug": site["team"]["slug"], "title": "Team"},
    ]


async def test_public_scope_exports_only_public_pages(admin_client, git_server, site, tmp_path):
    git_server.create_repo("public.git")
    await admin_client.put(f"/api/pages/{site['deep']['slug']}", json={"is_public": True})
    target = (await admin_client.post("/api/sync-targets", json={
        "name": "Public", "remote": f"{git_server.base_url}/public.git", "token": TOKEN, "scope_kind": "public",
    })).json()

    r = await admin_client.post(f"/api/sync-targets/{target['id']}/run")

    assert r.status_code == 200, r.text
    clone = _clone(git_server, tmp_path / "clone", "public.git")
    pages = {p for p in _files(clone) if p.endswith(".md")}
    assert f"{site['deep']['slug']}.md" in pages
    assert not pages & {f"{site[k]['slug']}.md" for k in ("docs", "guide", "team", "secret", "outside")}
    # 父頁不在匯出範圍內時不寫 parent，鏡像站上就是頂層頁
    assert parse((clone / f"{site['deep']['slug']}.md").read_text(encoding="utf-8")).parent is None


async def test_unchanged_pages_make_no_new_commit_and_changes_make_one(admin_client, git_server, target, site):
    first = (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()["last_commit"]
    assert (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()["last_commit"] == first

    page = (await admin_client.get(f"/api/pages/{site['deep']['slug']}")).json()
    await admin_client.put(f"/api/pages/{site['deep']['slug']}", json={"content_md": "changed\n", "base_version": page["version"]})
    second = (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()["last_commit"]

    assert second != first
    assert _git("rev-parse", f"{second}^", cwd=git_server.root / "mirror.git") == first


async def test_rebuild_replaces_the_history_with_a_single_commit(admin_client, git_server, target, site):
    await admin_client.post(f"/api/sync-targets/{target['id']}/run")
    page = (await admin_client.get(f"/api/pages/{site['deep']['slug']}")).json()
    await admin_client.put(f"/api/pages/{site['deep']['slug']}", json={"content_md": "v2\n", "base_version": page["version"]})
    await admin_client.post(f"/api/sync-targets/{target['id']}/run")

    r = await admin_client.post(f"/api/sync-targets/{target['id']}/rebuild")

    assert r.status_code == 200, r.text
    repo = git_server.root / "mirror.git"
    assert _git("rev-list", "--count", "main", cwd=repo) == "1"
    assert r.json()["last_commit"] == _head(git_server)


async def test_a_deleted_scope_page_is_reported_as_an_error(admin_client, target, site):
    await admin_client.delete(f"/api/pages/{site['docs']['slug']}")

    r = await admin_client.post(f"/api/sync-targets/{target['id']}/run")

    assert r.status_code == 500
    assert r.json()["detail"]["code"] == "sync_failed"
    assert (await admin_client.get("/api/sync-targets")).json()[0]["error"]["message"]


async def test_a_wrong_token_fails_without_leaking_it(admin_client, git_server, target):
    await admin_client.put(f"/api/sync-targets/{target['id']}", json={"token": "wrong-sync-token"})

    r = await admin_client.post(f"/api/sync-targets/{target['id']}/run")

    assert r.status_code == 500
    assert "wrong-sync-token" not in r.text
    status = (await admin_client.get("/api/sync-targets")).json()[0]
    assert status["error"]["message"] and "wrong-sync-token" not in json.dumps(status)
    assert _head(git_server) is None


async def test_target_tokens_stay_out_of_the_git_backup(admin_client, git_server, target, tmp_path):
    git_server.create_repo("backup.git")
    await admin_client.put("/api/backup/git", json={
        "remote": f"{git_server.base_url}/backup.git", "branch": "main", "token": TOKEN,
    })

    assert (await admin_client.post("/api/backup/git/run")).status_code == 200

    clone = _clone(git_server, tmp_path / "backup", "backup.git")
    dump = (clone / "just-wiki.sql").read_text()
    assert "Docs mirror" in dump
    assert TOKEN not in dump


# ── 排程 ──


async def test_scheduled_check_runs_enabled_targets_then_waits_for_the_interval(
    admin_client, git_server, target, monkeypatch
):
    assert await sync_targets.run_due() == []
    await admin_client.put(f"/api/sync-targets/{target['id']}", json={"enabled": True, "interval_hours": 12})

    assert await sync_targets.run_due() == [target["id"]]
    assert _head(git_server)
    assert await sync_targets.run_due() == []

    later = sync_targets._now() + timedelta(hours=13)
    monkeypatch.setattr(sync_targets, "_now", lambda: later)
    assert await sync_targets.run_due() == [target["id"]]


async def test_scheduled_check_waits_before_retrying_a_failed_target(admin_client, git_server, target, monkeypatch):
    await admin_client.put(f"/api/sync-targets/{target['id']}", json={"enabled": True, "token": "wrong-sync-token"})
    assert await sync_targets.run_due() == []
    await admin_client.put(f"/api/sync-targets/{target['id']}", json={"token": TOKEN})
    assert await sync_targets.run_due() == []

    later = sync_targets._now() + timedelta(hours=1, minutes=1)
    monkeypatch.setattr(sync_targets, "_now", lambda: later)
    assert await sync_targets.run_due() == [target["id"]]


async def test_last_success_survives_a_restart(admin_client, target):
    commit = (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()["last_commit"]
    sync_targets.reset_state()

    status = (await admin_client.get("/api/sync-targets")).json()[0]

    assert status["last_commit"] == commit
    assert status["last_success_at"]


# ── 靜態網站 ──


@pytest.fixture
def frontend_dist(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>JustWiki</title>", encoding="utf-8")
    monkeypatch.setattr(settings, "FRONTEND_DIST_DIR", str(dist))
    return dist


async def _static_target(admin_client, git_server, **extra):
    git_server.create_repo("site.git")
    body = {
        "name": "Site", "remote": f"{git_server.base_url}/site.git", "token": TOKEN, "branch": "gh-pages",
        "scope_kind": "public", "format": "static", "site_url": "https://notes.example.com/", **extra,
    }
    return await admin_client.post("/api/sync-targets", json=body)


async def test_a_static_site_target_publishes_the_public_pages_as_a_site(
    admin_client, git_server, site, frontend_dist, tmp_path
):
    await admin_client.put(f"/api/pages/{site['deep']['slug']}", json={"is_public": True})
    r = await _static_target(admin_client, git_server)
    assert r.status_code == 201, r.text
    target = r.json()
    assert (target["format"], target["site_url"]) == ("static", "https://notes.example.com/")

    r = await admin_client.post(f"/api/sync-targets/{target['id']}/run")

    assert r.status_code == 200, r.text
    clone = tmp_path / "clone"
    _git("clone", "-q", "-b", "gh-pages", str(git_server.root / "site.git"), str(clone))
    files = _files(clone)
    assert {"index.html", "404.html", ".nojekyll", "sitemap.xml", "static-api/settings.json"} <= files
    assert f"page/{site['deep']['slug']}.html" in files
    assert f"page/{site['guide']['slug']}.html" not in files
    assert "justwiki-sync.json" not in files


async def test_an_unchanged_static_site_makes_no_new_commit(admin_client, git_server, site, frontend_dist):
    await admin_client.put(f"/api/pages/{site['deep']['slug']}", json={"is_public": True})
    target = (await _static_target(admin_client, git_server)).json()
    first = (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()["last_commit"]

    again = (await admin_client.post(f"/api/sync-targets/{target['id']}/run")).json()["last_commit"]

    assert again == first


@pytest.mark.parametrize("change,code", [
    ({"scope_kind": "subtree"}, "static_site_needs_public_scope"),
    ({"site_url": None}, "site_url_required"),
    ({"site_url": "notes.example.com"}, "site_url_invalid"),
])
async def test_a_static_site_needs_the_public_scope_and_a_site_url(admin_client, git_server, site, change, code):
    body = {
        "name": "Site", "remote": f"{git_server.base_url}/site.git", "token": TOKEN, "scope_kind": "public",
        "scope_slug": site["docs"]["slug"], "format": "static", "site_url": "https://notes.example.com/", **change,
    }

    r = await admin_client.post("/api/sync-targets", json={k: v for k, v in body.items() if v is not None})

    assert r.status_code == 400, r.text
    assert r.json()["detail"]["code"] == code


async def test_page_files_stay_the_default_format(admin_client, target):
    assert (target["format"], target["site_url"]) == ("jw", None)
