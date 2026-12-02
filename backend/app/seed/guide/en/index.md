# JustWiki Guide

![JustWiki](/api/media/logo.png)

JustWiki is a **lightweight, self-hosted** wiki for teams. All of its data is *one SQLite file* plus a media folder, so a 1 vCPU / 512 MB machine or a Raspberry Pi runs it comfortably.

Deployment checklist: ~~PostgreSQL~~ ~~Redis~~ ~~MinIO~~. One Docker container is enough.

This page uses every kind of formatting JustWiki supports, once each, and every section links to a page that covers it in detail. To see this page's Markdown, open **⋯ More actions** and choose **Copy Markdown**.

## Why JustWiki

| Compared with | What JustWiki does differently |
|---------------|--------------------------------|
| Outline | No PostgreSQL, Redis or MinIO, and no 4 CPU / 8 GB machine |
| Wiki.js | No PostgreSQL: one container and about a sixth of the memory. Chinese and Japanese keywords inside unspaced sentences, and Korean words with particles attached, are found; Wiki.js v3's default search misses them |
| BookStack | Pages nest as deep as you like instead of stopping at Book → Chapter → Page |
| Notion, Obsidian | Self-hosted, your data stays on your machine, with full multi-user collaboration |

## Text, lists and quotes

Type `/` in the editor to insert headings, lists, tables and diagrams. What you see while typing is the final layout, and underneath it is still plain Markdown.

Your first page takes three steps:

1. Press `Ctrl+N` for a new page, optionally from a template such as Meeting Notes or ADR
2. Type, or press `/` for the insert menu
3. Press **Save**, and the page appears in the page tree on the left

A pre-launch checklist:

- [x] Replace `SECRET_KEY` and the admin password
- [x] Put an HTTPS reverse proxy in front
- [ ] Add the public URL to `ALLOWED_ORIGINS`

> Docs get read when they live in the wiki, link to each other and show up in search.

Formatting and the rest of the editor: [[editor|The Editor]]

## Links and embeds

Two square brackets link to another page, like [[quick-start|Quick Start]]; the page you link to lists you under "Linked from" at its bottom. Ordinary URLs work too, such as [JustWiki on GitHub](https://github.com/PttCodingMan/JustWiki).

Put an exclamation mark before a link to embed the whole page. The table below is embedded from [[shortcuts|Keyboard Shortcuts]] and changes when that page does:

![[shortcuts|Keyboard Shortcuts]]

Links, backlinks and @mentions: [[links|Links & Embeds]]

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

## Code

Add a language name after the three backticks for syntax highlighting:

```bash
docker run -d --name justwiki -p 3000:8000 -v ./data:/app/data \
  -e SECRET_KEY="<random string>" -e ADMIN_PASS="<strong password>" \
  ghcr.io/pttcodingman/justwiki:latest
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

Callouts, code, math, Mermaid and Draw.io: [[rich-content|Rich Content]]; diagram types and layouts: [[mermaid|Mermaid Diagrams]]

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

## Timelines

Change the layout name and the same kind of outline becomes a timeline:

```mindmap timeline
# Your first week
## Day 1: Deploy
### docker compose up -d
## Day 2: Move in
### Import Obsidian and HackMD notes
## Day 3: Accounts
### Sign in with Google
### Set up group permissions
## Day 4: Organize
### Build the page tree and templates
## Day 5: Connect AI
### Let Claude read and write the wiki over MCP
```

## Fishbones

Sort out the causes of a problem:

```mindmap fishbone
# Can't find that page
## Title
### Too vague
### Only an acronym
## Structure
### In the wrong branch
### Nothing links to it
## Access
### No read permission
## Freshness
### Long out of date
```

## Org charts

The page tree nests as deep as you like. A common layout is broad areas at the top with topics underneath:

```mindmap org
# Team wiki
## Product
### Specs
### Decision records
## Engineering
### Architecture
### Runbooks
## Operations
### Support FAQ
```

All nine layouts and the full syntax: [[mindmap|Mindmaps]]; the page tree, tags and templates: [[organize|Organizing Pages]]

## Where to next

**Getting started**

- [[install|Installation]]: Docker Compose, docker run, upgrades and backups

**Writing**

- [[quick-start|Quick Start]]: your first page, the UI, shortcuts
- [[editor|The Editor]]: WYSIWYG, slash commands, images, drafts
- [[rich-content|Rich Content]]: callouts, Mermaid, KaTeX, Draw.io, code
- [[mermaid|Mermaid Diagrams]]: flowcharts, sequence, class, ER, Gantt and more, plus layouts
- [[mindmap|Mindmaps]]: mindmaps, org charts, timelines, fishbones and more
- [[links|Links & Embeds]]: wikilinks, backlinks, embeds, @mentions

**Organizing & browsing**

- [[organize|Organizing Pages]]: hierarchy, tags, templates, the trash
- [[browse|Search & Browse]]: full-text search, graph view, bookmarks, themes and languages

**Teams**

- [[collaboration|Collaboration]]: comments, watching, version history, periodic review
- [[permissions|Permissions & Accounts]]: roles, page permissions, groups, SSO, API tokens

**AI**

- [[mcp|AI Tools (MCP)]]: let Claude Code and other AI tools search, read and edit the wiki

**Operations**

- [[admin|Admin Guide]]: site settings, users, backups, import and export
- [[migrate|Moving from Other Tools]]: bring content in from Notion, Wiki.js, Obsidian and more, with Wiki.js's old URLs redirected
- [[developer|Developer Guide]]: tech stack, local development, API

:::tip
This guide is a set of ordinary JustWiki pages, so edit it as you like. When you no longer need it, delete this page and the whole guide moves to the trash with it.
:::
