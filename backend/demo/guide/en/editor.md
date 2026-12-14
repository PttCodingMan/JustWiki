# The Editor

JustWiki's editor is Milkdown, a WYSIWYG editor: what you type is what readers see. Underneath, pages are still stored as plain Markdown, so non-engineers can write comfortably while engineers can process content with Git, scripts or the API — your data is never locked into a proprietary format.

## Slash commands

Type `/` in the editor to open the insert menu. Keep typing to filter, use ↑ ↓ to choose and Enter to insert. The filter matches descriptions and other names too, so `/grid` or `/表格` finds the table.

| Command | Inserts |
| ------- | ------- |
| `/h1` `/h2` `/h3` | Heading 1 / 2 / 3 |
| `/bullet` | Bulleted list |
| `/ordered` | Numbered list |
| `/quote` | Blockquote |
| `/code` | Code block |
| `/hr` | Horizontal rule |
| `/table` | Table (3 × 3; with the cursor in the table, a toolbar adds or removes rows and columns) |
| `/callout-info` | Info callout (`:::info`) |
| `/callout-warning` | Warning callout (`:::warning`) |
| `/callout-tip` | Tip callout (`:::tip`) |
| `/callout-danger` | Danger callout (`:::danger`) |
| `/callout-sticky` | Sticky note (`:::sticky`) |
| `/mermaid` | Mermaid diagram |
| `/mindmap` | Mindmap block |
| `/math` | KaTeX math block |
| `/media` | A file picked from the media library |

See [[rich-content|Rich Content]] for what each block looks like.

In the editor, a callout shows its label in place of the `:::type` and `:::` markers; moving the cursor onto a marker shows it as text again. Click the label to switch the callout to info, warning, tip or danger, or to remove the callout and keep its text. A code block shows its language in the corner: click it, type another language (the ones the page can highlight are suggested) and press Enter.

## Markdown

JustWiki supports GitHub Flavored Markdown (GFM). Markdown typed into the editor is converted as you go — start a line with `## ` and it becomes a heading.

| Syntax | Result |
|--------|--------|
| `**bold**` | **bold** |
| `*italic*` | *italic* |
| `~~strikethrough~~` | ~~strikethrough~~ |
| `` `inline code` `` | `inline code` |
| `[link text](https://example.com)` | [link text](https://example.com) |
| `![alt](image-url)` | an image |
| `[![alt](image-url)](link-url)` | an image that opens the link when clicked |

Lists and task lists:

```
- item
  - nested item
1. numbered item
- [x] done
- [ ] to do
```

- [x] done
- [ ] to do

Tables:

```
| Column A | Column B |
|----------|----------|
| data 1   | data 2   |
```

| Column A | Column B |
|----------|----------|
| data 1   | data 2   |

## Images and files

- **Paste or drop to upload** — press `Ctrl+V` after taking a screenshot, or drop an image file onto the editor; it is uploaded where it lands. While it uploads, a note in the text names the file and you can keep typing; if the upload fails, the note says why and stays until you close it
- **Media library** — use `/media` to reuse a file that's already uploaded
- **Size limit** — 20 MB per file by default; admins can change it in **Admin → Site Settings** (1–100 MB)

JustWiki tracks which pages use each media file, so admins can see which files are no longer used.

## Image layout

Click an image in the editor to open its toolbar:

- **Position**: in line with the text, left with the text wrapping on its right, centered, or right with the text wrapping on its left
- **Width**: 25%, 50%, 75% or 100% of the column, or the original size
- **Rotate** 90° clockwise, and **Tilt** it up to 45° either way, like a photo pinned to a board; **Straighten** sets the tilt back to zero

Escape closes the toolbar. The layout is saved in the Markdown as a suffix after the image, which you can also type yourself:

```
![The coffee machine](/api/media/coffee.jpg){.wrap-left width=40% tilt=-2}
```

| Item | Values |
|------|--------|
| `.wrap-left` / `.wrap-right` / `.center` | Position |
| `width=` | 10% to 100% |
| `rotate=` | 90, 180 or 270 |
| `tilt=` | −45 to 45 degrees |

When the image is a link, the suffix goes inside the link's square brackets:

```
[![The coffee machine](/api/media/coffee.jpg){.center width=50%}](https://example.com)
```

On a phone-width screen images always show full width and upright, so wrap and tilt only show on wider screens, and the toolbar says so.

## Draft autosave

About a second after you stop typing, your edits are saved as a draft. Drafts are kept on the server under your account: if you close the tab, the browser crashes or you move to another computer, the next time you edit that page you'll see "Unsaved draft found" with **Restore draft** and **Discard draft**.

The status above the editor tells you whether the draft is safe: "Draft saved" means it is on the server; "Draft not synced" means the connection failed. JustWiki keeps retrying, so keep the page open until it says saved.

:::warning
Only you can see your draft; until you click **Save**, everyone else sees the old version. If someone else edited the page after you left, the prompt shows which version the draft was based on, and saving will ask you to resolve the conflict (see [[collaboration|Collaboration]]). Drafts untouched for 30 days are deleted.
:::
