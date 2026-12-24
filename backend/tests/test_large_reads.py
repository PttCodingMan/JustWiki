"""The tree, the graph and search return the same data however many pages
they read, and heavy reads don't lock out a page view."""
import asyncio
import uuid

import pytest

from app.auth import create_token
from app.database import get_db
from app.services.acl import invalidate_readable_cache
from app.services.search import rebuild_search_index

AWKWARD_TITLES = [
    'Quote " and \\ backslash',
    "Line\nbreak\tand tab",
    "繁體中文 한국어 日本語",
    "Emoji \U0001f4da outside the BMP",
    "Nul \x00 in the middle",
    "</script><b>html</b>",
]


async def _user(db, role="editor") -> dict:
    name = f"large-reads-{uuid.uuid4().hex[:10]}"
    cur = await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, 'x', ?)", (name, role)
    )
    await db.commit()
    return {"id": cur.lastrowid, "headers": {"Authorization": f"Bearer {create_token(cur.lastrowid, name, role)}"}}


async def _page(db, title, content="", parent_id=None, sort_order=0, is_blog=0) -> dict:
    slug = f"lr-{uuid.uuid4().hex[:12]}"
    cur = await db.execute(
        "INSERT INTO pages (slug, title, content_md, parent_id, sort_order, is_blog) VALUES (?, ?, ?, ?, ?, ?)",
        (slug, title, content, parent_id, sort_order, is_blog),
    )
    await rebuild_search_index(db, cur.lastrowid, title, content)
    await db.commit()
    invalidate_readable_cache()
    return {"id": cur.lastrowid, "slug": slug, "title": title, "parent_id": parent_id}


async def _restrict(db, page, user) -> None:
    await db.execute(
        "INSERT INTO page_acl (page_id, principal_type, principal_id, permission) VALUES (?, 'user', ?, 'read')",
        (page["id"], user["id"]),
    )
    await db.commit()
    invalidate_readable_cache()


def _find(tree, slug):
    for node in tree:
        found = node if node["slug"] == slug else _find(node["children"], slug)
        if found:
            return found
    return None


@pytest.mark.asyncio
async def test_tree_keeps_titles_fields_and_order(client):
    db = await get_db()
    user = await _user(db)
    root = await _page(db, "Root", is_blog=1)
    for title in AWKWARD_TITLES:
        await _page(db, title, parent_id=root["id"], sort_order=1)
    first = await _page(db, "zz sorted first", parent_id=root["id"], sort_order=0)

    tree = (await client.get("/api/pages/tree", headers=user["headers"])).json()

    node = _find(tree, root["slug"])
    assert node["is_blog"] is True
    assert [c["title"] for c in node["children"]] == ["zz sorted first", *sorted(AWKWARD_TITLES)]
    assert _find(tree, first["slug"]) == {
        "id": first["id"], "slug": first["slug"], "title": "zz sorted first",
        "parent_id": root["id"], "sort_order": 0, "is_blog": False, "children": [],
    }


@pytest.mark.asyncio
async def test_graph_has_nodes_and_links_of_readable_pages_only(client):
    db = await get_db()
    owner, reader = await _user(db), await _user(db)
    parent = await _page(db, AWKWARD_TITLES[0])
    child = await _page(db, "Child", parent_id=parent["id"])
    secret = await _page(db, "Secret")
    orphaned = await _page(db, "Readable under a restricted page", parent_id=secret["id"])
    await _restrict(db, secret, owner)
    await _restrict(db, orphaned, reader)
    await db.executemany(
        "INSERT INTO backlinks (source_page_id, target_page_id) VALUES (?, ?)",
        [(child["id"], parent["id"]), (child["id"], secret["id"])],
    )
    await db.commit()

    graph = (await client.get("/api/pages/graph", headers=reader["headers"])).json()

    ours = {parent["id"], child["id"], secret["id"], orphaned["id"]}
    nodes = {n["id"]: n for n in graph["nodes"] if n["id"] in ours}
    assert nodes == {
        parent["id"]: {"id": parent["id"], "slug": parent["slug"], "title": parent["title"],
                       "parent_id": None, "is_star": True},
        child["id"]: {"id": child["id"], "slug": child["slug"], "title": "Child",
                      "parent_id": parent["id"], "is_star": False},
        orphaned["id"]: {"id": orphaned["id"], "slug": orphaned["slug"], "title": orphaned["title"],
                         "parent_id": None, "is_star": False},
    }
    assert [link for link in graph["links"] if {link["source"], link["target"]} & ours] == [
        {"source": child["id"], "target": parent["id"], "type": "wikilink"},
        {"source": parent["id"], "target": child["id"], "type": "hierarchy"},
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ["editor", "admin"])
async def test_search_ranks_counts_and_pages_through_every_match(client, role):
    db = await get_db()
    user = await _user(db, role)
    word = f"w{uuid.uuid4().hex[:10]}"
    # 出現次數越多、內文越短，相關度越高
    expected = [
        (await _page(db, f"Match {n}", " ".join([word] * (6 - n) + ["filler"] * (n * 40))))["slug"]
        for n in range(5)
    ]
    secret = await _page(db, "Secret match", f"{word} {word}")
    await _restrict(db, secret, await _user(db))

    async def search(page, per_page):
        res = await client.get(
            "/api/search", params={"q": word, "page": page, "per_page": per_page}, headers=user["headers"]
        )
        body = res.json()
        return [r["slug"] for r in body["results"]], body["total"]

    everything, total = await search(1, 100)
    assert total == (6 if role == "admin" else 5)
    assert [slug for slug in everything if slug != secret["slug"]] == expected
    assert (secret["slug"] in everything) == (role == "admin")
    paged = [slug for n in range(1, 5) for slug in (await search(n, 2))[0]]
    assert paged == everything


@pytest.mark.asyncio
async def test_page_view_completes_while_heavy_reads_queue_up(client):
    db = await get_db()
    user = await _user(db)
    page = await _page(db, "Read me")
    heavy = [
        asyncio.create_task(client.get(url, headers=user["headers"]))
        for url in ["/api/pages/tree", "/api/pages/graph", "/api/search?q=read"] * 10
    ]

    view = await asyncio.wait_for(client.get(f"/api/pages/{page['slug']}", headers=user["headers"]), 10)

    assert view.status_code == 200
    assert {r.status_code for r in await asyncio.gather(*heavy)} == {200}
