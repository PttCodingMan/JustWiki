---
name: justwiki
description: Read, search, create, edit, tag, move and delete pages in a JustWiki team wiki through its MCP server (/mcp), read, compare and revert version history, comment on pages, verify pages due for review, upload and read media, and check for orphan pages and broken links; falls back to its REST API for trash restores and large files. Use whenever a task involves looking something up in, or writing to, JustWiki.
---

# JustWiki

JustWiki is a team wiki of Markdown pages arranged in a tree. Its MCP server
(`<wiki>/mcp`, Streamable HTTP) covers page content, tags, the page tree,
deleting, version history, comments, periodic reviews, media and link checks.
Restoring from the trash and uploading files over 1 MB need the REST API,
which accepts the same API token.

## Setup

- Credentials: a personal API token `jwk_…`, created in the web UI under
  **Profile → API Tokens**. The MCP endpoint rejects session cookies/JWTs.
- Token scope: `read` tokens can only call the read tools (write tools return
  "This API token is read-only…", REST writes return 403). Writing needs a
  `write` token.
- Viewer accounts cannot create tokens at all, so they cannot use MCP.
- Every call runs as the token's owner, with that user's page permissions.
- A token can be limited to one page and its subpages (**Limited to** when
  it is created). It then edits only inside that subtree, can't create
  top-level pages or move pages out, and reads other pages as its owner can.

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

Use the URL exactly as `/mcp`; `/mcp/` answers with a redirect.

## Tools

| Tool | Use |
|---|---|
| `search_pages(query, limit=10)` | Full-text search over titles and content; returns `slug`, `title`, plain-text `snippet`, `path` (titles of the pages above it, outermost first), and `total` (all matches, not just the returned page) |
| `find_passages(question)` | The passages a question (1–500 characters) is about, each with `slug`, `title`, `headings`, `anchor` and `text`; empty when nothing matches |
| `read_page(slug, section?)` | Markdown content plus `version` (needed for edits), `tags`, `is_blog`, `published_at` and `created_at`. `section` is a heading's `anchor` and limits `content_md` to that heading, its text and its subheadings |
| `get_page_outline(slug)` | The page's headings in order, each with `level`, `heading`, `anchor` and `chars` (the length of that section), plus `version` |
| `list_child_pages(slug?)` | Direct children; no slug = top level |
| `get_backlinks(slug)` | Pages linking to or transcluding this page |
| `create_page(title, content_md?, parent_slug?, is_blog?, published_at?)` | New page; returns its `slug` and `version`. `is_blog` makes it a blog; `published_at` dates a post |
| `edit_page(slug, base_version, old_text, new_text)` | Replace one exact snippet; preferred for changes |
| `update_page(slug, base_version, title?, content_md?)` | Rename, or replace the whole content; never pass it a section |
| `list_tags()` | Every tag in use with its `page_count`; check it before tagging so you reuse an existing name |
| `set_page_tags(slug, tags)` | Replace all of the page's tags; `[]` removes them all. Returns the resulting tags |
| `move_page(slug, parent_slug, sort_order?)` | Move the page with its subpages under `parent_slug`; `null` = top level. `parent_slug` is required, so pass the current parent to only re-order |
| `delete_page(slug)` | Move the page and all its subpages to the trash; only its creator or an admin may delete it |
| `list_page_versions(slug, page=1, per_page=20)` | Earlier versions, newest first, plus `current_version` |
| `read_page_version(slug, version)` | Title and Markdown of one earlier version |
| `diff_page_versions(slug, from_version, to_version)` | Unified diff between two versions; either may be `current_version` |
| `revert_page(slug, version, base_version)` | Restore an earlier version as a new version; `base_version` is the current version |
| `find_orphan_pages(under?)` | Pages no readable page links to; a blog's posts don't count, because the blog lists them |
| `find_broken_links(under?)` | `[[slug]]`, `![[slug]]` and `/page/<slug>` links whose target is missing or trashed |
| `list_comments(slug, page=1, per_page=50)` | The page's comments, oldest first, with `parent_id`, `quote` and `resolved` |
| `add_comment(slug, content, parent_id?)` | Comment, or reply to a thread by its first comment's `id` |
| `resolve_comment(slug, comment_id, resolved=true)` | Resolve a thread, or reopen it with `resolved: false` |
| `list_due_reviews(mine=false)` | Pages whose periodic review is `overdue` or `due_soon`, most urgent first |
| `verify_page(slug)` | Confirm a page under review is still accurate; starts its next cycle |
| `set_blog(slug, is_blog)` | Make a page a blog (the pages below it without subpages become posts, listed newest first) or an ordinary page again; needs manage permission |
| `set_publish_date(slug, published_at)` | A post's publish date, ISO 8601, UTC unless it has an offset; `null` falls back to when the page was created |
| `list_page_aliases(slug)` | The page's other addresses, such as `/how-to-fold` |
| `add_page_alias(slug, path)` / `remove_page_alias(slug, path)` | Give a page another address that redirects to it, or take one away; paths are case-insensitive, belong to one page, and need manage permission |
| `upload_media(filename, content_base64)` | Store a file of up to 1 MB; returns `filename`, `url` and the `markdown` to embed it |
| `read_media(filename)` | Read a stored file: images as images, SVG/txt/md as text, PDF as an embedded file (up to 5 MB) |

## Finding pages

- To answer a question, call `find_passages` with the question as it was
  asked. It returns up to 8 passages, 3,000 characters in total by default, so
  you often don't need to read a page at all. To find a page by its name or by
  keywords, or to see every match, use `search_pages`.
- `find_passages` matches wording, not meaning. If it returns nothing or
  misses the point, ask again in the words the wiki would use, or try
  `search_pages`.
- For more context around a passage, call `read_page` with its `anchor` as
  `section`. A null `anchor` means the text comes before the page's first
  heading and has no section to read, so read the whole page.
- For a long page, call `get_page_outline` first, then `read_page` with the
  `section` you need. `chars` shows how much each one returns. Headings inside
  quotes and callouts are not listed; their text is in the section around them.
- Slugs are opaque, case-sensitive 8-character IDs (`aZ3kQ9xB`). A title is
  never accepted where a slug is expected, and a wrong-case slug is "not found".
  Get slugs from `search_pages`, `list_child_pages` or the `create_page` result.
- Titles are not unique, and the title the user says may differ slightly
  from the real one (e.g. "部署流程" vs "部署流程 v2"). When several results
  share a title, tell them apart by content or by `path`, or ask the user.
  Do not pick silently. `path` leaves out pages the token owner cannot read.
- Search handles CJK and is case-insensitive. Separate keywords with spaces:
  only pages containing every keyword are returned, so an extra keyword
  narrows the results, and 2-character CJK words count too
  (`部署 伺服器`). A keyword matches as one exact substring, so split a
  long phrase into short keywords yourself.
- When no page has every keyword, search falls back to loose matches: pages
  sharing any 3-character run of CJK text or any word of 3 or more characters
  with the query, or, if there are none, any 2-character CJK run or shorter
  term. The response does not say that this happened, so check that a hit is
  about your keywords; if none is, drop a keyword or try a synonym.
- Query syntax such as `-term`, `OR` or `*` has no special meaning; use plain
  words.
- Results are ordered by relevance (or by most recently updated, when every
  keyword is shorter than 3 characters or only the last fallback matched), not
  title-first; a page whose body mentions the title can outrank the page
  itself. Check `title` before using a hit.
- Search before creating, to avoid duplicating an existing page;
  `create_page` does not reject duplicate titles.

## Editing safely

1. `read_page` first and keep its `version`. Reading only the `section` you
   will change is enough for `edit_page`.
2. Prefer `edit_page` for any change smaller than a full rewrite:
   - `old_text` is matched byte-for-byte, including spaces and `\n`. Copy it
     from `content_md`, not from memory or a rendered view. The `text` of a
     passage from `find_passages` may be reflowed or cut, so read its section
     first.
   - It must occur exactly once. "appears N times" means you need to include
     more surrounding text; "was not found" means the text differs.
   - To insert, anchor on the neighbouring line and repeat it in `new_text`
     (`old_text: "2. 部署\n"` → `new_text: "2. 部署\n2.5 遷移\n"`).
   - To delete, pass `new_text: ""`.
3. Each successful write returns the new `version`; pass it as `base_version`
   to the next edit of the same page without re-reading.
4. On "This page was modified by someone else since your base_version. The
   current version is N", someone (often a human in the web UI) saved in
   between. `read_page` again, reapply your change on the new content, and
   retry. Never retry with just the new number on top of stale content.
5. `update_page` with `content_md` replaces the whole page; `content_md: ""`
   empties it. Use it only for intentional rewrites, built from content you
   just read. Never send it what `read_page` returned with `section` set: the
   rest of the page would be lost, and `base_version` does not catch that.
   Change a section with `edit_page`.
6. An edit that changes nothing does not create a new version.

Every write is versioned and notifies watchers, so mistakes are recoverable
(see History), but they are visible to the team.

## History

`list_page_versions` lists only earlier versions; the current one is what
`read_page` returns. Each entry is the page as it was before an edit
replaced it, so `replaced_by` / `replaced_at` name that edit, not the
version's author. `diff_page_versions` shows what changed between two
versions, including the current one. To restore one, call `revert_page` with
the current version as `base_version`; it restores title and content, and
the content it replaces stays in the history.

## Checking links

`find_orphan_pages` and `find_broken_links` take an optional `under` slug and
then cover only the pages below it, not that page itself; without it they
scan the whole wiki, so pass `under` on a large wiki. Both judge from the
token owner's view: a link from a page they cannot read does not count, and
a link to such a page is reported as broken. Links inside code spans and
fences are ignored. Fix a broken link by editing the source page; do not
create placeholder pages just to satisfy it.

## Comments and reviews

- Comments are for talking to people about a page; put facts in the page
  itself. A thread is its first comment plus the replies whose `parent_id`
  points to it; replies do not nest. `quote` is the page text an inline
  comment was made on. Resolve a thread once its point is handled in the page.
- `@username` in a comment notifies that user, as in the web UI.
- A page with periodic review falls due `interval_days` after its last
  verification. For each page from `list_due_reviews`, read it, fix what is
  out of date, then `verify_page`. Do not verify a page you did not check.

## Writing Markdown

- Link pages as `[[slug|display text]]`. A link by title (`[[部署流程]]`)
  does not resolve to a page and records no backlink. To link to a page that
  does not exist yet, create it first, then use its returned slug.
- `![[slug]]` transcludes (embeds) another page.
- Supported extras: GFM task lists `- [ ]`, tables, callouts
  `:::info|tip|warning|danger … :::`, math `$…$` / `$$…$$`, ```` ```mermaid ````
  fences, and ```` ```mindmap [lr|rl|both|tree|org|brace|timeline|fishbone|radial] ```` fences (headings or bullets
  drawn as a mindmap inside the article). Raw HTML is stripped when rendered.
- Media: `upload_media` takes the file's name and its bytes in base64; the
  extension (`.png`, `.jpg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.txt`, `.md`)
  sets the type and must match the content. Put the returned `markdown` in the
  page (`![name](/api/media/<filename>)` for images and SVG, a plain link
  otherwise). Until a page links to it, only you can see the file. SVG with
  scripts or event handlers is refused. A diagram is often better written as
  a `mermaid` or `mindmap` fence than uploaded as an image.

## Errors

| Message | Meaning |
|---|---|
| `Page not found` | Missing, trashed, **or** you lack read permission; indistinguishable by design |
| `You do not have write permission on this page` | Readable but ACL-restricted, or outside the token's page subtree |
| `You do not have permission to create pages under this parent` | Parent is read-only for you, or outside the token's page subtree |
| `This API token is limited to a page subtree…` | The token can't create top-level pages or move pages to the top level |
| `This API token is read-only…` | Need a `write`-scope token |
| `The page has no such section. Its sections are: …` | `section` is not one of the page's anchors; pick one from the list |
| `This page has no headings to read a section by…` | Call `read_page` without `section` |
| `Version not found` | No such earlier version; the current one is not in the list (only `diff_page_versions` accepts it) |
| `Only the page creator or an admin can delete this page` | `delete_page` on someone else's page; ask them or an admin |
| `This page has subpages you cannot delete` | A subpage was created by someone else or is not writable for you; nothing was deleted |
| `Comment content cannot be empty` | Blank `content` in `add_comment` |
| `Replies belong to a thread; use its first comment` | `parent_id` or `comment_id` is a reply; use the thread's first comment |
| `Comment not found…` | No such comment on this page |
| `Review is not enabled for this page` | `verify_page` on a page without periodic review; turning it on is done in the web UI |
| `Tag name required` | A blank tag in `set_page_tags`; nothing was changed |
| `Cannot set parent: would create a cycle…` | `move_page` target is the page itself or one of its subpages |
| `You do not have permission to move pages under this parent` | Target parent is read-only for you, or outside the token's page subtree |
| `Moving this page would change who can access it…` | The move crosses into different page permissions; needs manage permission |
| `Unsupported file type …` | `upload_media` filename extension is not one of the allowed ones |
| `File contents do not match declared type …` | The bytes are not what the extension says |
| `File too large for MCP…` | Over 1 MB; upload it through REST (below) or the web UI |
| `File not found` | `read_media`: no such file, **or** you cannot read any page that uses it |
| Pydantic `validation error` | Argument out of range (`limit` 1–50, `question` 1–500 characters, empty `title`, …) |

## Blogs

Below a page marked as a blog, every page without subpages is a post and
every page with subpages is a path that groups posts, like a category. The
blog and each path list the posts below them, newest first by
publish date, with an archive by year and tag and an Atom feed of the public
posts at `/api/pages/<blog slug>/feed.xml`. A post without `published_at`
is dated by when it was created, so set the date when the page is a copy of
something older. Adding a subpage to a post turns the post into a path.

To move an existing blog (Hexo, Hugo, Jekyll, Astro and the like) into
JustWiki, follow [migrate-blog.md](migrate-blog.md).

## Beyond MCP: REST with the same token

MCP has no tool for restoring a page from the trash, and `upload_media`
takes files of up to 1 MB. Do not fake a restore with content edits (e.g.
recreating a deleted page by hand); use the REST API with the same token, or
tell the user it has to be done in the UI.

```bash
AUTH=(-H "Authorization: Bearer $JW_TOKEN")   # JW_URL=https://wiki.example.com

# Restore a deleted page with its subpages from the trash
curl -sS "${AUTH[@]}" -X POST "$JW_URL/api/trash/$SLUG/restore"

# Media upload of a larger file (site limit, 20 MB by default; same types as upload_media)
curl -sS "${AUTH[@]}" -X POST "$JW_URL/api/media/upload" -F "file=@diagram.png"
```

Note that REST `GET /api/pages/{slug}` counts as a page view; MCP
`read_page` does not. Prefer MCP for reading.
