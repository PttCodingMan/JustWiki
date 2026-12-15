# jw workspace format

`jw` (the command-line client in `cli/`) keeps JustWiki pages as Markdown files in a folder, called a workspace. This document describes format 2 of that folder. The server does not read it: `jw` converts between these files and the REST API.

## Layout

```
.jw/state.json    the base of the last sync; commit it with the pages
<slug>.md         one file per page, all in the top folder
img/diagram.png   anything else you keep next to the pages, such as images to upload
```

A file is named after its page's slug, so renaming or moving a page never renames its file. Any other `.md` file in the top folder is a new page that `jw push` will create.

## Page files

```
---
title: "Admin guide"
parent: Xy12AbCd
order: 3
public: false
published: 2024-03-01 09:00:00
tags: ["howto", "admin"]
---

The page's Markdown, byte for byte.
```

The file starts with a front matter block between two `---` lines, then one blank line, then the page's `content_md` exactly as the server stores it. `jw` writes LF line endings and reads CRLF as LF.

| Key | Value | Pushed |
|-----|-------|--------|
| `title` | A JSON string. Hand-written files may use bare text: `title: My page` | yes |
| `parent` | Slug of the parent page. Left out for top-level pages, and for pages whose parent the token's owner cannot read | yes, as a move |
| `order` | The page's position among its siblings | no |
| `public` | `true` or `false` | no |
| `published` | A post's publish date as the server stores it, `YYYY-MM-DD HH:MM:SS` in UTC. Left out when the page has none, and then a blog sorts the post by when it was created. A pushed value may be any ISO 8601 date; after the push the file holds the server's form | yes |
| `tags` | A JSON array of tag names. Left out when the page has no tags. Names are trimmed and repeats dropped | yes, as tag additions and removals |

`title` is required. Any other key is an error. `order` and `public` are written for reference only: `jw push` reports a change to them and leaves the server as it is, because they are set in the web UI.

## state.json

```json
{
  "format": 2,
  "pages": {
    "Xy12AbCd": {
      "parent": null,
      "published": "2024-03-01 09:00:00",
      "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "tags": ["admin", "howto"],
      "title": "Admin guide",
      "version": 7
    }
  },
  "subtree": null
}
```

- `format`: this document's version. `jw` refuses a workspace with a format it does not know. A format 1 workspace, from before publish dates and tags, is read as having none of either and saved as format 2; the next `jw pull` brings in the server's.
- `subtree`: the slug given to `jw clone --subtree`, or `null` for every page the token's owner can read. The pages under it are worked out again on every command, so a page added under it on the server shows up on the next pull.
- `pages`: for each page, its state when the workspace last matched the server: the page `version`, `title`, `parent` slug, the SHA-256 of `content_md` in UTF-8, `published` and the sorted `tags`. `parent`, `published` and `tags` are stored because changing them does not change the page's version.

Keys are sorted and indented by two spaces so that the same state always produces the same bytes, and two branches that touched different pages merge cleanly in git.

## How changes are detected

A file is changed locally when its title, parent, content hash, publish date or tags differ from its entry in `state.json`. A page is changed on the server when its version, parent, publish date or tags differ from that entry. Neither side is ever compared with the other directly.

### push

- A changed file is sent with `PUT /api/pages/{slug}` and the recorded version as `base_version`. If the page changed on the server since the last sync, the server answers 409 and the page is reported as a conflict.
- A file still containing a line that starts with `<<<<<<< ` or `>>>>>>> ` is not pushed.
- Tags are added and removed one by one through `/api/pages/{slug}/tags`.
- A new file is created with `POST /api/pages` and renamed to `<slug>.md`, then given its publish date and tags. In a subtree workspace it needs a `parent`.
- A deleted file moves its page to the trash only with `--allow-delete`, and only when the files of all its subpages were deleted too.
- An image written as `![alt](relative/path.png)` is uploaded first and the link becomes `/api/media/<filename>`, in the file as well. Paths outside the workspace are refused.
- Pushed edits notify watchers and fire webhooks like edits made in the web UI.

### pull

- A file unchanged locally is overwritten with the server's page. A deleted file whose page changed on the server comes back.
- When both sides changed, `title`, `parent`, `published` and `tags` are merged field by field and the content with `git merge-file`, using the version recorded in `state.json` from the page's history as the base. If that version is no longer in the history, the whole content is marked as a conflict.
- A conflict is written into the content as `<<<<<<< local` / `=======` / `>>>>>>> server` markers. A title, parent, publish date or tag list changed on both sides keeps the local value and adds a marker block showing both at the top of the content.
- A page deleted on the server, or moved out of the subtree, has its file removed if it was unchanged. A changed file is kept and reported.

## Exported repositories

A sync target (Admin → Backup & Restore → Sync targets) pushes a scope of pages to a git repository for read-only mirrors. Its page files use the format above, so `jw` and mirrors read the same files. The repository has no `.jw/state.json`: versions belong to the source site.

```
justwiki-sync.json          {"format": 2, "scope": "subtree:<slug>"} or {"format": 2, "scope": "public"}
.gitattributes              * -text, so checkouts keep the bytes of every file
<slug>.md                   one file per exported page
media/<filename>            files referenced by exported pages
```

- The scope is a page and every page under it, or every public page. Pages with an ACL of their own, and the pages under them, are always left out.
- `parent` is written only when the parent is exported too, so an exported page whose parent stays behind is a top-level page on the mirror.
- Media are found through the pages' media references, and transclusions (`![[slug]]`) stay as written. A transcluded page outside the scope is a broken link on the mirror.
- A commit is added only when the exported files change.

## Changing the format

A change that an older `jw` would misread increases `format`. Adding a new front matter key also counts, because `jw` rejects unknown keys. Format 2 added `published` and `tags`.
