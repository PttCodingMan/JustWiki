"""Version diff and not-found paths."""
import pytest


@pytest.mark.asyncio
async def test_version_diff_and_missing_versions(auth_client):
    created = await auth_client.post(
        "/api/pages", json={"title": "cov-diff", "content_md": "line one\nline two\n"}
    )
    slug = created.json()["slug"]
    r = await auth_client.put(
        f"/api/pages/{slug}",
        json={"title": "cov-diff v2", "content_md": "line one\nline 2\n", "base_version": 1},
    )
    assert r.status_code == 200
    r = await auth_client.put(
        f"/api/pages/{slug}",
        json={"content_md": "line one\nline 2\nline three\n", "base_version": 2},
    )
    assert r.status_code == 200

    res = await auth_client.get(f"/api/pages/{slug}/diff", params={"v1": 1, "v2": 2})
    assert res.status_code == 200
    body = res.json()
    assert body["v1"] == {"num": 1, "title": "cov-diff", "content_md": "line one\nline two\n"}
    assert body["v2"]["num"] == 2 and body["v2"]["title"] == "cov-diff v2"
    assert body["diff"].startswith("--- v1\n+++ v2\n")
    assert "-line two\n" in body["diff"] and "+line 2\n" in body["diff"]

    # Identical versions → empty diff.
    same = await auth_client.get(f"/api/pages/{slug}/diff", params={"v1": 2, "v2": 2})
    assert same.json()["diff"] == ""

    for params in ({"v1": 1, "v2": 99}, {"v1": 99, "v2": 1}):
        res = await auth_client.get(f"/api/pages/{slug}/diff", params=params)
        assert res.status_code == 404
    assert (await auth_client.get(f"/api/pages/{slug}/diff", params={"v1": 1})).status_code == 422

    assert (await auth_client.get(f"/api/pages/{slug}/versions/99")).status_code == 404
    res = await auth_client.post(f"/api/pages/{slug}/revert/99", json={"base_version": 3})
    assert res.status_code == 404
    # Page untouched by the failed revert.
    page = (await auth_client.get(f"/api/pages/{slug}")).json()
    assert page["version"] == 3
