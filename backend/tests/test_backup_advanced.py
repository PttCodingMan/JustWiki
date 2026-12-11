import pytest
from pathlib import Path

from app.config import settings


@pytest.fixture
def pre_restore_cleanup():
    """Restore leaves a <db>.pre-restore safety copy next to the test DB;
    remove it so runs don't accumulate files in the temp dir."""
    yield
    Path(settings.DB_PATH).with_suffix(".db.pre-restore").unlink(missing_ok=True)


@pytest.mark.asyncio
async def test_backup_and_restore(admin_client, db, pre_restore_cleanup):
    # 1. Create something to backup
    await admin_client.post("/api/pages", json={
        "title": "Before Backup",
        "content_md": "Before backup content"
    })

    # 2. Get the backup
    response = await admin_client.get("/api/backup")
    assert response.status_code == 200
    backup_zip = response.content

    # 3. Modify something
    await admin_client.post("/api/pages", json={
        "title": "After Backup",
        "content_md": "This should be gone after restore"
    })

    # 4. Restore
    files = {"file": ("backup.zip", backup_zip, "application/zip")}
    response = await admin_client.post("/api/backup/restore", files=files)
    assert response.status_code == 200
    assert response.json()["status"] == "ok"

    # 5. Verify restoration
    response = await admin_client.get("/api/pages")
    pages = response.json()["pages"]
    titles = [p["title"] for p in pages]
    assert "Before Backup" in titles
    # "After Backup" should NOT be in titles if restore was successful (full DB replacement)
    # Wait, the welcome page is seeded on init_db, so it might be there.
    # But "After Backup" should be gone.
    assert "After Backup" not in titles


@pytest.mark.asyncio
async def test_restore_does_not_serve_pages_restricted_in_restored_db(
    admin_client, admin_user, auth_client, db, pre_restore_cleanup
):
    created = await admin_client.post("/api/pages", json={
        "title": "Restricted Later",
        "content_md": "secret body",
    })
    slug = created.json()["slug"]
    rows = {"rows": [{
        "principal_type": "user",
        "principal_id": admin_user["user"]["id"],
        "permission": "manage",
    }]}
    assert (await admin_client.put(f"/api/pages/{slug}/acl", json=rows)).status_code == 200

    # 備份內的頁面對一般使用者是受限的
    backup_zip = (await admin_client.get("/api/backup")).content

    # 解除限制後讓一般使用者列表，填滿可讀頁面快取
    assert (await admin_client.delete(f"/api/pages/{slug}/acl")).status_code == 200
    before = await auth_client.get("/api/pages")
    assert slug in [p["slug"] for p in before.json()["pages"]]

    files = {"file": ("backup.zip", backup_zip, "application/zip")}
    assert (await admin_client.post("/api/backup/restore", files=files)).status_code == 200

    after = await auth_client.get("/api/pages")
    assert slug not in [p["slug"] for p in after.json()["pages"]]
