# AI Tools (MCP)

JustWiki serves an [MCP](https://modelcontextprotocol.io/) server (Streamable HTTP) at `/mcp`. Once connected, AI tools such as Claude Code or Cursor can search and read the wiki, and create and edit pages: "look up our deploy process", "turn today's meeting notes into a page".

## 1. Create an API token

Create a personal token under **Profile → API Tokens**; how tokens work is in "API tokens" in the [[developer|Developer Guide]]. For an AI tool:

- A **Read only** token lets it search and read; **Read & write** also lets it create and edit pages. When it only needs to look things up, read-only is enough
- **Limited to** keeps it inside one page and its subpages, so an agent can't edit the rest of the wiki
- Viewer accounts can't create tokens, so they can't use MCP

## 2. Connect your AI tool

With Claude Code:

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

Replace the URL with your wiki's address and keep the path exactly `/mcp`, with no trailing slash. `claude mcp list` shows whether it connected.

For other clients, set the MCP server URL to `https://wiki.example.com/mcp` and add the same `Authorization` header. Only clients that can send a custom header are supported for now; OAuth sign-in is not.

## 3. Install the JustWiki skill (Claude Code)

The repository ships an agent skill that teaches Claude Code how to use the wiki well: linking pages by slug, reading the version before an edit and re-reading on a conflict, and switching to the REST API for what MCP can't do (restoring from the trash, files over 1 MB).

Install it for all your projects:

```bash
mkdir -p ~/.claude/skills/justwiki
curl -fsSL https://raw.githubusercontent.com/PttCodingMan/JustWiki/main/skills/justwiki/SKILL.md \
  -o ~/.claude/skills/justwiki/SKILL.md
```

To use it in one project only, put it in that project's `.claude/skills/justwiki/` instead. Start a new Claude Code session and run `/skills`; `justwiki` should be listed. Run the same command again to update it.

For the REST fallbacks, give Claude your wiki's address and token as environment variables before starting Claude Code:

```bash
export JW_URL="https://wiki.example.com"
export JW_TOKEN="jwk_xxxxxxxx"
```

## Tools

| Tool | What it does |
|------|--------------|
| `search_pages` | Full-text search; returns pages with a matching snippet and the titles of the pages above them |
| `find_passages` | The passages a question is about, with their page and headings |
| `read_page` | A page's Markdown content, version number and tags; `section` limits it to one heading and everything under it |
| `get_page_outline` | A page's headings and how long each section is |
| `list_child_pages` | A page's children; without a slug, the top-level pages |
| `get_backlinks` | Pages that link to a page |
| `find_orphan_pages` | Pages no other page links to; `under` limits it to one page's subpages |
| `find_broken_links` | Links to pages that don't exist or are in the trash; `under` limits it to one page's subpages |
| `list_page_versions` | A page's earlier versions |
| `read_page_version` | The title and content of one earlier version |
| `diff_page_versions` | What changed between two versions, the current one included |
| `list_tags` | Every tag in use and how many pages carry it |
| `list_comments` | A page's comments and replies, with whether each thread is resolved |
| `list_due_reviews` | Pages whose periodic review is overdue or due soon |
| `read_media` | Read a media file: images as images, SVG and text as text, PDFs as a file |
| `create_page` | Create a page, optionally under a parent |
| `update_page` | Replace a page's title or its whole content |
| `edit_page` | Replace one unique piece of text in a page |
| `set_page_tags` | Replace a page's tags with a new set |
| `move_page` | Move a page and its subpages under another parent, or to the top level |
| `revert_page` | Restore an earlier version, saved as a new version |
| `delete_page` | Move a page and its subpages to the trash; only its creator or an admin can |
| `add_comment` | Comment on a page, or reply to a thread |
| `resolve_comment` | Resolve a comment thread, or reopen it |
| `verify_page` | Mark a page under periodic review as checked |
| `upload_media` | Upload an image, PDF or text file of up to 1 MB and get the Markdown to embed it |

The last eleven need a read & write token.

## Permissions and versions

- Tools run as the token's owner and only see pages that user can read. A page with [[permissions|page permissions]] that doesn't list you doesn't show up in any tool, and `find_orphan_pages` and `find_broken_links` only judge by the pages you can see.
- `update_page` and `edit_page` take the `base_version` that was read, and are rejected if someone changed the page since. The AI then has to read the page again and redo its change, so it never overwrites someone else's edit.
- A page read with `section` is only part of it, while `update_page` replaces the whole page. The AI should change a section with `edit_page`, which leaves the rest of the page alone.
- Every change is kept in the page history and notifies watchers as usual, so an AI edit can be reverted like any other. To go back to an earlier version itself, the AI uses `revert_page`, which works like the revert button in the history; `diff_page_versions` shows what changed between versions.
- `delete_page` moves a page and its subpages to the trash, like the delete button: only the page's creator or an admin can do it, and the pages can be restored from the trash in the web UI.
- A file uploaded with `upload_media` is visible only to the uploader until a page links to it; after that, everyone who can read that page can see it, as with files uploaded in the editor.
- Reading a page through MCP does not count as a view.

## A separate account for the AI

When the AI has its own account, page history and recent changes show which edits it made, and deactivating that account also cuts off its tokens.

1. Under Users in the [[admin|Admin Guide]], add an editor account such as `ai-bot`. Its display name can say it is an AI.
2. Sign in as that account, create an API token with **Limited to** set to the top page of the tree the AI looks after, and give the token to the AI tool.

The token can then edit only that tree. It can't create top-level pages or move pages out of the tree, and it reads the rest of the wiki the way the account can. If the tree has [[permissions|page permissions]], give the account write access there, directly or through a group. A limited token never has admin rights, even when its account is an admin.

## Letting an AI keep a knowledge base (LLM Wiki)

In the LLM Wiki pattern an AI keeps a wiki up to date: it updates the relevant pages when it reads new material, answers questions from the wiki, and checks the links now and then. In JustWiki you can set it up like this:

- **Layout**: one top-level page as the entry point and index. Under it go Sources (raw material, added but never edited), the topic pages the AI writes, and a Log page noting what each pass changed.
- **Adding material**: save the original with `create_page` under Sources, find the related topic pages with `search_pages` and `read_page`, update them with `edit_page`, then add a line to the Log.
- **Answering questions**: find the relevant passages with `find_passages`, and more pages with `search_pages` and `get_backlinks`; save answers worth keeping as new pages.
- **Checking**: run `find_orphan_pages` and `find_broken_links` with `under` set to the entry page's slug and add the missing links; regroup with `set_page_tags` and `move_page`.

Put these rules in the AI's instruction file (such as a project's `CLAUDE.md` or `AGENTS.md`) so it keeps the same structure every time.

## What MCP can't do

Restoring pages from the trash has no MCP tool, and `upload_media` takes files of up to 1 MB. Do them in the web UI, or through the REST API with the same token (see the [[developer|Developer Guide]]); the skill above tells Claude how.
