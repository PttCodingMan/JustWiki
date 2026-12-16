"""讓這個程序的 JustWiki 指向一個暫存的資料目錄。"""
import os
from pathlib import Path


def configure_env(tmp: Path) -> None:
    # 要在任何東西 import app.config 之前執行：pydantic-settings 只在 import 時讀一次環境變數
    os.environ.update({
        "DATA_DIR": str(tmp),
        "DB_PATH": str(tmp / "just-wiki.db"),
        "MEDIA_DIR": str(tmp / "media"),
        "ANONYMOUS_READ": "true",
        "CHECK_UPDATES": "false",
        # 拋棄式的值：這個資料庫不會離開暫存目錄
        "SECRET_KEY": os.urandom(32).hex(),
        "ADMIN_PASS": os.urandom(16).hex(),
    })
