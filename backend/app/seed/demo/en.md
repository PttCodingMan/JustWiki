![JustWiki main UI: page tree on the left, page content in the middle, table of contents on the right](/api/media/hero-en.png)

## Why JustWiki

| Compared with | What JustWiki does differently |
|---------------|--------------------------------|
| Outline | No PostgreSQL, Redis or MinIO, and no 4 CPU / 8 GB machine |
| Wiki.js | No PostgreSQL: one container and about a sixth of the memory. Chinese and Japanese keywords inside unspaced sentences, and Korean words with particles attached, are found; Wiki.js v3's default search misses them |
| BookStack | Pages nest as deep as you like instead of stopping at Book → Chapter → Page |
| Notion, Obsidian | Self-hosted, your data stays on your machine, with full multi-user collaboration |

## What you get

- Lightweight self-hosting: one Docker container, and the data is one SQLite file plus a media folder
- CJK search: finds Chinese and Japanese keywords in unspaced sentences and Korean words with particles attached
- Page permissions: users and groups decide who can read and who can edit, and child pages follow their parent
- AI access: a built-in MCP server lets Claude Code or Cursor look things up and write pages with your permissions
- Import: Markdown folders, Obsidian, HackMD, Wiki.js and Notion move in with their hierarchy, links and images
- Git sync: push one branch of pages, or every public page, to a git repository on a schedule for read-only mirror sites

:::info
This site is read-only. To try editing, version history and comments, host your own copy; the setup steps are on [GitHub](https://github.com/PttCodingMan/JustWiki).
:::

For a feel of what a team wiki can read like, see [[index|Left for You to Read]]. To learn from the start, begin with [[quick-start|Quick Start]].

---
