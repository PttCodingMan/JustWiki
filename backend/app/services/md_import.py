"""Convert a folder of Markdown files into JustWiki pages.

Covers the sources whose export *is* plain Markdown on disk:

  * ``markdown`` — any folder of ``.md`` files (GitHub wiki, MkDocs,
    Docusaurus, GitBook, a plain notes folder, …)
  * ``obsidian`` — an Obsidian vault (auto-detected via ``.obsidian/``)
  * ``hackmd``   — HackMD / HedgeDoc notes (a single ``.md`` or a zip of them)
  * ``notion``   — a Notion "Markdown & CSV" export (auto-detected from the
    32-hex page id Notion appends to every file name). A page with children
    has a folder of the same name; a database is ``<name>.csv`` (the current
    view) plus ``<name>_all.csv`` (every property) and a folder of row pages.
  * ``wikijs``   — a Wiki.js 2.x "Local File System" / Git storage dump
    (auto-detected from its page metadata block). Pages are ``<path>.md`` or,
    for the visual editor, ``<path>.html``; non-default locales sit under a
    ``<locale>/`` folder; uploads keep their folder path.

This module is pure: it reads an :class:`ImportSource`, plans the page tree,
rewrites links/embeds into JustWiki syntax and returns the pages and media to
create. It never touches the database or disk, so the router owns the
transaction and the tests can run it directly.

JustWiki-specific constraints the conversion has to respect:

  * ``[[x]]`` means *slug* x, and slugs are random — so every wikilink and
    relative ``.md`` link is resolved to a page in the batch and rewritten to
    ``[[slug|text]]``. Unresolvable links become plain text (and a warning)
    rather than links to a slug that doesn't exist.
  * ``![[x]]`` is page transclusion, not an image — Obsidian image embeds are
    rewritten to ``![alt](/api/media/…)``.
  * Raw HTML is escaped by the viewer (markdown-it ``html: false``), so
    ``<img>`` tags are rewritten to Markdown images.
  * Callouts are ``:::info|tip|warning|danger`` with no custom title, so a
    title becomes a bold first line.
"""
from __future__ import annotations

import base64
import binascii
import csv
import functools
import io
import itertools
import json
import posixpath
import re
import struct
import unicodedata
import uuid
import zipfile
from dataclasses import dataclass, field
from typing import Callable
from urllib.parse import unquote

from app.schemas import MAX_TITLE_LENGTH
from app.services.html_to_md import html_to_markdown
from app.services.markdown_text import on_table_row
from app.services.page_redirect import is_reserved, normalize_old_path

FLAVORS = ("markdown", "obsidian", "hackmd", "wikijs", "notion")

DOC_EXTS = (".md", ".markdown")
# Page formats some sources produce that only a source-specific mode reads.
_OTHER_PAGE_EXTS = (".html", ".htm", ".adoc", ".asciidoc")

# Attachment extension → (MIME, stored extension). Must stay a subset of the
# media router's ALLOWED_TYPES (asserted in tests) — imports may not smuggle
# in types a normal upload would refuse.
ASSET_TYPES: dict[str, tuple[str, str]] = {
    ".png": ("image/png", ".png"),
    ".jpg": ("image/jpeg", ".jpg"),
    ".jpeg": ("image/jpeg", ".jpg"),
    ".gif": ("image/gif", ".gif"),
    ".webp": ("image/webp", ".webp"),
    ".svg": ("image/svg+xml", ".svg"),
    ".pdf": ("application/pdf", ".pdf"),
    ".txt": ("text/plain", ".txt"),
}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}

# Path components that are never content: VCS/OS metadata, Obsidian's
# config + trash, dependency folders.
_SKIP_DIRS = {"__MACOSX", "node_modules"}

# Archive guards. The upload itself is capped by the router; these stop a
# small zip from expanding into something huge (zip bomb) or listing an
# absurd number of entries.
MAX_ENTRIES = 20_000
MAX_TOTAL_UNCOMPRESSED = 1024 * 1024 * 1024  # 1 GiB
MAX_DOC_BYTES = 10 * 1024 * 1024
MAX_WARNINGS = 300


class ImportFailed(ValueError):
    """The upload can't be imported at all (bad archive, nothing to import)."""


# ── Source archive ──────────────────────────────────────────────────────────


class ImportSource:
    """Read-only view over the uploaded files, keyed by POSIX relative path.

    Wraps either a zip archive or a single Markdown file. Reads are lazy so
    attachments nobody links to are never decompressed.
    """

    def __init__(self, entries: dict[str, Callable[[int], bytes]], has_obsidian_dir: bool,
                 obsidian_config: dict | None = None):
        self._entries = entries
        self.has_obsidian_dir = has_obsidian_dir
        self.obsidian_config = obsidian_config or {}
        self._read_total = 0

    @property
    def paths(self) -> list[str]:
        return list(self._entries)

    def head(self, path: str, n: int) -> bytes:
        """First ``n`` bytes, for format sniffing (not counted as a read)."""
        return self._entries[path](n)

    def read(self, path: str, limit: int) -> bytes | None:
        """Return the file's bytes, or None if it exceeds ``limit``."""
        data = self._entries[path](limit + 1)
        # Count what was inflated even when the file is then skipped as too
        # large: those bytes cost the same as accepted ones.
        self._read_total += len(data)
        if self._read_total > MAX_TOTAL_UNCOMPRESSED:
            raise ImportFailed("Archive expands to more than 1 GiB")
        if len(data) > limit:
            return None
        return data

    @classmethod
    def from_upload(cls, filename: str, content: bytes) -> "ImportSource":
        name = (filename or "").rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
        lower = name.lower()
        if lower.endswith(".zip"):
            return cls._from_zip(content)
        if lower.endswith(DOC_EXTS):
            return cls({name: lambda limit: content[:limit]}, has_obsidian_dir=False)
        raise ImportFailed("Upload a .zip archive or a single .md file")

    @staticmethod
    def _members(content: bytes) -> dict[str, tuple[zipfile.ZipFile, zipfile.ZipInfo]]:
        # ZipFile builds an object for every central-directory record when it
        # opens the archive, so count the records first. Folders have records
        # too, hence the room beyond MAX_ENTRIES files.
        max_records = 2 * MAX_ENTRIES
        if _central_directory_records(content, max_records) > max_records:
            raise ImportFailed(f"Archive has more than {MAX_ENTRIES} files")
        try:
            zf = zipfile.ZipFile(io.BytesIO(content))
        except zipfile.BadZipFile:
            raise ImportFailed("Invalid zip file")
        infos = [i for i in zf.infolist() if not i.is_dir()]
        if len(infos) > MAX_ENTRIES:
            raise ImportFailed(f"Archive has more than {MAX_ENTRIES} files")

        members: dict[str, tuple[zipfile.ZipFile, zipfile.ZipInfo]] = {}
        for info in infos:
            name = info.filename
            if not info.flag_bits & 0x800:
                # No UTF-8 flag: zipfile decoded the name as cp437. Many
                # tools write UTF-8 without setting the flag — try that.
                try:
                    name = name.encode("cp437").decode("utf-8")
                except (UnicodeEncodeError, UnicodeDecodeError):
                    pass
            path = _clean_path(name)
            if path:
                members[path] = (zf, info)
        return members

    @classmethod
    def _from_zip(cls, content: bytes) -> "ImportSource":
        raw = cls._members(content)
        # Notion hands a large export over as a zip holding only
        # `Export-<id>-Part-N.zip` files; their contents form one tree.
        if raw and all(_ext(p) == ".zip" for p in raw):
            budget = MAX_TOTAL_UNCOMPRESSED
            inner: dict[str, tuple[zipfile.ZipFile, zipfile.ZipInfo]] = {}
            for zf, info in raw.values():
                data = _read_member(zf, info, budget + 1)
                budget -= len(data)
                if budget < 0:
                    raise ImportFailed("Archive expands to more than 1 GiB")
                inner.update(cls._members(data))
            if len(inner) > MAX_ENTRIES:
                raise ImportFailed(f"Archive has more than {MAX_ENTRIES} files")
            raw = inner

        # A zip of a folder wraps everything in one top-level directory —
        # strip it so the vault's own folders become the top-level pages.
        # macOS adds a __MACOSX/ folder and .DS_Store beside it. A hidden
        # folder such as .obsidian/ still counts: the zip is the vault itself.
        visible = [p for p in raw if p.split("/", 1)[0] not in _SKIP_DIRS
                   and not ("/" not in p and p.startswith("."))]
        tops = {p.split("/", 1)[0] for p in visible}
        if len(tops) == 1 and all("/" in p for p in visible):
            prefix = next(iter(tops)) + "/"
            raw = {p[len(prefix):]: i for p, i in raw.items() if p.startswith(prefix)}

        has_obsidian = any(p.startswith(".obsidian/") for p in raw)
        obsidian_config: dict = {}
        app_json = raw.get(".obsidian/app.json")
        if app_json is not None and app_json[1].file_size <= 1024 * 1024:
            try:
                loaded = json.loads(app_json[0].read(app_json[1]))
                if isinstance(loaded, dict):
                    obsidian_config = loaded
            except (ValueError, UnicodeDecodeError):
                pass

        entries = {
            p: functools.partial(_read_member, zf, i) for p, (zf, i) in raw.items() if not _is_skipped(p)
        }
        return cls(entries, has_obsidian_dir=has_obsidian, obsidian_config=obsidian_config)


_EOCD = b"PK\x05\x06"
_EOCD64 = b"PK\x06\x06"
_EOCD64_LOCATOR = b"PK\x06\x07"
_CD_RECORD = b"PK\x01\x02"


def _central_directory_records(content: bytes, limit: int) -> int:
    """Count a zip's central-directory records, stopping once past ``limit``.

    Reads only the fixed-size headers, as zipfile itself locates the
    directory (end record within the last 64 KiB, zip64 end record just
    before its locator), so a huge directory costs nothing to reject.
    """
    eocd = content.rfind(_EOCD, max(0, len(content) - 65_557))
    if eocd < 0:
        raise ImportFailed("Invalid zip file")
    end = eocd
    (size,) = struct.unpack_from("<I", content, eocd + 12)
    locator = eocd - 20
    if size == 0xFFFFFFFF and locator >= 0 and content[locator:locator + 4] == _EOCD64_LOCATOR:
        end = locator - 56
        if end < 0 or content[end:end + 4] != _EOCD64:
            raise ImportFailed("Invalid zip file")
        (size,) = struct.unpack_from("<Q", content, end + 40)
    pos = end - size
    if pos < 0:
        raise ImportFailed("Invalid zip file")
    count = 0
    while pos + 46 <= end and content[pos:pos + 4] == _CD_RECORD and count <= limit:
        name_len, extra_len, comment_len = struct.unpack_from("<HHH", content, pos + 28)
        pos += 46 + name_len + extra_len + comment_len
        count += 1
    return count


def _is_skipped(path: str) -> bool:
    return any(part.startswith(".") or part in _SKIP_DIRS for part in path.split("/"))


def _read_member(zf: zipfile.ZipFile, info: zipfile.ZipInfo, limit: int) -> bytes:
    with zf.open(info) as fh:
        return fh.read(limit)


def _clean_path(name: str) -> str | None:
    """Normalise a zip member name; None for anything unsafe or empty.

    NFC because macOS archives store names decomposed (NFD) while the links
    inside notes are composed — Hangul / kana with dakuten would otherwise
    never resolve.
    """
    name = unicodedata.normalize("NFC", name).replace("\\", "/")
    if name.startswith("/") or re.match(r"^[A-Za-z]:", name):
        return None
    parts = [p for p in name.split("/") if p not in ("", ".")]
    if not parts or ".." in parts:
        return None
    return "/".join(parts)


# ── Result types ────────────────────────────────────────────────────────────


@dataclass
class PlannedPage:
    key: str
    slug: str
    title: str
    parent_key: str | None
    sort_order: int
    source_path: str | None
    content_md: str = ""
    tags: list[str] = field(default_factory=list)
    old_path: str | None = None  # normalised path in the old wiki, for redirects


@dataclass
class PlannedMedia:
    filename: str
    original_name: str
    mime_type: str
    data: bytes


@dataclass
class ImportResult:
    flavor: str
    pages: list[PlannedPage]  # parents before children
    media: list[PlannedMedia]
    warnings: list[dict]
    warnings_truncated: int = 0


# ── Frontmatter ─────────────────────────────────────────────────────────────

_YAML_LINE_RE = re.compile(r"^(?:[^\s:#-][^:]*:(?:[ \t]|$)|[ \t]+\S|-(?:[ \t]|$)|#)")
_FRONTMATTER_RE = re.compile(r"\A---[ \t]*\n(.*?\n)?(?:---|\.\.\.)[ \t]*(?:\n|\Z)", re.S)

# Keys the importer consumes (or that are pure rendering hints in the source
# tool). Anything else is user data and is preserved as a YAML block.
_CONSUMED_FM_KEYS = {
    "title", "tags", "tag", "aliases", "alias", "cssclasses", "cssclass",
    "lang", "breaks", "robots", "dir", "GA", "disqus", "type", "slideOptions",
}


def _unquote_scalar(v: str) -> str:
    v = v.strip()
    return v[1:-1] if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"" else v


def _parse_frontmatter(text: str, strict: bool = True) -> tuple[dict, str | None, str]:
    """Minimal YAML subset: top-level ``key: scalar``, ``key: [a, b]`` and
    ``key:`` followed by ``- item`` lines. Returns (data, raw_yaml, body).
    Nested structures are kept only in raw_yaml.
    """
    m = _FRONTMATTER_RE.match(text)
    if not m:
        return {}, None, text
    raw = m.group(1) or ""
    # A note may simply open with a `---` rule; only treat the block as
    # frontmatter when every line looks like YAML, or its text would be lost.
    # (Not for Wiki.js, whose metadata block is known to be one and whose
    # values are written verbatim — a multi-line description breaks YAML.)
    if strict and not all(_YAML_LINE_RE.match(line) for line in raw.split("\n") if line.strip()):
        return {}, None, text
    data: dict[str, object] = {}
    current: str | None = None
    for line in raw.split("\n"):
        item = line.lstrip()
        if not item or item.startswith("#"):
            continue
        if line[0] not in " \t-":
            key, sep, value = line.partition(":")
            current, value = (key.strip() if sep else None), value.strip()
            if current is None:
                continue
            if value.startswith("[") and value.endswith("]"):
                data[current] = [_unquote_scalar(x) for x in value[1:-1].split(",") if x.strip()]
            else:
                data[current] = _unquote_scalar(value) if value else []
        elif current is not None and item.startswith("- ") and isinstance(data.get(current), list):
            data[current].append(_unquote_scalar(item[2:]))
    return data, raw, text[m.end():]


def _as_list(value) -> list[str]:
    if isinstance(value, str):
        value = re.split(r"[,\s]+", value)
    return [s for s in (str(v).strip() for v in value or ()) if s]


def _norm_tags(values) -> list[str]:
    tags = (v.strip().lstrip("#").strip() for v in values)
    return list(dict.fromkeys(t for t in tags if t and len(t) <= 100))


# ── Code-aware text splitting ───────────────────────────────────────────────

_FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
_INLINE_CODE_RE = re.compile(r"(`+)(?!`)(.+?)(?<!`)\1(?!`)", re.S)


def _split_code_blocks(text: str) -> list[tuple[bool, str]]:
    """Split into (is_code, chunk) runs. Fenced code and ``$$`` math blocks
    are code; transformations only touch prose chunks."""
    chunks: list[tuple[bool, list[str]]] = []
    fence: str | None = None
    in_math = False
    for line in text.split("\n"):
        m = _FENCE_RE.match(line)
        if fence is not None or in_math:
            chunks[-1][1].append(line)
            if in_math:
                in_math = line.strip() != "$$"
            elif (m and m.group(1)[0] == fence[0] and len(m.group(1)) >= len(fence)
                  and not line[m.end():].strip()):
                fence = None
        elif m or line.strip() == "$$":
            chunks.append((True, [line]))
            fence, in_math = (m.group(1), False) if m else (None, True)
        elif chunks and not chunks[-1][0]:
            chunks[-1][1].append(line)
        else:
            chunks.append((False, [line]))
    return [(is_code, "\n".join(lines)) for is_code, lines in chunks]


def _map_prose(text: str, fn: Callable[[str], str]) -> str:
    """Apply ``fn`` to the prose chunks of ``text``, leaving code untouched."""
    return "\n".join(chunk if is_code else fn(chunk) for is_code, chunk in _split_code_blocks(text))


_ATX_H1_RE = re.compile(r"^ {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$", re.M)


def _first_h1(text: str) -> tuple[str, int, int] | None:
    """(title, start, end) of the first ATX H1 outside code, or None."""
    offset = 0
    for is_code, chunk in _split_code_blocks(text):
        if not is_code:
            m = _ATX_H1_RE.search(chunk)
            if m:
                return m.group(1).strip(), offset + m.start(), offset + m.end()
        offset += len(chunk) + 1
    return None


def _protect_inline_code(text: str) -> tuple[str, list[str]]:
    saved: list[str] = []

    def stash(m: re.Match) -> str:
        saved.append(m.group(0))
        return f"\x00{len(saved) - 1}\x00"

    return _INLINE_CODE_RE.sub(stash, text), saved


def _restore_inline_code(text: str, saved: list[str]) -> str:
    return re.sub(r"\x00(\d+)\x00", lambda m: saved[int(m.group(1))], text)


# ── Callouts / admonitions ──────────────────────────────────────────────────

_CALLOUT_KIND = {
    **dict.fromkeys(
        ["note", "info", "abstract", "summary", "tldr", "todo", "question",
         "help", "faq", "quote", "cite", "example", "spoiler"], "info"),
    **dict.fromkeys(["tip", "hint", "important", "success", "check", "done"], "tip"),
    **dict.fromkeys(["warning", "caution", "attention"], "warning"),
    **dict.fromkeys(["danger", "error", "bug", "failure", "fail", "missing"], "danger"),
}

_QUOTE_CALLOUT_RE = re.compile(r"^( {0,3})>[ \t]?\[!([A-Za-z][\w-]*)\][+-]?[ \t]*(.*)$")
_QUOTE_PREFIX_RE = re.compile(r"^ {0,3}>[ \t]?")
_CONTAINER_OPEN_RE = re.compile(r"^( {0,3})(:{3,})[ \t]*([A-Za-z][\w-]*)[ \t]*(.*)$")
_CONTAINER_CLOSE_RE = re.compile(r"^ {0,3}:{3,}[ \t]*$")


def _convert_callouts(text: str) -> str:
    """Obsidian / GitHub ``> [!type] Title`` blockquotes and HackMD /
    Docusaurus ``:::type Title`` containers → JustWiki ``:::kind``.

    Runs over the whole document (code chunks are passed through), so a
    container can span a fenced block. Markers are emitted as their own
    paragraphs — the same shape the editor's slash command inserts — so the
    Milkdown round-trip keeps them on separate lines.
    """
    out: list[str] = []
    depth = 0  # open ``:::`` containers

    def blank_before() -> None:
        if out and out[-1].strip():
            out.append("")

    def open_marker(indent: str, marker: str, title: str) -> None:
        blank_before()
        out.extend([indent + marker, ""])
        if title:
            out.extend([f"{indent}**{title}**", ""])

    def close_marker(marker: str, following: list[str]) -> None:
        blank_before()
        out.append(marker)
        if following and following[0].strip():
            out.append("")

    for is_code, chunk in _split_code_blocks(text):
        if is_code:
            out.extend(chunk.split("\n"))
            continue
        lines = chunk.split("\n")
        i = 0
        while i < len(lines):
            line = lines[i]
            i += 1
            m = _QUOTE_CALLOUT_RE.match(line)
            if m:
                indent, kind, title = m.group(1), m.group(2).lower(), m.group(3).strip()
                body: list[str] = []
                while i < len(lines) and _QUOTE_PREFIX_RE.match(lines[i]):
                    body.append(_QUOTE_PREFIX_RE.sub("", lines[i], count=1))
                    i += 1
                while body and not body[-1].strip():
                    body.pop()
                open_marker(indent, f":::{_CALLOUT_KIND.get(kind, 'info')}", title)
                out.extend(f"{indent}{b}" if b else b for b in body)
                close_marker(f"{indent}:::", lines[i:i + 1])
            elif m := _CONTAINER_OPEN_RE.match(line):
                indent, colons, kind, title = m.groups()
                depth += 1
                open_marker(indent, colons + _CALLOUT_KIND.get(kind.lower(), kind), title.strip())
                while i < len(lines) and not lines[i].strip():
                    i += 1
            elif depth and _CONTAINER_CLOSE_RE.match(line):
                depth -= 1
                close_marker(line, lines[i:i + 1])
            else:
                out.append(line)
    return "\n".join(out)


# A line that starts a new block — a soft break before it is not a line
# break inside a paragraph.
_BLOCK_START_RE = re.compile(
    r"^(?: {0,3}(?:#{1,6}(?:[ \t]|$)|>|\||:{3,}|\$\$|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$|=+[ \t]*$)"
    r"|[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))")


def _soft_breaks_to_hard(chunk: str) -> str:
    """Obsidian (default) and HackMD render a single newline as a line break;
    CommonMark joins the lines. Add the canonical two-space hard break so the
    text keeps its shape. Only between two lines of the same paragraph."""
    lines = chunk.split("\n")
    for i in range(len(lines) - 1):
        cur, nxt = lines[i], lines[i + 1]
        cq, nq = _QUOTE_PREFIX_RE.match(cur), _QUOTE_PREFIX_RE.match(nxt)
        if bool(cq) != bool(nq):
            continue
        if cq:  # both quote lines: compare the quoted content
            cur, nxt = cur[cq.end():], nxt[nq.end():]
        if (cur.strip() and nxt.strip() and not _BLOCK_START_RE.match(nxt)
                and not re.match(r"^ {0,3}(?:#{1,6}(?:[ \t]|$)|\||:{3,}|\$\$)", cur)
                and not cur.endswith(("  ", "\\")) and not re.search(r"<br\s*/?>$", cur, re.I)):
            lines[i] = lines[i].rstrip(" \t") + "  "
    return "\n".join(lines)


# ── HackMD specifics ────────────────────────────────────────────────────────

_HACKMD_TAGS_LINE_RE = re.compile(r"^#{6}[ \t]+tags:[ \t]*(.*)$", re.M | re.I)
_HACKMD_TOC_RE = re.compile(r"^[ \t]*\[toc\][ \t]*$\n?", re.M | re.I)
_HACKMD_EMBED_RE = re.compile(
    r"\{%[ \t]*(youtube|vimeo|gist|slideshare|speakerdeck|pdf|figma)[ \t]+(\S+?)[ \t]*%\}", re.I)
_HACKMD_EMBED_URL = {
    "youtube": "https://www.youtube.com/watch?v={}",
    "vimeo": "https://vimeo.com/{}",
    "gist": "https://gist.github.com/{}",
    "slideshare": "https://www.slideshare.net/{}",
    "speakerdeck": "https://speakerdeck.com/player/{}",
}


def _hackmd_tags(text: str) -> tuple[list[str], str]:
    tags: list[str] = []

    def take(m: re.Match) -> str:
        tags.extend(re.findall(r"`([^`]+)`", m.group(1)) or _as_list(m.group(1)))
        return ""

    return tags, _HACKMD_TAGS_LINE_RE.sub(take, text)


def _hackmd_embeds(text: str) -> str:
    def repl(m: re.Match) -> str:
        kind, url = m.group(1).lower(), m.group(2)
        if kind in _HACKMD_EMBED_URL and not url.startswith("http"):
            url = _HACKMD_EMBED_URL[kind].format(url)
        return f"[{kind.capitalize()}: {url}]({url})"

    return _HACKMD_EMBED_RE.sub(repl, _HACKMD_TOC_RE.sub("", text))


# ── Obsidian specifics ──────────────────────────────────────────────────────

_OBSIDIAN_COMMENT_RE = re.compile(r"%%.*?%%", re.S)
_BLOCK_ID_RE = re.compile(r"[ \t]+\^[A-Za-z0-9-]+[ \t]*$", re.M)
# Obsidian tags: start of line or after whitespace, must contain at least one
# non-digit. Headings (`# x`) don't match because `#` is followed by a space.
_INLINE_TAG_RE = re.compile(r"(?:^|(?<=\s))#([\w/-]*[^\W\d][\w/-]*)", re.M)


# ── Wiki.js specifics ───────────────────────────────────────────────────────
# Formats taken from Wiki.js 2.5 source: server/helpers/page.js
# (injectPageMetadata, localeSegmentRegex), server/modules/storage/disk and
# server/modules/rendering/html-core (link rules).

_WIKIJS_FM_KEYS = {"description", "published", "date", "editor", "dateCreated"}
_HTML_META_RE = re.compile(r"\A<!--[ \t]*\n(.*?)\n-->[ \t]*(?:\n|\Z)", re.S)
_WIKIJS_SIGNATURE_RE = re.compile(
    r"\A(?:---|<!--)[ \t]*\n(?:[^\n]*\n){0,40}?editor:[^\n]*\n(?:[^\n]*\n){0,40}?dateCreated:")
_LOCALE_SEGMENT_RE = re.compile(r"^[A-Za-z]{2}(?:-[A-Za-z]{2})?$")
_WIKIJS_SYSTEM_LINK_RE = re.compile(r"^[A-Za-z](?:/|$)")  # /t/tag, /i/42, /s/…
# markdown-it-attrs blocks: {.class #id key="value"}
_WIKIJS_ATTR_RE = re.compile(
    r"[ \t]*\{[ \t]*(?:(?:[.#][\w-]+|[\w-]+=(?:\"[^\"\n]*\"|'[^'\n]*'|[^\s}\"']+))[ \t]*)+\}")
_WIKIJS_CALLOUT_ATTR_RE = re.compile(
    r"^[ \t]*\{[^{}\n]*\.is-(info|success|warning|danger)\b[^{}\n]*\}[ \t]*$")
# markdown-it-imsize: ![alt](src =100x200)
_WIKIJS_IMSIZE_RE = re.compile(r"(!\[[^\]\n]*\]\([^)\s]+)[ \t]+=\d*x\d*([ \t]+\"[^\"\n]*\")?\)")
_WIKIJS_DIAGRAM_RE = re.compile(r"^```diagram[ \t]*\n(.*?)\n```[ \t]*$", re.M | re.S)


def _looks_like_wikijs(source: ImportSource) -> bool:
    """Wiki.js writes the same metadata block at the top of every page."""
    pages = [p for p in source.paths if _ext(p) in (".md", ".html")][:20]
    return any(_WIKIJS_SIGNATURE_RE.match(
        source.head(p, 4096).decode("utf-8", "replace").replace("\r\n", "\n").lstrip("\ufeff"))
        for p in pages)


def _wikijs_callouts(text: str) -> str:
    """``> text`` followed by ``{.is-info}`` (or ending in ``> {.is-info}``)
    → an Obsidian-style ``> [!info]`` header that _convert_callouts handles."""
    def convert(chunk: str) -> str:
        lines = chunk.split("\n")
        for i, line in enumerate(lines):
            qm = _QUOTE_PREFIX_RE.match(line)
            m = _WIKIJS_CALLOUT_ATTR_RE.match(line[qm.end():] if qm else line)
            if m:
                start = i
                while start and _QUOTE_PREFIX_RE.match(lines[start - 1]):
                    start -= 1
                if start < i:  # moves a line backwards; the length is unchanged
                    del lines[i]
                    lines.insert(start, f"> [!{m.group(1)}]")
        return "\n".join(lines)

    return _map_prose(text, convert)


# ── Link rewriting ──────────────────────────────────────────────────────────

# ── Notion specifics ────────────────────────────────────────────────────────

_NOTION_ID_RE = re.compile(r" ([0-9a-f]{32})$")
_NOTION_FILE_RE = re.compile(r" [0-9a-f]{32}(?:_all)?\.(?:md|csv)$")
_NOTION_ALL_CSV = "_all.csv"
_NOTION_URL_RE = re.compile(r"https?://(?:www\.)?notion\.(?:so|site)/[^?#]*?([0-9a-f]{32})(?:[?#]|$)")
_NOTION_ASIDE_OPEN_RE = re.compile(r"^<aside>[ \t]*$", re.M)
_NOTION_ASIDE_CLOSE_RE = re.compile(r"^</aside>[ \t]*$", re.M)
_NOTION_ICON_RE = re.compile(r'<img\b[^>]*\bsrc="https://www\.notion\.so/icons/[^"]*"[^>]*>[ \t]*')
_NOTION_PROPERTY_RE = re.compile(r"^([^\s:][^:\n]*): (.*)$")
# A relation value: `Name (Name%20<id>.md)`, comma-separated when several.
_NOTION_RELATION_RE = re.compile(r"(?:^|(?<=, ))([^,]+?) \(([^\s()]+?\.(?:md|csv))\)")


def _looks_like_notion(source: ImportSource) -> bool:
    return any(_NOTION_FILE_RE.search(p) for p in source.paths)


def _strip_notion_id(name: str) -> str:
    return _NOTION_ID_RE.sub("", name) or name


def _notion_callouts(text: str) -> str:
    """Notion writes a callout as an ``<aside>`` block whose first line
    starts with its icon: an emoji (kept) or a Notion icon image (dropped)."""
    text = _NOTION_ICON_RE.sub("", text)
    return _NOTION_ASIDE_CLOSE_RE.sub(":::", _NOTION_ASIDE_OPEN_RE.sub(":::info", text))


_WIKILINK_RE = re.compile(r"(!?)\[\[([^\[\]\n]+?)\]\]")
_MD_LINK_RE = re.compile(
    r"(!?)\[((?:\\.|[^\[\]\\]|\[(?:\\.|[^\[\]\\])*\])*)\]"
    r"\([ \t]*(<[^<>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*)"
    r"((?:[ \t]+(?:\"[^\"\n]*\"|'[^'\n]*'|\([^()\n]*\)))?)[ \t]*\)")
_REF_DEF_RE = re.compile(r"^( {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*)(<[^<>\n]*>|\S+)(.*)$", re.M)
_HTML_IMG_RE = re.compile(r"<img\b[^>]*>", re.I)
_HTML_ATTR_RE = re.compile(r"""\b(src|alt|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""", re.I)
# The viewer escapes raw HTML (markdown-it `html: false`), so common tags are
# translated and pure layout wrappers dropped; anything else stays (shown as
# text) and is reported.
_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
_HTML_A_RE = re.compile(r"<a\b([^>]*)>(.*?)</a\s*>", re.I | re.S)
_HTML_INLINE = [
    (re.compile(r"<(strong|b)\b[^>]*>(.*?)</\1\s*>", re.I | re.S), r"**\2**"),
    (re.compile(r"<(em|i)\b[^>]*>(.*?)</\1\s*>", re.I | re.S), r"*\2*"),
    (re.compile(r"<(s|del|strike)\b[^>]*>(.*?)</\1\s*>", re.I | re.S), r"~~\2~~"),
    (re.compile(r"<(code|kbd|samp|tt)\b[^>]*>([^`<]*?)</\1\s*>", re.I), r"`\2`"),
    (re.compile(r"<summary\b[^>]*>(.*?)</summary\s*>", re.I | re.S), r"**\1**"),
    (re.compile(r"^([ \t]*)<hr\b[^>]*>[ \t]*$", re.I | re.M), r"\1---"),
]
_HTML_WRAPPER_RE = re.compile(
    r"</?(?:p|div|span|center|section|article|header|footer|main|nav|aside|figure|figcaption"
    r"|picture|source|small|big|font|u|ins|mark|sub|sup|abbr|details|summary)\b[^<>]*>", re.I)
_HTML_TAG_RE = re.compile(r"</?([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*)?/?>")
_HTML_BLOCK_START_RE = re.compile(r"^ {0,3}<(?:/?[A-Za-z]|!--)")
_EXTERNAL_RE = re.compile(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:|//|#)")


def _html_attrs(tag: str) -> dict[str, str]:
    """src/alt/href of an HTML tag (lower-cased names; the last one wins)."""
    return {am.group(1).lower(): next(g for g in am.groups()[1:] if g is not None)
            for am in _HTML_ATTR_RE.finditer(tag)}


def _natural_key(s: str):
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", s.casefold())]


def _strip_doc_ext(path: str, exts: tuple[str, ...] = DOC_EXTS) -> str:
    return next((path[:-len(ext)] for ext in exts if path.lower().endswith(ext)), path)


def _is_index_name(path: str) -> bool:
    """index.md / README.md / README.zh-TW.md — names that say nothing."""
    stem = posixpath.basename(_strip_doc_ext(path)).lower()
    return stem.split(".", 1)[0] in ("index", "readme")


def _ext(path: str) -> str:
    return posixpath.splitext(path)[1].lower()


def _escape_md(text: str) -> str:
    return re.sub(r"([\\`*_\[\]])", r"\\\1", text)


def _safe_label(text: str) -> str:
    """Make text safe inside ``[[slug|text]]`` (no ``]]`` or newlines)."""
    return re.sub(r"\s*\n\s*", " ", text).replace("]]", "] ]").strip()


@dataclass
class _Doc:
    path: str
    text: str = ""
    title: str = ""
    tags: list[str] = field(default_factory=list)
    aliases: list[str] = field(default_factory=list)
    frontmatter_raw: str | None = None
    breaks: bool | None = None  # frontmatter `breaks:` override
    description: str = ""
    csv_rows: list[list[str]] | None = None  # a Notion database


class _Converter:
    def __init__(self, source: ImportSource, flavor: str, new_slug: Callable[[], str], max_asset_bytes: int):
        self.source = source
        self.flavor = flavor
        self.new_slug = new_slug
        self.max_asset_bytes = max_asset_bytes
        self.warnings: list[dict] = []
        self.warnings_truncated = 0
        self.too_large = 0  # documents skipped for exceeding MAX_DOC_BYTES
        # Obsidian (unless "Strict line breaks" is on) and HackMD render a
        # single newline as a line break; plain Markdown follows CommonMark.
        self.soft_breaks = flavor in ("hackmd", "notion") or (
            flavor == "obsidian" and not source.obsidian_config.get("strictLineBreaks"))

        # Wiki.js stores visual-editor pages as .html next to the .md ones;
        # a Notion database is a .csv.
        self.doc_exts = DOC_EXTS + {"wikijs": (".html",), "notion": (".csv",)}.get(flavor, ())
        self.docs: dict[str, _Doc] = {}
        self.read_path: dict[str, str] = {}  # doc path → file holding its content
        self.asset_paths: dict[str, str] = {}  # lower path → real path
        self.asset_by_name: dict[str, list[str]] = {}
        self.skipped_pages: list[str] = []
        for path in source.paths:
            ext = _ext(path)
            if flavor == "notion" and path.lower() == "index.html":
                continue  # Notion's table of contents of the export
            if flavor == "notion" and path.lower().endswith(_NOTION_ALL_CSV):
                # Same database as `<name>.csv`, with every property rather
                # than the current view's columns.
                plain = path[:-len(_NOTION_ALL_CSV)] + ".csv"
                self.read_path[plain] = path
                self.docs.setdefault(plain, _Doc(plain))
            elif ext in self.doc_exts:
                self.docs.setdefault(path, _Doc(path))
            elif ext in _OTHER_PAGE_EXTS:
                self.skipped_pages.append(path)
            else:
                self.asset_paths[path.lower()] = path
                self.asset_by_name.setdefault(posixpath.basename(path).lower(), []).append(path)

        # Filled during planning.
        self.pages: dict[str, PlannedPage] = {}
        self.doc_page: dict[str, str] = {}  # doc path → page key
        self.title_by_slug: dict[str, str] = {}
        self.folder_pages: dict[str, str] = {}  # lower folder path → page key
        self.doc_by_noext: dict[str, str] = {}
        self.doc_by_stem: dict[str, list[str]] = {}
        self.doc_by_alias: dict[str, list[str]] = {}
        self.media: dict[str, PlannedMedia | None] = {}  # asset path → media (None = rejected)
        self.media_order: list[PlannedMedia] = []
        self.notion_slugs: dict[str, str] = {}  # Notion page id → slug

    def _noext(self, path: str) -> str:
        return _strip_doc_ext(path, self.doc_exts)

    # ── warnings ──
    def warn(self, path: str | None, message: str) -> None:
        if len(self.warnings) >= MAX_WARNINGS:
            self.warnings_truncated += 1
            return
        self.warnings.append({"file": path, "message": message})

    # ── reading + metadata ──
    def load_docs(self) -> None:
        wikijs = self.flavor == "wikijs"
        consumed = _CONSUMED_FM_KEYS | (_WIKIJS_FM_KEYS if wikijs else set())
        for path in list(self.docs):
            data = self.source.read(self.read_path.get(path, path), MAX_DOC_BYTES)
            if data is None:
                self.warn(path, "Skipped: file is larger than 10 MB")
                self.too_large += 1
                del self.docs[path]
                continue
            data = data.removeprefix(b"\xef\xbb\xbf")
            try:
                text = data.decode("utf-8")
            except UnicodeDecodeError:
                text = data.decode("utf-8", errors="replace")
                self.warn(path, "Not valid UTF-8; undecodable bytes were replaced")
            if _ext(path) == ".csv":
                self.docs[path].csv_rows = list(csv.reader(io.StringIO(text, newline="")))
                continue
            text = text.replace("\r\n", "\n").replace("\r", "\n")
            if _ext(path) == ".html":  # Wiki.js visual-editor page
                m = _HTML_META_RE.match(text)
                fm = _parse_frontmatter(f"---\n{m.group(1)}\n---\n", strict=False)[0] if m else {}
                raw, body = None, html_to_markdown(text[m.end():] if m else text)
            else:
                fm, raw, body = _parse_frontmatter(text, strict=not wikijs)
            doc = self.docs[path]
            doc.text = body
            title, tags, aliases, breaks = (fm.get(k) for k in ("title", "tags", "aliases", "breaks"))
            doc.title = title.strip() if isinstance(title, str) else ""
            if wikijs:
                # Wiki.js joins tag names with ", " — tags may contain spaces.
                doc.tags = [t.strip() for t in tags.split(",")] if isinstance(tags, str) else []
                if isinstance(fm.get("description"), str):
                    doc.description = fm["description"].strip()
                if str(fm.get("published", "")).lower() == "false":
                    self.warn(path, "Page was unpublished in Wiki.js; imported as a normal page")
            else:
                doc.tags = _as_list(tags) + _as_list(fm.get("tag"))
            doc.aliases = (_as_list(aliases) if isinstance(aliases, list)
                           else [str(aliases)] if aliases else [])
            if isinstance(fm.get("alias"), str):
                doc.aliases.append(fm["alias"])
            if isinstance(breaks, str) and breaks.lower() in ("true", "false"):
                doc.breaks = breaks.lower() == "true"
            if raw is not None and any(k not in consumed for k in fm):
                doc.frontmatter_raw = raw.rstrip("\n")
            if self.flavor == "hackmd":
                tags, doc.text = _hackmd_tags(doc.text)
                doc.tags += tags

        for path in self.docs:
            noext = self._noext(path).lower()
            self.doc_by_noext[noext] = path
            self.doc_by_stem.setdefault(posixpath.basename(noext), []).append(path)
            for alias in self.docs[path].aliases:
                self.doc_by_alias.setdefault(alias.strip().lower(), []).append(path)

    # ── tree planning ──
    def plan_tree(self) -> None:
        folders: set[str] = set()
        for path in self.docs:
            d = posixpath.dirname(path)
            while d:
                folders.add(d)
                d = posixpath.dirname(d)

        # Folder notes: a doc that *is* the folder's page rather than a child
        # of it. Checked in priority order; a doc can only claim one folder.
        folder_note: dict[str, str] = {}
        claimed: set[str] = set()
        lower_docs = {p.lower(): p for p in self.docs}
        for folder in sorted(folders, key=lambda f: -f.count("/")):
            name, parent = posixpath.basename(folder), posixpath.dirname(folder)
            candidates = (f"{folder}/index", f"{folder}/readme", f"{folder}/{name}",
                          f"{parent}/{name}" if parent else name)
            hit = next((hit for cand in candidates for ext in self.doc_exts
                        if (hit := lower_docs.get(f"{cand}{ext}".lower())) and hit not in claimed), None)
            if hit:
                folder_note[folder] = hit
                claimed.add(hit)

        # Siblings per parent folder ("" = import root).
        children: dict[str, list[tuple[bool, str, str]]] = {}
        for folder in folders:
            children.setdefault(posixpath.dirname(folder), []).append(
                (True, self._display_name(folder), folder))
        for path in self.docs:
            if path not in claimed:
                children.setdefault(posixpath.dirname(path), []).append(
                    (False, self._display_name(self._noext(path)), path))

        def visit(folder: str, parent_key: str | None) -> None:
            entries = sorted(children.get(folder, []), key=lambda e: (
                # Wiki.js's root page is `home`; keep it first, like its nav.
                not (self.flavor == "wikijs" and not folder and e[1].lower() == "home"),
                not e[0], _natural_key(e[1])))
            for order, (is_folder, name, ref) in enumerate(entries):
                key = f"dir:{ref}" if is_folder else f"doc:{ref}"
                doc_path = folder_note.get(ref) if is_folder else ref
                self._add_page(key, self._title_for(doc_path, name), parent_key, order, doc_path)
                if is_folder:
                    visit(ref, key)

        visit("", None)

    def _display_name(self, path: str) -> str:
        name = posixpath.basename(path)
        return _strip_notion_id(name) if self.flavor == "notion" else name

    def _title_for(self, doc_path: str | None, fallback: str) -> str:
        if doc_path is None:
            return fallback
        doc = self.docs[doc_path]
        if doc.title:
            return doc.title
        # Obsidian names a note by its file name; only index/README notes
        # take their title from the H1.
        h1 = (self.flavor != "obsidian" or _is_index_name(doc_path)) and _first_h1(doc.text)
        return h1[0] if h1 else fallback

    def _add_page(self, key: str, title: str, parent_key: str | None, order: int, doc_path: str | None) -> None:
        page = self.pages[key] = PlannedPage(
            key=key, slug=self.new_slug(), title=title[:MAX_TITLE_LENGTH] or "Untitled",
            parent_key=parent_key, sort_order=order, source_path=doc_path,
        )
        self.title_by_slug[page.slug] = page.title
        if doc_path is not None:
            self.doc_page[doc_path] = key

    # ── resolution ──
    def _pick(self, candidates: list[str], from_dir: str) -> str:
        """Obsidian's tie-break: prefer the same folder, then the shortest path."""
        return sorted(candidates, key=lambda p: (posixpath.dirname(p) != from_dir, p.count("/"), p))[0]

    @staticmethod
    def _lookup(index: dict[str, str], t: str, from_dir: str) -> str | None:
        """Exact match relative to ``from_dir``, then from the import root."""
        rel = posixpath.normpath(posixpath.join(from_dir.lower(), t))
        return index.get(rel) or index.get(t)

    def resolve_doc(self, target: str, from_dir: str) -> str | None:
        t = self._noext(unicodedata.normalize("NFC", target).strip().strip("/")).lower()
        if not t:
            return None
        if hit := self._lookup(self.doc_by_noext, t, from_dir):
            return hit
        if "/" in t:
            hits = [p for k, p in self.doc_by_noext.items() if k.endswith("/" + t)]
        else:
            hits = self.doc_by_stem.get(t, [])
        if not hits and self.flavor == "obsidian":
            hits = self.doc_by_alias.get(target.strip().lower(), [])
        return self._pick(hits, from_dir) if hits else None

    def resolve_asset(self, target: str, from_dir: str) -> str | None:
        t = unicodedata.normalize("NFC", target).strip().strip("/").lower()
        if not t:
            return None
        if hit := self._lookup(self.asset_paths, t, from_dir):
            return hit
        hits = [p for p in self.asset_by_name.get(posixpath.basename(t), [])
                if "/" not in t or p.lower().endswith("/" + t)]
        return self._pick(hits, from_dir) if hits else None

    def media_url(self, asset_path: str, from_path: str) -> str | None:
        """Plan the asset as media (once) and return its URL, or None."""
        if asset_path in self.media:
            m = self.media[asset_path]
            return f"/api/media/{m.filename}" if m else None
        self.media[asset_path] = None
        ext = _ext(asset_path)
        if ext not in ASSET_TYPES:
            self.warn(from_path, f"Attachment type not supported, left as text: {asset_path}")
            return None
        data = self.source.read(asset_path, self.max_asset_bytes)
        return self._plan_media(asset_path, data, ext, posixpath.basename(asset_path), from_path)

    def _plan_media(self, key: str, data: bytes | None, ext: str, name: str, from_path: str) -> str | None:
        """Validate ``data`` (None = too large to read) and plan it as media."""
        mime, stored_ext = ASSET_TYPES[ext]
        if data is None or len(data) > self.max_asset_bytes:
            self.warn(from_path, f"Attachment exceeds the upload size limit: {key}")
            return None
        from app.services.media_files import check_media_content
        error = check_media_content(data, mime)
        if error:
            self.warn(from_path, f"Attachment rejected ({error}): {key}")
            return None
        media = self.media[key] = PlannedMedia(
            filename=f"{uuid.uuid4().hex}{stored_ext}", original_name=name, mime_type=mime, data=data)
        self.media_order.append(media)
        return f"/api/media/{media.filename}"

    def _wikijs_diagrams(self, text: str, doc_path: str) -> str:
        """Wiki.js ```diagram fences hold a base64 SVG (draw.io export)."""
        counter = itertools.count(1)

        def repl(m: re.Match) -> str:
            n = next(counter)
            try:
                data = base64.b64decode(re.sub(r"\s+", "", m.group(1)), validate=True)
            except (binascii.Error, ValueError):
                self.warn(doc_path, "Diagram block is not valid base64; kept as code")
                return m.group(0)
            url = self._plan_media(f"diagram #{n} (kept as code)", data, ".svg", f"diagram-{n}.svg", doc_path)
            return f"![diagram]({url})" if url else m.group(0)

        return _WIKIJS_DIAGRAM_RE.sub(repl, text)

    # ── content conversion ──
    def convert_doc(self, doc_path: str) -> str:
        doc = self.docs[doc_path]
        if doc.csv_rows is not None:
            return self._notion_table(doc)
        page = self.pages[self.doc_page[doc_path]]
        text = doc.text

        # Drop the first H1 when it just repeats the page title (the viewer
        # already shows the title above the content).
        h1 = _first_h1(text)
        if h1 and h1[0].casefold() == page.title.strip().casefold():
            before, after = text[:h1[1]].rstrip("\n"), text[h1[2]:].lstrip("\n")
            text = f"{before}\n\n{after}" if before.strip() else after

        if self.flavor == "wikijs":
            text = self._wikijs_diagrams(text, doc_path)
            text = _wikijs_callouts(text)
            if doc.description:
                text = f"*{_escape_md(doc.description)}*\n\n{text}"
        if self.flavor == "notion":
            text = _notion_callouts(self._notion_properties(text))
        out = _map_prose(_convert_callouts(text), lambda chunk: self._convert_prose(chunk, doc)).strip("\n")
        if doc.frontmatter_raw:
            out = f"```yaml\n{doc.frontmatter_raw}\n```\n\n{out}".rstrip("\n")
        return out + "\n" if out else ""

    @staticmethod
    def _notion_properties(text: str) -> str:
        """A database row page opens with one ``Property: value`` line per
        property. Relation values name their pages with a bare path in
        parentheses; make them links so the link pass resolves them."""
        block, sep, rest = text.partition("\n\n")
        props = [_NOTION_PROPERTY_RE.match(line) for line in block.split("\n")]
        if not all(props):
            return text
        linked = [f"{m.group(1)}: {_NOTION_RELATION_RE.sub(r'[\1](\2)', m.group(2))}" for m in props]
        return "\n".join(linked) + sep + rest

    def _notion_table(self, doc: _Doc) -> str:
        rows = [row for row in doc.csv_rows if any(cell.strip() for cell in row)]
        if not rows:
            return ""
        width = max(len(row) for row in rows)
        # Relation paths are relative to the page holding the database: the
        # parent of the folder the CSV sits in.
        from_dir = posixpath.dirname(posixpath.dirname(doc.path))

        def relation(m: re.Match) -> str:
            name, target = m.group(1), unquote(m.group(2))
            linked = self.resolve_doc(target, from_dir)
            if linked is None:
                self.warn(doc.path, f"Link target not found in the import: {target}")
                return name
            # `\|` keeps the table cell from splitting at the label separator.
            return f"[[{self._doc_slug(linked)}\\|{_safe_label(name)}]]"

        def cell(value: str) -> str:
            value = " ".join(value.split()).replace("|", "\\|")
            return _NOTION_RELATION_RE.sub(relation, value)

        def line(row: list[str]) -> str:
            return "| " + " | ".join(cell(v) for v in row + [""] * (width - len(row))) + " |"

        table = [line(rows[0]), "| " + " | ".join(["---"] * width) + " |"]
        table += [line(row) for row in rows[1:]]
        return "\n".join(table) + "\n"

    def _convert_prose(self, chunk: str, doc: _Doc) -> str:
        doc_path = doc.path
        chunk, saved = _protect_inline_code(chunk)
        if self.flavor == "obsidian":
            chunk = _OBSIDIAN_COMMENT_RE.sub("", chunk)
            chunk = _BLOCK_ID_RE.sub("", chunk)
            doc.tags += _INLINE_TAG_RE.findall(chunk)
        if self.flavor == "hackmd":
            chunk = _hackmd_embeds(chunk)
        if self.flavor == "wikijs":
            chunk = _WIKIJS_IMSIZE_RE.sub(r"\1\2)", chunk)
            chunk = _WIKIJS_ATTR_RE.sub("", chunk)
            chunk = re.sub(r"^[ \t]+$", "", chunk, flags=re.M)
        in_table = on_table_row(chunk)
        chunk = _WIKILINK_RE.sub(lambda m: self._wikilink(m, doc_path, in_table(m.start())), chunk)
        chunk = self._convert_html(chunk, doc_path)
        in_table = on_table_row(chunk)
        chunk = _MD_LINK_RE.sub(lambda m: self._md_link(m, doc_path, in_table(m.start())), chunk)
        chunk = _REF_DEF_RE.sub(lambda m: self._ref_def(m, doc_path), chunk)
        chunk = _restore_inline_code(chunk, saved)
        if self.soft_breaks and doc.breaks is not False:
            chunk = _soft_breaks_to_hard(chunk)
        # Blank-line runs carry no meaning in Markdown; removed
        # wrappers/comments leave them behind.
        return re.sub(r"\n{3,}", "\n\n", chunk)

    def _wikilink(self, m: re.Match, doc_path: str, in_table: bool) -> str:
        from_dir = posixpath.dirname(doc_path)
        embed = m.group(1) == "!"
        inner = m.group(2)
        # Inside tables the alias pipe is escaped as `\|` (Obsidian writes it
        # that way); the label added to a link without one needs it too, or
        # the table cell splits.
        sep = "\\|" if in_table or "\\|" in inner else "|"
        target, _, alias = inner.replace("\\|", "|").partition("|")
        target, _, sub = target.partition("#")
        target, alias, sub = target.strip(), alias.strip(), sub.strip()
        label = alias or (f"{target} > {sub.lstrip('^')}" if target and sub else target or sub.lstrip("^"))

        if not target:  # same-page heading link
            return label
        if _ext(target) not in ("",) + DOC_EXTS:
            asset = self.resolve_asset(target, from_dir)
            if asset:
                url = self.media_url(asset, doc_path)
                if url:
                    name = alias if alias and not alias.isdigit() and not re.fullmatch(r"\d+x\d+", alias) \
                        else posixpath.basename(asset)
                    if embed and _ext(asset) in IMAGE_EXTS:
                        return f"![{name}]({url})"
                    return f"[{name}]({url})"
                return posixpath.basename(target)
            # Fall through: a page title may legitimately contain a dot.
        doc = self.resolve_doc(target, from_dir)
        if doc is None:
            self.warn(doc_path, f"Unresolved link, kept as text: [[{inner}]]")
            return label
        page = self.pages[self.doc_page[doc]]
        return f"{m.group(1)}[[{page.slug}{sep}{_safe_label(page.title if embed else label)}]]"

    def _rewrite_target(self, raw_target: str, doc_path: str) -> tuple[str, str] | None:
        """Resolve a Markdown link target. Returns (kind, value) where kind is
        'page' (value=slug), 'media' (value=url) or 'broken'; None = leave."""
        t = raw_target[1:-1] if raw_target.startswith("<") and raw_target.endswith(">") else raw_target
        # `/api/media/…` and `/page/…` targets were produced by an earlier pass.
        if self.flavor == "notion" and (m := _NOTION_URL_RE.match(t)) and m.group(1) in self.notion_slugs:
            return "page", self.notion_slugs[m.group(1)]
        if not t or t.startswith(("/api/media/", "/page/")) or _EXTERNAL_RE.match(t):
            return None
        absolute = t.startswith("/")  # site-absolute: only Wiki.js links are resolvable
        if absolute and self.flavor != "wikijs":
            return None
        path = unquote(re.split(r"[#?]", t, maxsplit=1)[0])
        if not path:
            return None
        if self.flavor == "wikijs":
            return self._wikijs_target(path, doc_path, absolute)
        from_dir, ext = posixpath.dirname(doc_path), _ext(path)
        if ext in self.doc_exts or ext == "":
            doc = self.resolve_doc(path, from_dir)
            if doc:
                return "page", self._doc_slug(doc)
            if ext in self.doc_exts:
                return self._not_found(doc_path, path)
            folder = posixpath.normpath(posixpath.join(
                from_dir, unicodedata.normalize("NFC", path).strip("/"))).lower()
            if folder in self.folder_pages:
                return "page", self.pages[self.folder_pages[folder]].slug
        return self._asset_target(path, from_dir, doc_path, path)

    def _doc_slug(self, doc: str) -> str:
        return self.pages[self.doc_page[doc]].slug

    def _not_found(self, doc_path: str, path: str) -> tuple[str, str]:
        self.warn(doc_path, f"Link target not found in the import: {path}")
        return "broken", path

    def _asset_target(self, target: str, from_dir: str, doc_path: str, path: str) -> tuple[str, str]:
        asset = self.resolve_asset(target, from_dir)
        if not asset:
            return self._not_found(doc_path, path)
        url = self.media_url(asset, doc_path)
        return ("media", url) if url else ("broken", path)

    def _wikijs_page(self, path: str) -> str | None:
        """Exact Wiki.js page path (no extension) → slug of its page."""
        key = posixpath.normpath(unicodedata.normalize("NFC", path).strip("/") or "home").lower()
        if doc := self.doc_by_noext.get(key):
            return self._doc_slug(doc)
        folder = self.folder_pages.get(key)
        return self.pages[folder].slug if folder else None

    def _wikijs_target(self, path: str, doc_path: str, absolute: bool) -> tuple[str, str]:
        """Wiki.js link rules (rendering/html-core): any '.' makes it an asset
        link; relative page links are children of the current page (or of the
        root from `home`); a leading 2-letter segment may be a locale."""
        clean = path.strip().strip("/")
        if absolute and _WIKIJS_SYSTEM_LINK_RE.match(clean):
            self.warn(doc_path, f"Wiki.js system link has no equivalent: /{clean}")
            return "broken", path
        if "." in posixpath.basename(clean):
            return self._asset_target(clean, "" if absolute else posixpath.dirname(doc_path), doc_path, path)
        if absolute:
            first, _, rest = clean.partition("/")
            if _LOCALE_SEGMENT_RE.match(first):
                rest = rest or "home"
                # Non-default locales live under <locale>/; the default
                # locale's pages are at the root even when linked as /en/….
                candidates = [f"{first}/{rest}", rest, clean]
            else:
                candidates = [clean]
        else:
            page_path = self._noext(doc_path)
            base = posixpath.dirname(page_path) if posixpath.basename(page_path).lower() == "home" else page_path
            # Child of the current page, or root-relative ("absoluteLinks").
            candidates = [posixpath.join(base, clean), clean]
        slug = next(filter(None, map(self._wikijs_page, candidates)), None)
        return ("page", slug) if slug else self._not_found(doc_path, path)

    def _md_link(self, m: re.Match, doc_path: str, in_table: bool) -> str:
        bang, text, target, title = m.group(1), m.group(2), m.group(3), m.group(4) or ""
        # Process nested links/images in the label (e.g. a linked image).
        text = _MD_LINK_RE.sub(lambda mm: self._md_link(mm, doc_path, in_table), text)
        res = self._rewrite_target(target, doc_path)
        if res is None:
            return f"{bang}[{text}]({target}{title})"
        kind, value = res
        if kind == "page":
            label = text if text.strip() else self.title_by_slug[value]
            if bang or "](" in label:
                return f"[{label}](/page/{value})"
            # 表格裡 `|` 會分欄，別名前要寫成 `\|`
            sep = "\\|" if in_table else "|"
            return f"[[{value}{sep}{_safe_label(label)}]]"
        if kind == "media":
            return f"{bang}[{text}]({value}{title})"
        # broken: keep the visible text, drop the dead link
        return text or posixpath.basename(value)

    def _ref_def(self, m: re.Match, doc_path: str) -> str:
        res = self._rewrite_target(m.group(2), doc_path)
        if res is None or res[0] == "broken":
            return m.group(0)
        kind, value = res
        url = f"/page/{value}" if kind == "page" else value
        return f"{m.group(1)}{url}{m.group(3)}"

    def _convert_html(self, chunk: str, doc_path: str) -> str:
        if "<" not in chunk:
            return chunk
        # Lines of an HTML block keep their indentation once the tags are
        # gone, and 4+ spaces would turn them into a code block — so dedent
        # first. A block runs from a line starting with a tag to the next
        # blank line (CommonMark HTML block rule).
        lines = chunk.split("\n")
        in_block = False
        for i, line in enumerate(lines):
            if not line.strip():
                in_block = False
            elif _HTML_BLOCK_START_RE.match(line):
                in_block = True
            if in_block:
                lines[i] = line.strip()
        chunk = "\n".join(lines)

        chunk = _HTML_COMMENT_RE.sub("", chunk)
        chunk = _HTML_IMG_RE.sub(lambda m: self._html_img(m, doc_path), chunk)
        chunk = _HTML_A_RE.sub(self._html_a, chunk)
        for pattern, repl in _HTML_INLINE:
            chunk = pattern.sub(repl, chunk)
        chunk = _HTML_WRAPPER_RE.sub("", chunk)
        # A wrapper-only line leaves trailing spaces that would read as a
        # hard break on the previous line; normalise whitespace-only lines.
        chunk = re.sub(r"^[ \t]+$", "", chunk, flags=re.M)

        leftover = sorted({t.lower() for t in _HTML_TAG_RE.findall(chunk)} - {"br"})
        if leftover:
            self.warn(doc_path, "HTML shown as text (not supported by the viewer): "
                      + ", ".join(f"<{t}>" for t in leftover))
        return chunk

    @staticmethod
    def _html_a(m: re.Match) -> str:
        href = _html_attrs(m.group(1)).get("href")
        text = m.group(2).strip()
        if not href:
            return text
        # Emit a Markdown link; the Markdown link pass resolves relative targets.
        target = f"<{href}>" if re.search(r"[\s()]", href) else href
        return f"[{text}]({target})"

    def _html_img(self, m: re.Match, doc_path: str) -> str:
        attrs = _html_attrs(m.group(0))
        src = attrs.get("src")
        if not src:
            return ""
        alt = attrs.get("alt", "").replace("]", "")
        res = self._rewrite_target(src, doc_path)
        if res is None:
            return f"![{alt}]({src})"
        kind, value = res
        if kind == "media":
            return f"![{alt}]({value})"
        return alt or posixpath.basename(value)

    def _old_path(self, doc_path: str) -> str | None:
        """A Wiki.js page's URL is its file path without the extension."""
        url_path = self._noext(doc_path)
        old_path = normalize_old_path(url_path)
        if is_reserved(old_path):
            self.warn(doc_path, f"Old URL /{url_path} will not redirect: JustWiki uses that path")
            return None
        return old_path

    def run(self) -> ImportResult:
        for path in self.skipped_pages:
            self.warn(path, "Skipped: not a Markdown page (HTML pages are read in Wiki.js mode only;"
                            " AsciiDoc is not supported)")
        self.load_docs()
        if not self.docs:
            if self.too_large:
                # Everything was skipped for size: say so rather than claim
                # the upload had no Markdown at all.
                raise ImportFailed(
                    "Every Markdown file in the upload is larger than 10 MB, "
                    "the limit for a single page"
                )
            raise ImportFailed("No Markdown (.md) files found in the upload")
        self.plan_tree()
        self.folder_pages = {k[4:].lower(): k for k in self.pages if k.startswith("dir:")}
        if self.flavor == "notion":
            for key, page in self.pages.items():
                if m := _NOTION_ID_RE.search(self._noext(key[4:])):
                    self.notion_slugs[m.group(1)] = page.slug
        for doc_path, key in self.doc_page.items():
            page = self.pages[key]
            page.content_md = self.convert_doc(doc_path)
            page.tags = _norm_tags(self.docs[doc_path].tags)
            if self.flavor == "wikijs":
                page.old_path = self._old_path(doc_path)
        return ImportResult(flavor=self.flavor, pages=list(self.pages.values()), media=self.media_order,
                            warnings=self.warnings, warnings_truncated=self.warnings_truncated)


def convert(source: ImportSource, flavor: str = "auto", *,
            new_slug: Callable[[], str], max_asset_bytes: int) -> ImportResult:
    """Plan an import. ``flavor`` is one of FLAVORS or 'auto'."""
    if flavor == "auto":
        flavor = ("obsidian" if source.has_obsidian_dir
                  else "wikijs" if _looks_like_wikijs(source)
                  else "notion" if _looks_like_notion(source) else "markdown")
    if flavor not in FLAVORS:
        raise ImportFailed(f"Unknown source type: {flavor}")
    return _Converter(source, flavor, new_slug, max_asset_bytes).run()
