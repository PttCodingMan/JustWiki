# Meet JustWiki

> Just write. Just wiki.

They said they'd be here at half past nine.

![21:34 written with a fingertip on a fogged window, a red traffic light outside](/api/media/fog-window.jpg){.wrap-right width=50% tilt=3}

Nine thirty-four. The window has fogged over. The red light at the crossing has sixteen seconds left.

With a fingertip, I write the time on the glass. Fifty seconds later, the fog takes it back.

Once, I had a notebook I loved. For three days after I bought it, I didn't write a word. I was afraid of ruining the first line.

Writing in it made me happy. It was the only time I could be honest with myself. Stroke by stroke, it was like talking to the self deep inside me.

Some of those words, I wanted a close friend to read, too.

Later, the notebook passed back and forth between us and became the place where we traded secrets. The last page is in their handwriting.

Then we grew up and went our separate ways. There was no notebook to trade secrets in anymore.

So JustWiki came to be. Editing that feels like writing in a notebook, permissions that are easy to set, and you host it yourself, so you never have to worry about a service suddenly shutting down. Even the simplest computer can run it.

![JustWiki main UI: page tree on the left, page content in the middle, table of contents on the right](/api/media/hero-en.png)

## Why JustWiki

| Compared with | What JustWiki does differently |
|---------------|--------------------------------|
| Outline | No PostgreSQL, Redis or MinIO, and no 4 CPU / 8 GB machine |
| Wiki.js | No PostgreSQL: one container and about a sixth of the memory. Chinese and Japanese keywords inside unspaced sentences, and Korean words with particles attached, are found; Wiki.js v3's default search misses them |
| BookStack | Pages nest up to 50 levels deep instead of stopping at Book → Chapter → Page |
| HackMD | Images live on your own server and don't break when the note they were uploaded to is deleted or made private |
| Obsidian | The same Markdown and two-way links, shared by the whole team, with read and write permissions on every page |
| Notion | Self-hosted, your data stays on your machine, and it's Markdown you can export any time |

## HackMD and Obsidian, point by point

HackMD is a common choice for shared notes, and Obsidian for personal notes. Here is how they differ from JustWiki:

| | JustWiki | HackMD | Obsidian |
|---|----------|--------|----------|
| Where your data lives | Your own server: one SQLite file plus a media folder | HackMD's cloud; self-hosting needs the Enterprise plan | A vault folder on each person's computer |
| Where images live | Your own server | HackMD's cloud (`hackmd.io/_uploads/…`) | Attachment files in the vault |
| Who can see an image | Anyone who can read a page that uses it | Whoever can read the note it was uploaded to; delete that note or make it private and the image breaks in every other note | Whoever has the vault; showing it to others takes Sync or Publish |
| Largest image | 20 MB by default, up to 100 MB if an admin raises it | 1 MB on Free, 20 MB on Prime | No limit on your device; in a shared Sync vault, 5 MB or 200 MB depending on the owner's plan |
| Editing at the same time | No live co-editing: when two people edit one page, whoever saves second sees the conflict | Live co-editing, with each other's cursors | No live co-editing; Sync merges both people's changes |
| Permissions | Read or write per page, for users or groups; subpages follow their parent | Each note sets who can read, edit and comment; custom roles need Enterprise | Everyone in a shared vault has the same rights |
| Structure | A page tree up to 50 levels deep, plus two-way links | Folders up to 5 levels, plus Book Mode | Folders plus two-way links |
| Version history | One version per save, kept without limit | The free plan keeps the last 10 versions | 1 month on Sync Standard, 12 months on Plus |
| Full-text search | Yes, including Chinese and Japanese words inside unspaced sentences | Prime and up | Yes, plain text matching on your device |
| Cost | Free and open source (MIT); you pay for the server | Free plan; Prime is $5 per user per month, billed yearly | The app is free; a team needs Sync for each person, from $4 a month billed yearly, and Publish costs extra |

HackMD and Obsidian plans and prices are as listed on their websites in December 2026.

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
