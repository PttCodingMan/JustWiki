import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from app.services import git_backup_restore


@pytest.fixture
def backup_repo(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    shutil.copy(git_backup_restore.__file__, repo / "restore.py")
    (repo / "just-wiki.sql").write_text("CREATE TABLE pages (id INTEGER PRIMARY KEY);\n")
    return repo


def _run(repo: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "restore.py", *args], cwd=repo, capture_output=True, text=True
    )


def _files(repo: Path) -> set:
    return {p.name for p in repo.iterdir()}


@pytest.mark.parametrize("flag", ["--help", "-h"])
def test_help_prints_usage_without_writing_a_backup(backup_repo, flag):
    result = _run(backup_repo, flag)

    assert result.returncode == 0
    assert "usage" in result.stdout.lower()
    assert _files(backup_repo) == {"restore.py", "just-wiki.sql"}


def test_unknown_option_fails_without_writing_a_backup(backup_repo):
    result = _run(backup_repo, "-x")

    assert result.returncode != 0
    assert _files(backup_repo) == {"restore.py", "just-wiki.sql"}


def test_without_arguments_writes_the_default_zip(backup_repo):
    result = _run(backup_repo)

    assert result.returncode == 0, result.stderr
    with zipfile.ZipFile(backup_repo / "just-wiki-backup.zip") as zf:
        assert "just-wiki.db" in zf.namelist()


def test_writes_to_the_given_output_path(backup_repo, tmp_path):
    dest = tmp_path / "out.zip"

    result = _run(backup_repo, str(dest))

    assert result.returncode == 0, result.stderr
    with zipfile.ZipFile(dest) as zf:
        assert "just-wiki.db" in zf.namelist()
    assert not (backup_repo / "just-wiki-backup.zip").exists()
