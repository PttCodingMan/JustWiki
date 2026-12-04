"""Turn a JustWiki git backup into a backup .zip for Admin → Backup → Restore.

Run it from a clone of the backup repository:

    python3 restore.py [output.zip]

The output defaults to just-wiki-backup.zip next to this script. Uses only the
Python standard library, so it runs anywhere Python 3.9+ is installed.
"""
import argparse
import sqlite3
import sys
import tempfile
import zipfile
from pathlib import Path

DUMP_NAME = "just-wiki.sql"
DEFAULT_OUTPUT = "just-wiki-backup.zip"


def build_backup_zip(repo: Path, dest: Path) -> None:
    # Bytes, not read_text: newline translation would turn \r\n inside page
    # content into \n.
    dump = (repo / DUMP_NAME).read_bytes().decode("utf-8")
    media_dir = repo / "media"
    with tempfile.TemporaryDirectory() as staging:
        db_path = Path(staging) / "just-wiki.db"
        conn = sqlite3.connect(str(db_path))
        try:
            conn.executescript(dump)
        finally:
            conn.close()
        with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.write(db_path, "just-wiki.db")
            if media_dir.is_dir():
                for path in sorted(media_dir.iterdir()):
                    if path.is_file():
                        zf.write(path, f"media/{path.name}")


def main(argv: list) -> None:
    repo = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(
        prog="restore.py",
        description="Turn this JustWiki git backup into a backup .zip for "
        "Admin → Backup → Restore.",
    )
    parser.add_argument(
        "output",
        nargs="?",
        type=Path,
        default=repo / DEFAULT_OUTPUT,
        help=f"where to write the .zip (default: {DEFAULT_OUTPUT} next to this script)",
    )
    dest = parser.parse_args(argv[1:]).output
    build_backup_zip(repo, dest)
    print(f"Wrote {dest}. Upload it in JustWiki: Admin → Backup → Restore.")


if __name__ == "__main__":
    main(sys.argv)
