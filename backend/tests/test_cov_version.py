"""app.__version__: read from the repo-root VERSION file with fallbacks."""
from pathlib import Path

import app as app_pkg


def test_version_matches_repo_version_file():
    version_file = Path(app_pkg.__file__).resolve().parents[2] / "VERSION"
    assert app_pkg.__version__ == version_file.read_text(encoding="utf-8").strip()
    assert app_pkg._read_version() == app_pkg.__version__


def test_missing_version_file_falls_back(monkeypatch):
    def _missing(self, *a, **kw):
        raise FileNotFoundError(str(self))

    monkeypatch.setattr(Path, "read_text", _missing)
    assert app_pkg._read_version() == "0.0.0"


def test_second_candidate_used_when_first_unreadable(monkeypatch):
    seen = []

    def _read(self, *a, **kw):
        seen.append(self)
        if len(seen) == 1:
            raise OSError("permission denied")
        return "9.8.7\n"

    monkeypatch.setattr(Path, "read_text", _read)
    assert app_pkg._read_version() == "9.8.7"
    pkg_dir = Path(app_pkg.__file__).resolve()
    assert seen == [pkg_dir.parents[2] / "VERSION", pkg_dir.parents[1] / "VERSION"]


def test_empty_version_file_falls_back(monkeypatch):
    monkeypatch.setattr(Path, "read_text", lambda self, *a, **kw: "  \n")
    assert app_pkg._read_version() == "0.0.0"
