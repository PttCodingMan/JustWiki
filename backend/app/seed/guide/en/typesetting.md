# Typesetting & Sidenotes

The Journal and Lamplight themes treat a page like a dot-grid notebook: headings are written with a fountain pen, quotations look copied out by hand, and notes go in the margin the way an editor marks up a manuscript in red ink. This page is its own specimen. Everything on it is rendered live.

## Body text

Body text keeps the system's sans-serif: PingFang on a Mac, Microsoft JhengHei on Windows. Between Chinese, Japanese or Korean text and English words or numbers like 2026, the browser adds about a quarter of a character's space, so you don't type spaces yourself[^autospace]. Adjacent punctuation is compressed, so marks like 「『quotes』」 or （brackets） don't each take a full character cell. Full stops and commas never start a line, and an opening bracket is never left alone at the end of one.

Paragraphs are justified, at about 36 characters a line, close to the measure of a pocket paperback. *Emphasis* in Chinese and Japanese is written upright in the handwritten face instead of being slanted artificially; English *emphasis* keeps a true italic. **Bold** works as usual.

[^autospace]: The spacing and punctuation compression need a browser that supports the CSS properties `text-autospace` and `text-spacing-trim`. Older browsers show the page normally, without the extra spacing.

## Sidenotes

Put `[^name]` after a word, then write `[^name]: text` anywhere on the page, and you have a footnote. On a wide screen the note is written in the margin beside the text[^margin]; on a phone, in print, or in the Plain themes, all notes are collected at the end of the page.

```markdown
The main point goes in the text, the aside goes in a note[^1].

[^1]: Like this. Readers can decide whether to read it.
```

The name only matches a mark to its note; notes are numbered in the order they appear. A note can use **bold**, links and `code`. If it needs a list or a code block, it stays at the end of the page instead of going into the margin[^editor].

[^margin]: A sidenote sits on the same line as its mark in the text. When two notes are too close together, the later one moves down.

[^editor]: The editor shows the same numbers. Select a mark to see the name you gave it. When you save, it is still ordinary Markdown footnote syntax.

## Quotations

When you quote someone, the text switches to the handwritten face, as if copied into a notebook by hand:

> Documentation isn't written for yourself today.  
> It's written for the person six months from now who has forgotten everything.

## Code

Code keeps its monospaced font. On a wide screen, a code block that doesn't fit the text column extends into the margin, so longer code doesn't need to scroll sideways. Tables, images and diagrams much wider than the text extend into the margin too.

Write a language name after the opening backticks, such as `python`, and the code gets syntax highlighting and a language label in its top-left corner. The label stays faint so it doesn't get in the way of reading, and becomes clear, together with the copy button, when you hover over the block.

```python
import sqlite3

def open_wiki(path: str) -> sqlite3.Connection:
    db = sqlite3.connect(path)
    # In WAL mode readers don't block writers, so a small team can edit at once
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("CREATE INDEX IF NOT EXISTS idx_pages_parent ON pages(parent_id)")
    return db
```

## Tables

Tables have only three rules, at the top, under the header and at the bottom, and are printed straight onto the paper like a table in a book[^table].

| Element | Typeface | Size | Line height |
|---|---|--:|--:|
| Page title | LXGW WenKai | 52 px | 1.04 |
| Body text | System sans-serif | 17 px | 1.85 |
| Quotation | LXGW WenKai | 18 px | 1.85 |
| Sidenote | LXGW WenKai | 13 px | 1.65 |
| Code | JetBrains Mono | 14 px | 1.7 |

[^table]: Numbers in tables use tabular figures, so they line up and are easier to compare.

## Lists

- Body text: sans-serif, justified
- Quotations and sidenotes: the handwritten face
- Note marks and the sidenote rule: vermilion seal ink
  - Hover over a mark in the text and its sidenote darkens

For a page without the handwritten face and margin notes, choose a Plain theme from the theme menu at the top right.
