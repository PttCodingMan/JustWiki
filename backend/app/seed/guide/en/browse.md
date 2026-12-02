# Search & Browse

## Full-text search

Press `Ctrl+K` (`⌘K` on macOS) or click the search icon. Results appear as you type; press Enter for the full results page, where you can also filter by tag.

- Searches titles and body text, showing the matching passage with your keywords highlighted
- Several keywords separated by spaces list only the pages containing all of them; if no page has every keyword, pages with any of them are listed instead
- Powered by SQLite FTS5 with native Chinese, Japanese and Korean support — no word segmentation needed
- Only returns pages you're allowed to read

:::tip
Try it: search for "backup" or "ACL".
:::

## Graph View

**Graph View** in the sidebar draws every page as a node and every wikilink as an edge, so you can spot the hubs and the orphans.

- Parent → child pages are solid lines; wikilinks are dashed arrows
- Drag to move around, scroll to zoom
- Click a node to see its link count and jump to the page

## Recent Changes

**Recent Changes** in the sidebar is a timeline of the whole wiki: who created, updated, deleted or verified which page, plus totals for pages, users and the most-viewed pages.

## Bookmarks

Click the bookmark icon on any page and it appears under **Bookmarks** in the sidebar — handy for pages you open every day. Bookmarks are personal.

## Thanks

When a page helps you, click **Thank (author name)** at the end of it and the author gets a notification. Changed your mind? Click **Withdraw**. Thanks are private to the author: other readers see no count or names, while the author sees who thanked them in the same spot on their own page.

## Themes and fonts

The theme menu (top right) has 4 themes: **Journal** and **Lamplight**, a light and a dark notebook look, and **Plain** and **Plain dark**, the same colors without the handwritten headings and dot grid. You can also switch the body font to monospace. Your choice is remembered in the browser.

## Interface language

The language menu (top right) switches between **English, 繁體中文, 日本語 and 한국어**. It changes the interface only; page content isn't translated.

## Exporting a page

Under a page's **⋯ More actions**:

- **Copy Markdown / Download .md** — the raw Markdown
- **Export HTML** — a single HTML file for sending or archiving
- **Print / Save as PDF** — opens the browser's print dialog; choose "Save as PDF"

To export the entire wiki, see the [[admin|Admin Guide]].
