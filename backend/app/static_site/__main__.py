"""`python -m app.static_site <bundle.json> <frontend dist> <out> <site url>`

由 services/static_publish.py 在自己的程序裡執行：對一個暫存資料目錄啟動 JustWiki，
寫入 bundle 的頁面後輸出靜態網站。
"""
import asyncio
import json
import shutil
import sys
import tempfile
from pathlib import Path

from app.static_site.env import configure_env


async def _build(bundle: dict, dist_dir: Path, out_dir: Path, site_url: str) -> None:
    from app.auth import ensure_admin_exists
    from app.database import boot_db_context, close_db, init_db
    from app.static_site import seed, snapshot

    # 連線池的執行緒不是 daemon：出錯時沒關掉，程序會停在結束前，呼叫端就一直等下去
    try:
        async with boot_db_context() as db:
            await init_db()
            await ensure_admin_exists()
            admin_id = (await db.execute_fetchall("SELECT id FROM users WHERE role = 'admin' LIMIT 1"))[0]["id"]
            await seed.insert_bundle(db, bundle, admin_id)
            await seed.pin_first_root_as_home(db)
            await db.commit()
    finally:
        await close_db()
    await snapshot.write_site(out_dir, dist_dir, site_url)


def main() -> None:
    bundle_path, dist_dir, out_dir, site_url = sys.argv[1:5]
    bundle = json.loads(Path(bundle_path).read_text(encoding="utf-8"))
    tmp = Path(tempfile.mkdtemp(prefix="justwiki-static-"))
    try:
        configure_env(tmp)
        asyncio.run(_build(bundle, Path(dist_dir), Path(out_dir), site_url))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
