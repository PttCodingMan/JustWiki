import sqlite3
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.config import settings
from app.services import auto_backup


def _backup_name(when: datetime) -> str:
    return f"just-wiki-backup-{when.strftime('%Y%m%dT%H%M%SZ')}.zip"


def _fake_backup(directory: Path, hours_ago: float) -> Path:
    when = datetime.now(timezone.utc) - timedelta(hours=hours_ago)
    path = directory / _backup_name(when)
    path.write_bytes(b"old")
    return path


@pytest.fixture(autouse=True)
async def _reset_backup_state(db):
    yield
    await db.execute("DELETE FROM site_settings WHERE key LIKE 'backup_%'")
    await db.commit()
    auto_backup.reset_state()


@pytest.fixture
async def backup_dir(admin_client, tmp_path):
    target = tmp_path / "backups"
    res = await admin_client.put("/api/backup/auto", json={"dir": str(target)})
    assert res.status_code == 200, res.text
    return target


async def test_defaults_are_enabled_daily_keeping_seven_in_data_dir(admin_client):
    res = await admin_client.get("/api/backup/auto")
    assert res.status_code == 200
    body = res.json()
    assert body["enabled"] is True
    assert body["interval_hours"] == 24
    assert body["keep"] == 7
    assert body["dir"] == str(Path(settings.DATA_DIR).resolve() / "backups")
    assert body["default_dir"] == body["dir"]


async def test_backup_settings_are_admin_only(auth_client, client):
    assert (await auth_client.get("/api/backup/auto")).status_code == 403
    assert (await auth_client.put("/api/backup/auto", json={"keep": 3})).status_code == 403
    assert (await auth_client.post("/api/backup/auto/run")).status_code == 403
    assert (await client.get("/api/backup/auto")).status_code == 401


async def test_backup_settings_are_not_exposed_by_public_site_settings(client, backup_dir):
    body = (await client.get("/api/settings")).json()
    assert not any(key.startswith("backup") for key in body)
    assert str(backup_dir) not in str(body)


async def test_settings_are_saved(admin_client, backup_dir):
    res = await admin_client.put(
        "/api/backup/auto", json={"enabled": False, "interval_hours": 6, "keep": 3}
    )
    assert res.status_code == 200
    body = (await admin_client.get("/api/backup/auto")).json()
    assert body["enabled"] is False
    assert body["interval_hours"] == 6
    assert body["keep"] == 3
    assert body["dir"] == str(backup_dir)


async def test_saving_a_dir_creates_it(admin_client, tmp_path):
    target = tmp_path / "a" / "b"
    res = await admin_client.put("/api/backup/auto", json={"dir": str(target)})
    assert res.status_code == 200
    assert target.is_dir()
    assert list(target.iterdir()) == []


async def test_empty_dir_resets_to_default(admin_client, backup_dir):
    res = await admin_client.put("/api/backup/auto", json={"dir": ""})
    assert res.status_code == 200
    assert res.json()["dir"] == res.json()["default_dir"]


async def test_relative_dir_is_rejected(admin_client):
    res = await admin_client.put("/api/backup/auto", json={"dir": "backups"})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "dir_not_absolute"


async def test_unwritable_dir_is_rejected_and_not_saved(admin_client, tmp_path, backup_dir):
    blocker = tmp_path / "a-file"
    blocker.write_text("x")
    res = await admin_client.put("/api/backup/auto", json={"dir": str(blocker / "sub")})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "dir_not_writable"
    assert res.json()["detail"]["message"]
    assert (await admin_client.get("/api/backup/auto")).json()["dir"] == str(backup_dir)


async def test_dir_inside_media_is_rejected(admin_client):
    target = Path(settings.MEDIA_DIR).resolve() / "backups"
    res = await admin_client.put("/api/backup/auto", json={"dir": str(target)})
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "dir_inside_media"
    assert not target.exists()


async def test_out_of_range_numbers_are_rejected(admin_client):
    assert (await admin_client.put("/api/backup/auto", json={"interval_hours": 0})).status_code == 422
    assert (await admin_client.put("/api/backup/auto", json={"keep": 0})).status_code == 422


async def test_dir_on_same_disk_as_database_warns(admin_client, backup_dir):
    # tmp_path 與測試資料庫都在系統暫存目錄，必定是同一個檔案系統
    body = (await admin_client.get("/api/backup/auto")).json()
    assert "same_disk" in body["warnings"]


async def test_dir_on_container_layer_warns_only_in_docker(admin_client, backup_dir, monkeypatch):
    # 容器的根目錄是 overlay 層；備份路徑和它同一個檔案系統，代表沒有掛 volume
    monkeypatch.setattr(auto_backup, "CONTAINER_ROOT", backup_dir.parent)
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", False)
    assert "not_on_volume" not in (await admin_client.get("/api/backup/auto")).json()["warnings"]
    monkeypatch.setattr(settings, "RUNNING_IN_DOCKER", True)
    assert "not_on_volume" in (await admin_client.get("/api/backup/auto")).json()["warnings"]


async def test_run_now_writes_a_restorable_backup(admin_client, backup_dir):
    await admin_client.post("/api/pages", json={"title": "Snapshot me", "content_md": "hello"})
    media = Path(settings.MEDIA_DIR) / "auto-backup-test.txt"
    media.write_text("media body")
    try:
        res = await admin_client.post("/api/backup/auto/run")
    finally:
        media.unlink()
    assert res.status_code == 200
    backups = res.json()["backups"]
    assert len(backups) == 1
    entry = backups[0]
    assert entry["size"] > 0
    path = backup_dir / entry["name"]
    assert path.is_file()

    with zipfile.ZipFile(path) as zf:
        assert zf.read("media/auto-backup-test.txt") == b"media body"
        db_copy = backup_dir / "check.db"
        db_copy.write_bytes(zf.read("just-wiki.db"))
    conn = sqlite3.connect(db_copy)
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        titles = [r[0] for r in conn.execute("SELECT title FROM pages")]
    finally:
        conn.close()
    assert "Snapshot me" in titles


async def test_backup_list_is_newest_first_and_reports_last_success(admin_client, backup_dir):
    _fake_backup(backup_dir, hours_ago=48)
    _fake_backup(backup_dir, hours_ago=24)
    body = (await admin_client.post("/api/backup/auto/run")).json()
    created = [b["created_at"] for b in body["backups"]]
    assert created == sorted(created, reverse=True)
    assert body["last_success_at"] == created[0]
    assert body["error"] is None


async def test_rotation_keeps_newest_and_leaves_other_files(admin_client, backup_dir):
    await admin_client.put("/api/backup/auto", json={"keep": 2})
    oldest = _fake_backup(backup_dir, hours_ago=72)
    older = _fake_backup(backup_dir, hours_ago=48)
    old = _fake_backup(backup_dir, hours_ago=24)
    unrelated = backup_dir / "notes.zip"
    unrelated.write_text("keep me")

    body = (await admin_client.post("/api/backup/auto/run")).json()

    names = [b["name"] for b in body["backups"]]
    assert len(names) == 2
    assert names[1] == old.name
    assert not oldest.exists() and not older.exists()
    assert unrelated.read_text() == "keep me"


async def test_failed_backup_keeps_old_ones_leaves_no_partial_file_and_reports(
    admin_client, backup_dir, tmp_path, monkeypatch
):
    await admin_client.put("/api/backup/auto", json={"keep": 1})
    old = _fake_backup(backup_dir, hours_ago=48)
    # 媒體路徑指到一般檔案，讓打包在寫完資料庫之後、列媒體時失敗
    not_a_dir = tmp_path / "media-is-a-file"
    not_a_dir.write_text("x")
    monkeypatch.setattr(settings, "MEDIA_DIR", str(not_a_dir))

    res = await admin_client.post("/api/backup/auto/run")

    assert res.status_code == 500
    assert sorted(p.name for p in backup_dir.iterdir()) == [old.name]
    body = (await admin_client.get("/api/backup/auto")).json()
    assert body["error"]["message"]
    assert body["error"]["at"]
    assert [b["name"] for b in body["backups"]] == [old.name]


async def test_success_clears_previous_error(admin_client, backup_dir, tmp_path, monkeypatch):
    not_a_dir = tmp_path / "media-is-a-file"
    not_a_dir.write_text("x")
    original_media = settings.MEDIA_DIR
    monkeypatch.setattr(settings, "MEDIA_DIR", str(not_a_dir))
    await admin_client.post("/api/backup/auto/run")
    monkeypatch.setattr(settings, "MEDIA_DIR", original_media)

    body = (await admin_client.post("/api/backup/auto/run")).json()
    assert body["error"] is None


async def test_status_reports_unreadable_dir_without_failing(admin_client, backup_dir):
    backup_dir.rmdir()
    backup_dir.write_text("now a file")
    res = await admin_client.get("/api/backup/auto")
    assert res.status_code == 200
    assert res.json()["backups"] == []
    assert res.json()["list_error"]


async def test_download_a_backup(admin_client, backup_dir):
    name = (await admin_client.post("/api/backup/auto/run")).json()["backups"][0]["name"]
    res = await admin_client.get(f"/api/backup/auto/files/{name}")
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"
    assert name in res.headers["content-disposition"]
    assert res.content == (backup_dir / name).read_bytes()


async def test_download_only_serves_backup_files(admin_client, backup_dir):
    (backup_dir / "notes.zip").write_text("secret")
    assert (await admin_client.get("/api/backup/auto/files/notes.zip")).status_code == 404
    assert (await admin_client.get("/api/backup/auto/files/..%2Fsecret")).status_code == 404
    missing = _backup_name(datetime(2020, 1, 1, tzinfo=timezone.utc))
    assert (await admin_client.get(f"/api/backup/auto/files/{missing}")).status_code == 404


async def test_download_requires_admin(auth_client, admin_client, backup_dir):
    name = (await admin_client.post("/api/backup/auto/run")).json()["backups"][0]["name"]
    assert (await auth_client.get(f"/api/backup/auto/files/{name}")).status_code == 403


async def test_scheduled_check_backs_up_when_none_exist(admin_client, backup_dir):
    assert await auto_backup.run_if_due() is True
    assert len(list(backup_dir.glob("just-wiki-backup-*.zip"))) == 1


async def test_scheduled_check_waits_for_the_interval(admin_client, backup_dir):
    _fake_backup(backup_dir, hours_ago=23)
    assert await auto_backup.run_if_due() is False
    await admin_client.put("/api/backup/auto", json={"interval_hours": 12})
    assert await auto_backup.run_if_due() is True


async def test_scheduled_check_does_nothing_when_disabled(admin_client, backup_dir):
    await admin_client.put("/api/backup/auto", json={"enabled": False})
    assert await auto_backup.run_if_due() is False
    assert list(backup_dir.iterdir()) == []


async def test_scheduled_check_does_not_retry_right_after_a_failure(
    admin_client, backup_dir, tmp_path, monkeypatch
):
    not_a_dir = tmp_path / "media-is-a-file"
    not_a_dir.write_text("x")
    monkeypatch.setattr(settings, "MEDIA_DIR", str(not_a_dir))
    assert await auto_backup.run_if_due() is False
    assert (await admin_client.get("/api/backup/auto")).json()["error"]
    assert await auto_backup.run_if_due() is False


async def test_manual_download_is_the_same_format(admin_client, tmp_path):
    res = await admin_client.get("/api/backup")
    assert res.status_code == 200
    path = tmp_path / "manual.zip"
    path.write_bytes(res.content)
    with zipfile.ZipFile(path) as zf:
        assert "just-wiki.db" in zf.namelist()
