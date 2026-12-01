# AI Tools (MCP)

JustWiki serves an [MCP](https://modelcontextprotocol.io/) server (Streamable HTTP) at `/mcp`. Once connected, AI tools such as Claude Code or Cursor can search and read the wiki, and create and edit pages: "look up our deploy process", "turn today's meeting notes into a page".

## 1. Create an API token

Create a personal token (starting with `jwk_`) under **Profile → API Tokens**. It is shown in full only once, so copy it right away.

| Scope | The AI tool can |
|-------|-----------------|
| **Read only** | Search and read pages |
| **Read & write** | Also create and edit pages |

When the AI only needs to look things up, use a read-only token. You can set an expiry in days; revoke the token when you no longer need it. Viewer accounts can't create tokens, so they can't use MCP.

## 2. Connect your AI tool

With Claude Code:

```bash
claude mcp add --transport http justwiki https://wiki.example.com/mcp \
  --header "Authorization: Bearer jwk_xxxxxxxx"
```

Replace the URL with your wiki's address and keep the path exactly `/mcp`, with no trailing slash. `claude mcp list` shows whether it connected.

For other clients, set the MCP server URL to `https://wiki.example.com/mcp` and add the same `Authorization` header. Only clients that can send a custom header are supported for now; OAuth sign-in is not.

## 3. Install the JustWiki skill (Claude Code)

The repository ships an agent skill that teaches Claude Code how to use the wiki well: linking pages by slug, reading the version before an edit and re-reading on a conflict, and switching to the REST API for what MCP can't do (tags, delete, move, history, media).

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
| `search_pages` | Full-text search; returns pages with a matching snippet |
| `read_page` | A page's Markdown content and version number |
| `list_child_pages` | A page's children; without a slug, the top-level pages |
| `get_backlinks` | Pages that link to a page |
| `create_page` | Create a page, optionally under a parent |
| `update_page` | Replace a page's title or its whole content |
| `edit_page` | Replace one unique piece of text in a page |

The last three need a read & write token.

## Permissions and versions

- Tools run as the token's owner and only see pages that user can read. A page with [[permissions|page permissions]] that doesn't list you doesn't show up in any tool.
- `update_page` and `edit_page` take the `base_version` that was read, and are rejected if someone changed the page since. The AI then has to read the page again and redo its change, so it never overwrites someone else's edit.
- Every change is kept in the page history and notifies watchers as usual, so an AI edit can be reverted like any other.
- Reading a page through MCP does not count as a view.

## What MCP can't do

Tags, deleting, moving, version history and revert, and media uploads have no MCP tools. Do them in the web UI, or through the REST API with the same token (see the [[developer|Developer Guide]]); the skill above tells Claude how.
