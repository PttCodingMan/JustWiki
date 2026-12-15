"""jw CLI 對真實後端的端對端測試。

測試資料庫整個 session 共用，所以每個測試都先建自己的頁面樹，再用 --subtree 只 clone 那一棵。
"""
import io
import json
import re
import webbrowser

import pytest
from httpx import ASGITransport

from app.main import app
from justwiki_cli.main import run
from justwiki_cli.page_file import PageFile, parse, render

PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


@pytest.fixture
async def jw_token(auth_client):
    r = await auth_client.post("/api/auth/tokens", json={"name": "jw"})
    assert r.status_code == 201
    return r.json()["token"]


@pytest.fixture
def jw(jw_token, tmp_path):
    async def _run(*args, cwd=None, env=None):
        out = io.StringIO()
        code = await run(
            list(args),
            cwd=cwd or tmp_path / "ws",
            env={"JW_URL": "http://test", "JW_TOKEN": jw_token} if env is None else env,
            transport=ASGITransport(app=app),
            out=out,
        )
        return code, out.getvalue()

    return _run


async def create_page(client, title, content="", parent_id=None):
    r = await client.post("/api/pages", json={"title": title, "content_md": content, "parent_id": parent_id})
    assert r.status_code == 201
    return r.json()


async def web_edit(client, slug, **fields):
    page = (await client.get(f"/api/pages/{slug}")).json()
    r = await client.put(f"/api/pages/{slug}", json={**fields, "base_version": page["version"]})
    assert r.status_code == 200, r.text
    return r.json()


async def server_page(client, slug):
    r = await client.get(f"/api/pages/{slug}")
    assert r.status_code == 200
    return r.json()


@pytest.fixture
async def tree(auth_client):
    """root ─┬─ a ── a1
             └─ b"""
    root = await create_page(auth_client, "Root", "root body\n")
    a = await create_page(auth_client, "Page A", "one\ntwo\nthree\n", root["id"])
    a1 = await create_page(auth_client, "Page A1", "a1 body\n", a["id"])
    b = await create_page(auth_client, "Page B", "b body\n", root["id"])
    return {"root": root, "a": a, "a1": a1, "b": b}


@pytest.fixture
async def ws(jw, tree, tmp_path):
    code, out = await jw("clone", "--subtree", tree["root"]["slug"], "ws", cwd=tmp_path)
    assert code == 0, out
    return tmp_path / "ws"


def read_page_file(ws, slug):
    return parse((ws / f"{slug}.md").read_text(encoding="utf-8"))


def edit_page_file(ws, slug, **changes):
    path = ws / f"{slug}.md"
    page = parse(path.read_text(encoding="utf-8"))
    path.write_text(render(PageFile(**{**page.__dict__, **changes})), encoding="utf-8")


# ── clone ──


async def test_clone_writes_each_page_of_the_subtree_as_its_slug(auth_client, tree, ws):
    outside = await create_page(auth_client, "Outside", "not cloned\n")

    names = sorted(p.name for p in ws.glob("*.md"))
    assert names == sorted(f"{tree[k]['slug']}.md" for k in ("root", "a", "a1", "b"))
    assert not (ws / f"{outside['slug']}.md").exists()

    a = read_page_file(ws, tree["a"]["slug"])
    assert (a.title, a.parent, a.content) == ("Page A", tree["root"]["slug"], "one\ntwo\nthree\n")
    assert a.public is False


async def test_clone_refuses_a_directory_that_is_not_empty(jw, tree, tmp_path):
    (tmp_path / "ws").mkdir()
    (tmp_path / "ws" / "notes.txt").write_text("mine")

    code, out = await jw("clone", "--subtree", tree["root"]["slug"], "ws", cwd=tmp_path)

    assert code == 2
    assert "not empty" in out
    assert not list((tmp_path / "ws").glob("*.md"))


async def test_commands_need_the_url_and_token_environment_variables(jw, tmp_path):
    code, out = await jw("clone", "ws", cwd=tmp_path, env={"JW_URL": "http://test"})

    assert code == 2
    assert "JW_TOKEN" in out


async def test_commands_outside_a_workspace_fail(jw, tmp_path):
    code, out = await jw("status", cwd=tmp_path)

    assert code == 2
    assert "jw clone" in out


async def test_commands_find_the_workspace_from_a_subdirectory(jw, ws):
    (ws / "img").mkdir()

    code, out = await jw("status", cwd=ws / "img")

    assert code == 0, out


# ── push ──


async def test_push_sends_local_edits_and_a_second_push_sends_nothing(auth_client, jw, tree, ws):
    edit_page_file(ws, tree["a"]["slug"], content="one\ntwo\nthree\nfour\n")
    edit_page_file(ws, tree["root"]["slug"], title="Renamed root")

    code, out = await jw("push")

    assert code == 0, out
    a = await server_page(auth_client, tree["a"]["slug"])
    assert a["content_md"] == "one\ntwo\nthree\nfour\n"
    assert (await server_page(auth_client, tree["root"]["slug"]))["title"] == "Renamed root"

    code, out = await jw("push")

    assert code == 0, out
    assert (await server_page(auth_client, tree["a"]["slug"]))["version"] == a["version"]


async def test_push_keeps_a_page_changed_on_the_server_and_still_pushes_the_rest(auth_client, jw, tree, ws):
    await web_edit(auth_client, tree["a"]["slug"], content_md="edited on the web\n")
    edit_page_file(ws, tree["a"]["slug"], content="edited locally\n")
    edit_page_file(ws, tree["b"]["slug"], content="b edited locally\n")

    code, out = await jw("push")

    assert code == 1
    assert tree["a"]["slug"] in out and "conflict" in out
    assert (await server_page(auth_client, tree["a"]["slug"]))["content_md"] == "edited on the web\n"
    assert (await server_page(auth_client, tree["b"]["slug"]))["content_md"] == "b edited locally\n"


async def test_push_creates_a_page_from_a_new_file_and_renames_the_file(auth_client, jw, tree, ws):
    (ws / "new-page.md").write_text(f"---\ntitle: 新頁面\nparent: {tree['root']['slug']}\n---\n\nhello\n", encoding="utf-8")

    code, out = await jw("push")

    assert code == 0, out
    children = (await auth_client.get(f"/api/pages/{tree['root']['slug']}/children")).json()
    created = [c for c in children if c["title"] == "新頁面"]
    assert len(created) == 1
    assert not (ws / "new-page.md").exists()
    assert read_page_file(ws, created[0]["slug"]).content == "hello\n"

    code, out = await jw("push")

    assert code == 0, out
    children = (await auth_client.get(f"/api/pages/{tree['root']['slug']}/children")).json()
    assert len([c for c in children if c["title"] == "新頁面"]) == 1


async def test_push_needs_a_parent_for_new_pages_in_a_subtree_workspace(auth_client, jw, tree, ws):
    (ws / "orphan.md").write_text("---\ntitle: Orphan\n---\n\nbody\n", encoding="utf-8")

    code, out = await jw("push")

    assert code == 1
    assert "orphan.md" in out and "parent" in out
    assert (ws / "orphan.md").exists()


async def test_push_moves_a_page_when_its_parent_changes(auth_client, jw, tree, ws):
    edit_page_file(ws, tree["a1"]["slug"], parent=tree["root"]["slug"])

    code, out = await jw("push")

    assert code == 0, out
    assert (await server_page(auth_client, tree["a1"]["slug"]))["parent_id"] == tree["root"]["id"]


async def test_push_deletes_a_page_only_with_allow_delete(auth_client, jw, tree, ws):
    (ws / f"{tree['b']['slug']}.md").unlink()

    code, out = await jw("push")

    assert code == 0, out
    assert "--allow-delete" in out
    await server_page(auth_client, tree["b"]["slug"])

    code, out = await jw("push", "--allow-delete")

    assert code == 0, out
    assert (await auth_client.get(f"/api/pages/{tree['b']['slug']}")).status_code == 404


async def test_push_skips_files_that_still_have_conflict_markers(auth_client, jw, tree, ws):
    edit_page_file(ws, tree["a"]["slug"], content="<<<<<<< local\nmine\n=======\ntheirs\n>>>>>>> server\n")

    code, out = await jw("push")

    assert code == 1
    assert tree["a"]["slug"] in out
    assert (await server_page(auth_client, tree["a"]["slug"]))["content_md"] == "one\ntwo\nthree\n"


async def test_push_leaves_read_only_fields_alone_and_says_so(auth_client, jw, tree, ws):
    edit_page_file(ws, tree["a"]["slug"], public=True, order=9)

    code, out = await jw("push")

    assert code == 0, out
    assert "public" in out and "order" in out
    a = await server_page(auth_client, tree["a"]["slug"])
    assert (a["is_public"], a["sort_order"]) == (False, 0)


async def test_push_uploads_a_local_image_and_links_the_uploaded_file(auth_client, jw, tree, ws):
    (ws / "img").mkdir()
    (ws / "img" / "diagram.png").write_bytes(PNG_BYTES)
    edit_page_file(ws, tree["a"]["slug"], content="![圖](img/diagram.png)\n")

    code, out = await jw("push")

    assert code == 0, out
    content = (await server_page(auth_client, tree["a"]["slug"]))["content_md"]
    match = re.fullmatch(r"!\[圖\]\((/api/media/[0-9a-f]{32}\.png)\)\n", content)
    assert match
    assert read_page_file(ws, tree["a"]["slug"]).content == content
    assert (await auth_client.get(match[1])).content == PNG_BYTES


async def test_push_refuses_images_outside_the_workspace(auth_client, jw, tree, ws):
    (ws.parent / "secret.png").write_bytes(PNG_BYTES)
    edit_page_file(ws, tree["a"]["slug"], content="![x](../secret.png)\n")

    code, out = await jw("push")

    assert code == 1
    assert "../secret.png" in out
    assert (await server_page(auth_client, tree["a"]["slug"]))["content_md"] == "one\ntwo\nthree\n"


async def test_push_notifies_people_watching_the_page(auth_client, admin_client, jw, tree, ws):
    await admin_client.post(f"/api/pages/{tree['a']['slug']}/watch")
    edit_page_file(ws, tree["a"]["slug"], content="watched edit\n")

    code, out = await jw("push")

    assert code == 0, out
    items = (await admin_client.get("/api/notifications")).json()["items"]
    assert any(i["event"] == "page.updated" and i["page_slug"] == tree["a"]["slug"] for i in items)


# ── pull ──


async def test_pull_updates_files_that_did_not_change_locally(auth_client, jw, tree, ws):
    await web_edit(auth_client, tree["a"]["slug"], title="A from web", content_md="web body\n")

    code, out = await jw("pull")

    assert code == 0, out
    a = read_page_file(ws, tree["a"]["slug"])
    assert (a.title, a.content) == ("A from web", "web body\n")


async def test_pull_merges_edits_to_different_lines(auth_client, jw, tree, ws):
    await web_edit(auth_client, tree["a"]["slug"], content_md="one\ntwo\nTHREE\n")
    edit_page_file(ws, tree["a"]["slug"], content="ONE\ntwo\nthree\n")

    code, out = await jw("pull")

    assert code == 0, out
    assert read_page_file(ws, tree["a"]["slug"]).content == "ONE\ntwo\nTHREE\n"

    code, out = await jw("push")

    assert code == 0, out
    assert (await server_page(auth_client, tree["a"]["slug"]))["content_md"] == "ONE\ntwo\nTHREE\n"


async def test_pull_marks_overlapping_edits_and_push_waits_until_they_are_resolved(auth_client, jw, tree, ws):
    await web_edit(auth_client, tree["a"]["slug"], content_md="one\nweb\nthree\n")
    edit_page_file(ws, tree["a"]["slug"], content="one\nlocal\nthree\n")

    code, out = await jw("pull")

    assert code == 1
    content = read_page_file(ws, tree["a"]["slug"]).content
    assert "<<<<<<<" in content and "web" in content and "local" in content

    code, out = await jw("push")

    assert code == 1
    assert (await server_page(auth_client, tree["a"]["slug"]))["content_md"] == "one\nweb\nthree\n"

    edit_page_file(ws, tree["a"]["slug"], content="one\nresolved\nthree\n")
    code, out = await jw("push")

    assert code == 0, out
    assert (await server_page(auth_client, tree["a"]["slug"]))["content_md"] == "one\nresolved\nthree\n"


async def test_pull_keeps_both_edits_to_different_fields(auth_client, jw, tree, ws):
    await web_edit(auth_client, tree["a"]["slug"], title="Title from web")
    edit_page_file(ws, tree["a"]["slug"], parent=tree["b"]["slug"])

    code, out = await jw("pull")

    assert code == 0, out
    a = read_page_file(ws, tree["a"]["slug"])
    assert (a.title, a.parent) == ("Title from web", tree["b"]["slug"])


async def test_pull_marks_a_title_changed_on_both_sides(auth_client, jw, tree, ws):
    await web_edit(auth_client, tree["a"]["slug"], title="Web title")
    edit_page_file(ws, tree["a"]["slug"], title="Local title")

    code, out = await jw("pull")

    assert code == 1
    a = read_page_file(ws, tree["a"]["slug"])
    assert "<<<<<<<" in a.content and "Web title" in a.content and "Local title" in a.content

    code, out = await jw("push")
    assert code == 1

    edit_page_file(ws, tree["a"]["slug"], content="one\ntwo\nthree\n")
    code, out = await jw("push")

    assert code == 0, out
    assert (await server_page(auth_client, tree["a"]["slug"]))["title"] == "Local title"


async def test_pull_adds_new_pages_and_removes_pages_deleted_on_the_server(auth_client, jw, tree, ws):
    c = await create_page(auth_client, "Page C", "c body\n", tree["root"]["id"])
    assert (await auth_client.delete(f"/api/pages/{tree['b']['slug']}")).status_code == 200

    code, out = await jw("pull")

    assert code == 0, out
    assert read_page_file(ws, c["slug"]).content == "c body\n"
    assert not (ws / f"{tree['b']['slug']}.md").exists()


async def test_pull_keeps_a_locally_edited_file_whose_page_was_deleted(auth_client, jw, tree, ws):
    edit_page_file(ws, tree["b"]["slug"], content="still working on it\n")
    assert (await auth_client.delete(f"/api/pages/{tree['b']['slug']}")).status_code == 200

    code, out = await jw("pull")

    assert code == 1
    assert tree["b"]["slug"] in out
    assert read_page_file(ws, tree["b"]["slug"]).content == "still working on it\n"


async def test_pull_restores_a_deleted_file_whose_page_changed_on_the_server(auth_client, jw, tree, ws):
    (ws / f"{tree['b']['slug']}.md").unlink()
    await web_edit(auth_client, tree["b"]["slug"], content_md="b edited on the web\n")

    code, out = await jw("pull")

    assert code == 0, out
    assert read_page_file(ws, tree["b"]["slug"]).content == "b edited on the web\n"


# ── status / diff / open ──


async def test_status_lists_local_and_server_changes(auth_client, jw, tree, ws):
    edit_page_file(ws, tree["a"]["slug"], content="local edit\n")
    await web_edit(auth_client, tree["b"]["slug"], content_md="web edit\n")
    (ws / "draft.md").write_text("---\ntitle: Draft\n---\n\n", encoding="utf-8")

    code, out = await jw("status")

    assert code == 0, out
    lines = out.splitlines()
    assert any(tree["a"]["slug"] in line and "modified locally" in line for line in lines)
    assert any(tree["b"]["slug"] in line and "modified on server" in line for line in lines)
    assert any("draft.md" in line and "new" in line for line in lines)
    assert not any(tree["a1"]["slug"] in line for line in lines)


async def test_diff_shows_local_edits_against_the_last_sync(jw, tree, ws):
    edit_page_file(ws, tree["a"]["slug"], title="New title", content="one\n2\nthree\n")

    code, out = await jw("diff", f"{tree['a']['slug']}.md")

    assert code == 0, out
    lines = out.splitlines()
    assert '-title: "Page A"' in lines and '+title: "New title"' in lines
    assert "-two" in lines and "+2" in lines


async def test_open_opens_the_page_in_the_browser(monkeypatch, jw, tree, ws):
    opened = []
    monkeypatch.setattr(webbrowser, "open", opened.append)

    code, out = await jw("open", f"{tree['a']['slug']}.md")

    assert code == 0, out
    assert opened == [f"http://test/page/{tree['a']['slug']}"]


async def test_push_deletes_a_page_with_its_subpages_only_when_all_their_files_are_gone(auth_client, jw, tree, ws):
    (ws / f"{tree['a']['slug']}.md").unlink()

    code, out = await jw("push", "--allow-delete")

    assert code == 1
    assert "subpages" in out
    await server_page(auth_client, tree["a"]["slug"])

    (ws / f"{tree['a1']['slug']}.md").unlink()
    code, out = await jw("push", "--allow-delete")

    assert code == 0, out
    for key in ("a", "a1"):
        assert (await auth_client.get(f"/api/pages/{tree[key]['slug']}")).status_code == 404
    code, out = await jw("status")
    assert out.strip() == "nothing to sync"


async def test_pull_leaves_local_edits_alone_when_the_server_did_not_change(jw, tree, ws):
    edit_page_file(ws, tree["a"]["slug"], content="local only\n")

    code, out = await jw("pull")

    assert code == 0, out
    assert read_page_file(ws, tree["a"]["slug"]).content == "local only\n"


async def test_pull_forgets_a_page_deleted_on_both_sides(auth_client, jw, tree, ws):
    (ws / f"{tree['b']['slug']}.md").unlink()
    assert (await auth_client.delete(f"/api/pages/{tree['b']['slug']}")).status_code == 200

    code, out = await jw("pull")

    assert code == 0, out
    code, out = await jw("status")
    assert out.strip() == "nothing to sync"


# ── 伺服器給的 slug 不能把檔案寫到工作區之外 ──


@pytest.mark.parametrize("slug", ["../escape", "sub/dir", "/tmp/jw-abs"])
def test_page_path_rejects_slugs_that_are_not_plain_alphanumerics(tmp_path, slug):
    from justwiki_cli.workspace import WorkspaceError, page_path

    with pytest.raises(WorkspaceError, match="invalid page slug"):
        page_path(tmp_path, slug)


async def test_pull_refuses_a_server_slug_that_escapes_the_workspace(db, jw, tree, ws, tmp_path):
    await db.execute("UPDATE pages SET slug = ? WHERE id = ?", ("../escape", tree["b"]["id"]))
    await db.commit()

    code, out = await jw("pull")

    assert code != 0
    assert "invalid page slug" in out
    assert not (tmp_path / "escape.md").exists()


# ── 發布日期與標籤 ──


async def test_clone_and_pull_bring_the_publish_date_and_tags(auth_client, jw, tree, ws):
    slug = tree["a"]["slug"]
    r = await auth_client.put(f"/api/pages/{slug}", json={"published_at": "2019-05-04T10:00:00"})
    assert r.status_code == 200, r.text
    await auth_client.post(f"/api/pages/{slug}/tags", json={"name": "rust"})

    code, out = await jw("pull")

    assert code == 0, out
    a = read_page_file(ws, slug)
    assert (a.published, a.tags) == ("2019-05-04 10:00:00", ("rust",))


async def test_push_sends_publish_date_and_tag_changes(auth_client, jw, tree, ws):
    slug = tree["a"]["slug"]
    await auth_client.post(f"/api/pages/{slug}/tags", json={"name": "old-tag"})
    code, out = await jw("pull")
    assert code == 0, out
    edit_page_file(ws, slug, published="2020-01-02 03:04:05", tags=("new-tag", "rust"))

    code, out = await jw("push")

    assert code == 0, out
    page = await server_page(auth_client, slug)
    assert page["published_at"] == "2020-01-02 03:04:05"
    tags = [t["name"] for t in (await auth_client.get(f"/api/pages/{slug}/tags")).json()]
    assert sorted(tags) == ["new-tag", "rust"]
    code, out = await jw("status")
    assert slug not in out


async def test_push_creates_a_new_page_with_its_publish_date_and_tags(auth_client, jw, tree, ws):
    (ws / "post.md").write_text(render(PageFile(
        title="From Hexo", parent=tree["root"]["slug"], content="old post\n",
        published="2018-07-01 12:00:00", tags=("moved",),
    )), encoding="utf-8")

    code, out = await jw("push")

    assert code == 0, out
    created = next(p for p in (await auth_client.get(f"/api/pages/{tree['root']['slug']}/children")).json()
                   if p["title"] == "From Hexo")
    assert created["published_at"] == "2018-07-01 12:00:00"
    assert [t["name"] for t in (await auth_client.get(f"/api/pages/{created['slug']}/tags")).json()] == ["moved"]


async def test_pull_keeps_local_tags_and_a_title_changed_on_the_web(auth_client, jw, tree, ws):
    slug = tree["a"]["slug"]
    await web_edit(auth_client, slug, title="Title from web")
    edit_page_file(ws, slug, tags=("local",))

    code, out = await jw("pull")

    assert code == 0, out
    a = read_page_file(ws, slug)
    assert (a.title, a.tags) == ("Title from web", ("local",))


async def test_a_workspace_from_before_publish_dates_and_tags_still_syncs(auth_client, jw, tree, ws):
    slug = tree["a"]["slug"]
    state_path = ws / ".jw" / "state.json"
    state = json.loads(state_path.read_text(encoding="utf-8"))
    state["format"] = 1
    for base in state["pages"].values():
        base.pop("published", None)
        base.pop("tags", None)
    state_path.write_text(json.dumps(state), encoding="utf-8")
    await auth_client.post(f"/api/pages/{slug}/tags", json={"name": "rust"})

    code, out = await jw("pull")

    assert code == 0, out
    assert read_page_file(ws, slug).tags == ("rust",)
    assert json.loads(state_path.read_text(encoding="utf-8"))["format"] == 2
