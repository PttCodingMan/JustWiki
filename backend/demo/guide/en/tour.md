# JustWiki Guide

> Just write. Just wiki.

It's raining outside. The glass has fogged over, and the red light at the crossing has blurred into a smear of glow.

![21:34 written with a fingertip on a fogged window, a red traffic light outside](/api/media/fog-window.jpg){.wrap-right width=50% tilt=3}

I write on the glass with a fingertip. Before long the fog creeps back and eats the words, stroke by stroke.

It reminds me of a notebook I used to keep. I wrote down whatever came to mind, put a sticky note beside the lines I liked, and carefully pasted in the photos I couldn't bear to forget, with a little caption written on the sly. Words written there never disappeared.

Later there was more to write. I began to hope someone would read it, and that someone would sit beside me and write too.

I tried so many tools. They were all impressive, but when I opened them the words just floated, glowing, on the screen, like words written in fog: you can see them, but you can't keep them.

I want words to have weight when they land.

So JustWiki came to be: a wiki you can host yourself, for you and the people you write with. Open it and you find a sheet of dot-grid paper. What you write is exactly what others read, and it never changes.

It doesn't ask for much. One SQLite file, one media folder, 512 MB of memory. A Raspberry Pi can be its home, too.

The light turns green.

![JustWiki main UI: page tree on the left, page content in the middle, table of contents on the right](/api/media/hero-en.png)

## Why JustWiki

| Compared with | What JustWiki does differently |
|---------------|--------------------------------|
| Outline | No PostgreSQL, Redis or MinIO, and no 4 CPU / 8 GB machine |
| Wiki.js | No PostgreSQL: one container and about a sixth of the memory. Chinese and Japanese keywords inside unspaced sentences, and Korean words with particles attached, are found; Wiki.js v3's default search misses them |
| BookStack | Pages nest up to 50 levels deep instead of stopping at Book → Chapter → Page |
| Notion, Obsidian | Self-hosted, your data stays on your machine, with full multi-user collaboration |

## What you get

- Lightweight self-hosting: one Docker container, and the data is one SQLite file plus a media folder
- CJK search: finds Chinese and Japanese keywords in unspaced sentences and Korean words with particles attached
- Page permissions: users and groups decide who can read and who can edit, and child pages follow their parent
- AI access: a built-in MCP server lets Claude Code or Cursor look things up and write pages with your permissions
- Import: Markdown folders, Obsidian, HackMD, Wiki.js and Notion move in with their hierarchy, links and images
- Git sync: push one branch of pages, or every public page, to a git repository on a schedule for read-only mirror sites

:::info
This site is read-only. To try editing, version history and comments, host your own copy; [[install|Installation]] has the steps. This documentation follows the latest release, and the [CHANGELOG](https://github.com/PttCodingMan/JustWiki/blob/main/CHANGELOG.md) lists what changed in each one.
:::

To learn from the start, begin with [[quick-start|Quick Start]].

---

This page shows the formatting and features you'll use most, and every section links to a page that covers it in detail, including the formatting this page leaves out. To see this page's Markdown, open **⋯ More actions** and choose **Copy Markdown**.

## Text, lists and quotes

Type `/` in the editor to insert headings, lists, tables and diagrams. What you see while typing is the final layout, and underneath it is still plain Markdown.

Your first page takes three steps:

1. Press `Ctrl+N` for a new page, optionally from a template such as 會議記錄 (meeting notes) or ADR
2. Type, or press `/` for the insert menu
3. Press **Save**, and the page appears in the page tree on the left

A checklist to run before you save:

- [x] The title says what the page is about
- [x] It links to related pages
- [ ] It has tags, so people can find it later

Strike through information that changed, so readers can see it did: the weekly meeting moved from ~~Wednesday~~ Thursday at 2 pm.

> Docs get read when they live in the wiki, link to each other and show up in search.

Formatting and the rest of the editor: [[editor|The Editor]]

## Links and embeds

Two square brackets link to another page, like [[quick-start|Quick Start]]; the page you link to lists you under "Linked from" at its bottom. Ordinary URLs work too, such as [JustWiki on GitHub](https://github.com/PttCodingMan/JustWiki).

Put an exclamation mark before a link to embed the whole page. The table below is embedded from [[shortcuts|Keyboard Shortcuts]] and changes when that page does:

![[shortcuts|Keyboard Shortcuts]]

Links, backlinks and @mentions: [[links|Links & Embeds]]

## Version history

Every save keeps a version. Click **History** on a page to see who changed each version, tick two versions to compare them, or restore an old one. Restoring saves the current content as a new version first, so you can undo a restore too.

When two people edit the same page at once, whoever saves second sees a conflict notice with the differences, so neither edit silently overwrites the other.

Version history, comments and watching pages: [[collaboration|Collaboration]]

## Page permissions

A page with no permissions set is visible to everyone signed in, and every editor can change it. To keep a branch to certain people or groups, open **⋯ More actions** on its top page and choose **Manage permissions**; the pages under it follow the same rules. People who aren't on the list won't find those pages in search or see them in the page tree.

Roles, groups and sign-in options: [[permissions|Permissions & Accounts]]

## Let AI read and write the wiki

JustWiki has a built-in MCP server. Create a token under **Profile → API Tokens**, connect it to an AI tool such as Claude Code or Cursor, and you can ask it to "look up how we deploy" or "turn today's meeting notes into a page". The AI can never reach pages you can't, and a read-only token is enough if it only needs to look things up.

Setup steps and the available tools: [[mcp|AI Tools (MCP)]]

## Callouts

:::info
Everything is Markdown, and you can export it as Markdown, HTML or PDF whenever you like.
:::

:::tip
Links point at a page's short code, so renaming or moving a page never breaks them.
:::

:::warning
Only you can see your draft. Until you save, everyone else still sees the old version.
:::

:::danger
Purging cannot be undone. Deleted pages go to the trash first, so you can clear them out once you are sure.
:::

:::sticky
First time here?  
Read this page first,  
take the rest slowly :)
:::

To leave the reader a line beside a paragraph, stick on a note. It sits at a slight angle next to the text, like a reminder someone jotted down.

## Code

Add a language name after the three backticks for syntax highlighting. Runbooks are full of snippets like this:

```bash
# Remove build scratch files older than 30 days
find /var/tmp/build -type f -mtime +30 -delete
```

## Math

The reading time at the top of a page is estimated like this, where $w$ is the number of English words and $c$ the number of CJK characters. The result is in minutes, never less than one.

$$
t = \max\left(1,\ \operatorname{round}\left(\frac{w}{230} + \frac{c}{450}\right)\right)
$$

## Diagrams

What happens when you save a page:

```mermaid
graph LR
    A[Save the page] --> B[Add a version to its history]
    A --> C[Update the search index]
    A --> D[Parse the page's links]
    D --> E[Backlinks and graph view]
    A --> F[Notify watchers]
```

Callouts, sticky notes, code, math and Mermaid: [[rich-content|Rich Content]]; diagram types and layouts: [[mermaid|Mermaid Diagrams]]

## Mindmaps

Write a Markdown outline in a `mindmap` block and it is drawn as a mindmap:

```mindmap both
# A good doc
## Clear
### One topic per page
### Titles that say the point
## Connected
### Link to related pages
### Embed shared sections
## Findable
### Add tags
### Put it in the right branch
## Current
### Schedule a periodic review
### Trash it when it goes stale
```

Change the layout name and the same outline becomes a timeline, a fishbone or an org chart, nine layouts in all: [[mindmap|Mindmaps]]

For the page tree, tags and templates, see [[organize|Organizing Pages]].
