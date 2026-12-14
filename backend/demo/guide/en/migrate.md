# Moving from Other Tools

Content from a Markdown folder, Obsidian, HackMD, Wiki.js or Notion can be moved into JustWiki with its page hierarchy, links and images. Only admins can import.

## Steps

1. **Export from the old tool**: follow the steps for your source below to get a `.zip`. A single HackMD note can be uploaded as a `.md`.
2. **Upload**: go to Admin → **Import from Markdown** and pick the file. Leave **Source** on "Auto-detect" and choose under which page to put the content in **Import under**. The file limit is 200 MB.
3. **Read the import report**: it lists the new pages and any warnings, such as links whose target wasn't found or unsupported attachments.

:::tip
An import creates many pages at once. Download a backup first so you can restore if it goes wrong (see [[backup|Backup & Restore]]).
:::

## Exporting from each source

### Markdown folder

For a GitHub wiki, MkDocs, Docusaurus, GitBook or a plain notes folder, zip the whole folder. For a GitHub wiki, `git clone https://github.com/<owner>/<repo>.wiki.git` first, then zip it.

Converted: folders become parent pages (`index.md` / `README.md` is the folder's own page), relative `.md` links, images and attachments, common HTML, `:::note`-style callouts.

### Obsidian

Zip the whole vault folder, including `.obsidian/`. JustWiki uses it to recognize the vault and to read its line-break setting.

Converted: `[[notes]]` and aliases, `![[images]]`, `![[note]]` embeds, `> [!note]` callouts, `#tags`, `%%comments%%`, and line breaks following the vault's Strict line breaks setting.

### HackMD / HedgeDoc

Download a single note as `.md` and upload it as is; download several notes and zip them together.

Converted: the first H1 as the title, `###### tags:`, `:::success` / `:::spoiler`, `{%youtube %}`-style embeds, `[TOC]`.

Images uploaded to HackMD (`https://hackmd.io/_uploads/…`) are not in the downloaded files, so after the import they still load from HackMD: readers only see them if they can see the original HackMD note, and they break once that note is deleted. To bring the images along, download them into the zip, change the image links in the notes to relative paths, and remove HackMD's image size syntax such as `=30%x`; an image link that still has it is not imported.

### Wiki.js 2.x

By default Wiki.js keeps content only in its database, so first have it write the content out as files:

1. In the admin area → **Storage** → **Local File System**, enable it, set a path and click **Apply**.
2. On the same page, run **Dump all content to disk**. Every page and uploaded file is written to that path.
3. Zip that folder. On a Docker install, the path must be inside a mounted volume, or copy it out with `docker cp`.

If you already use Git storage, zipping that Git repository works too.

Converted: page paths become the hierarchy, `title` / `tags` metadata, absolute links and `/uploads` images, locale folders, `{.is-info}` callouts, visual-editor `.html` pages, `diagram` blocks (as SVG images). Old URLs can redirect automatically; see "Keeping old URLs" below.

### Notion

1. To export the whole workspace: **Settings → General → Export all workspace content**. To export one page: **•••** at the top right of the page → **Export**, and turn on **Include subpages**.
2. Choose **Markdown & CSV**. Keep **Create folders for subpages** on: JustWiki rebuilds the page hierarchy from those folders.
3. Upload the downloaded zip without unzipping it. For a large workspace the zip holds several zips (`Part-1`, `Part-2`, …); upload it as is too.

Converted: the page hierarchy (titles lose the ID Notion appends to file names), links between pages, `notion.so` links to pages in the export, images, callouts. A database becomes a page with a table of every property, with its row pages under it; relation values become page links.

## What doesn't come over

- Original authors, created and updated times, and version history. Imported pages are created by the importing admin, without notifications.
- Comments and page permissions.
- Links whose target wasn't found: the text is kept and listed in the import report.
- Notion database views (filters, sorts, boards). Formulas and rollups keep only their values at export time, and the table doesn't follow later edits to the row pages.

## Keeping old URLs

Pages imported from Wiki.js remember their old URLs. Once the old domain points at JustWiki, old links (such as `/en/guide/setup`) redirect to the matching page, so bookmarks and links pasted elsewhere keep working.

Suggested order:

1. Set up JustWiki on a new address, import the content and check it.
2. Point the old domain at JustWiki and set `PUBLIC_BASE_URL` and `ALLOWED_ORIGINS` to the old domain; see [[install|Installation]].
3. Open a few old links and check they land on the right pages.

How redirects work:

- Case, a trailing `/` and a locale prefix (such as `/en/`) don't matter.
- An old URL only redirects for someone who can read the page. A signed-out visitor is asked to sign in first and then lands on the page; anyone else sees the same as for an unknown URL, so old URLs don't reveal restricted pages.
- An old URL that clashes with one of JustWiki's own paths (such as `/search` or `/admin`) does not redirect and is listed in the import report.
- A page in the trash does not redirect until it is restored; deleting it permanently removes its redirect.
- When the same content is imported again, the old URL points at the newest imported page.

The other sources' URLs live on someone else's domain (such as `notion.so`), so they can't be redirected.

## After importing

- Go through the warnings in the import report and fix links or attachments that weren't found.
- Drag pages in the page tree to where they belong; see [[organize|Organizing Pages]].
- Set permissions on pages that only some people should read or edit; see [[permissions|Permissions & Accounts]].
