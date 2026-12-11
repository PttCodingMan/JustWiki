import os
import tempfile

import aiosqlite
import pytest

from app.database import SCHEMA_SQL
from app.migrations import run_migrations


async def _open_db():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    db = await aiosqlite.connect(path)
    db.row_factory = aiosqlite.Row
    for statement in SCHEMA_SQL.split(";"):
        if statement.strip():
            await db.execute(statement)
    return db, path


async def _templates(db):
    rows = await db.execute_fetchall("SELECT name, description, content_md FROM templates ORDER BY id")
    return [tuple(r) for r in rows]


async def _add(db, name, description, content="# body"):
    await db.execute(
        "INSERT INTO templates (name, description, content_md) VALUES (?, ?, ?)",
        (name, description, content),
    )


@pytest.mark.asyncio
async def test_untouched_default_templates_get_their_new_names():
    db, path = await _open_db()
    try:
        await _add(db, "Troubleshooting", "問題排除指南模板", "# Troubleshooting: x")
        await _add(db, "ADR", "Architecture Decision Record", "# ADR-1")
        await db.commit()

        await run_migrations(db)

        assert await _templates(db) == [
            ("問題排除", "問題排除指南模板", "# Troubleshooting: x"),
            ("ADR", "架構決策紀錄", "# ADR-1"),
        ]
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_templates_someone_changed_keep_their_names():
    db, path = await _open_db()
    try:
        await _add(db, "Troubleshooting", "我們的事故處理流程")
        await _add(db, "ADR", "Our decision log")
        await db.commit()

        await run_migrations(db)

        assert await _templates(db) == [
            ("Troubleshooting", "我們的事故處理流程", "# body"),
            ("ADR", "Our decision log", "# body"),
        ]
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_a_template_already_using_the_new_name_is_not_overwritten():
    db, path = await _open_db()
    try:
        await _add(db, "問題排除", "自己建的", "# ours")
        await _add(db, "Troubleshooting", "問題排除指南模板")
        await db.commit()

        await run_migrations(db)

        assert await _templates(db) == [
            ("問題排除", "自己建的", "# ours"),
            ("Troubleshooting", "問題排除指南模板", "# body"),
        ]
    finally:
        await db.close()
        os.unlink(path)


@pytest.mark.asyncio
async def test_a_new_wiki_starts_with_the_new_template_names(auth_client):
    names = {t["name"]: t["description"] for t in (await auth_client.get("/api/templates")).json()}
    assert names.get("問題排除") == "問題排除指南模板"
    assert names.get("ADR") == "架構決策紀錄"
    assert "Troubleshooting" not in names
