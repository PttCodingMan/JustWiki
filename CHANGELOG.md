# Changelog

JustWiki follows [Semantic Versioning](https://semver.org/). See "Versioning" in the README for what 1.x promises not to break.

## 1.5.0

Upgrading from 1.4 needs only the new image. Two database migrations run on startup, after the usual pre-upgrade backup. If you use `jw`, update it together with the server.

### Upgrading

- A database last opened by a version older than 0.1.11 can no longer be upgraded directly: JustWiki stops at startup without changing anything and says to start it once with 1.4.0 first. Restoring a backup that old is refused the same way, and the live data stays as it was. Every 1.x wiki upgrades as before.
- Two database migrations run on startup: sync targets get an output format and a website address, and pages get a blog flag and a publish date. Existing targets keep pushing page files, and no page becomes a blog.
- `jw` workspaces and sync target repositories move to format 2, which adds `published` and `tags` to page files. `jw` upgrades a format 1 workspace on its next command and brings in the server's dates and tags with the next pull; an older `jw` refuses a format 2 workspace.
- `/ask` is now the Ask page's address. An old address `/ask` kept from an imported wiki no longer redirects, and a page can't take `ask` as another address.
- `backend/scripts/build_static_demo.py` now takes the frontend build, an output folder and the site's address, and the frontend no longer reads `VITE_DEMO` or `VITE_BASE`. This only matters if you build the demo yourself.

### Added

- A sync target can publish the public pages as a static website instead of page files: choose **A static website of the public pages** and enter the address the site will be served at (`format` and `site_url` in `/api/sync-targets`). The site has every public page outside pages with their own permissions, the media those pages use, and the wiki's reading view with its page tree, themes and search. It has no sign-in, comments, history, authors or view counts, and a link to a page that is not on the site becomes plain text. Each page has its own address that opens directly, with its title, a description, a canonical address and link previews, and the site includes `sitemap.xml` and `robots.txt`. It can be served at the root of a domain or under a path such as a GitHub Pages project's `/<repo>/`. The guide's new page, Publishing a Static Site, walks through it.
- Blogs: **Make it a blog** in a page's menu turns the pages below it into a blog. A page without subpages is a post; a page with subpages is a path that groups posts, like a category. The blog and each path show their text as an introduction, then the posts below them newest first, twenty to a page, with an archive by year and tag. A post has a publish date, set in the editor and defaulting to when the page was created, and links to the posts before and after it across the whole blog. The orphan check no longer lists posts. A public blog has an Atom feed of its public posts at `/api/pages/<slug>/feed.xml`. A static site keeps the list, the archive and the feed, and gives each post `article:published_time` and `article:tag`.
- Other addresses: **Other addresses** in a page's menu gives it more addresses such as `/how-to-fold` that redirect to it, for short links or the addresses posts had on an old blog. A signed-out visitor follows the address of a public page. On a static site each address becomes a redirect page.
- MCP and REST for blogs: `create_page` takes `is_blog` and `published_at`, `read_page` returns them, and `set_blog`, `set_publish_date`, `list_page_aliases`, `add_page_alias` and `remove_page_alias` are new MCP tools. REST has `is_blog` and `published_at` on pages, `GET /api/pages/{slug}/posts`, `GET /api/pages/{slug}/feed.xml` and `/api/pages/{slug}/aliases`, and the page list now includes each page's tags.
- MCP tools for reading parts of pages, so an AI agent no longer has to load whole pages: `find_passages` returns the passages a question is about, found the same way as for the Ask page but without a model, so it works on every wiki. `get_page_outline` lists a page's headings with the length of each section, and `read_page` takes a heading's anchor as `section` and returns only that part. `search_pages` results now have `path`, the titles of the pages above each hit.
- `jw` page files carry `published` and `tags`, so posts can be written in a local folder and pushed with their dates and tags.
- The JustWiki skill has a guide for AI agents moving a blog from Hexo, Hugo, Jekyll or a similar generator: front matter, images, old addresses and links between posts. The guide has a new Blogs page.
- Built-in Q&A for wikis that run offline with a local model: set `ASK_BASE_URL` to an OpenAI-compatible model server such as llama.cpp's `llama-server`, and an **Ask** page appears. Each question is answered in one pass from the passages that match it among the pages the asker can read, with a numbered note for every passage the answer cites that opens the page at that section. When the pages hold no answer the reply says so. Page text reaches the model as data it is told not to obey. While the model server is down the page says how to start it (`ASK_START_HINT`), and reading and search carry on. Signed-out visitors can ask only with `ANONYMOUS_READ` and the new **Let visitors ask questions** site setting, which is off by default. It is off unless configured, and cloud AI tools keep using MCP. API: `GET /api/ask/status`, `POST /api/ask` (Server-Sent Events). The settings are listed in the Admin Guide.
- **Default language** in Site Settings (`default_language` in `/api/settings`: empty, `en`, `zh-TW`, `ja` or `ko`) sets the interface language for everyone who has not picked one in the language menu. Left empty, each visitor gets their browser's language as before.

### Changed

- The interface language is remembered only once someone picks it in the language menu. Until then it follows the site's default language, or the browser's. A browser that visited before this version keeps the language it was shown then.
- The online demo is built as such a static website, so each guide page now has its own address that search engines can index, and the demo no longer shows a History entry or a comment box it had nothing behind.
- The page tree, the graph and search answer faster on large wikis when several people use them at once. With 10,000 pages and ten connections on a 12-thread machine, the server returned about 4 times as many page trees per second as before this change, 6 times as many graphs, and 2 to 7 times as many searches. Opening a page also waits less while many trees or graphs load. Wikis with a few hundred pages, and servers with a single CPU core, gain less.
- The JustWiki skill for AI agents describes search as it works since 1.0 (every keyword must match) and covers the new MCP tools. If you installed it, run the install command in the guide's AI Tools page again.

## 1.4.0

Upgrading from 1.3 needs only the new image. Five database migrations run on startup, after the usual pre-upgrade backup. This release removes `/api/diagrams`, the `id` of tags and `guide_home_slugs`; check the notes below if a script uses them.

### Upgrading

- Behind a reverse proxy that sets only `X-Real-IP`, set `TRUST_PROXY_HEADER=x-real-ip`. With `TRUST_PROXY` on, JustWiki now reads only the header that setting names, `X-Forwarded-For` by default; otherwise every visitor shares the proxy's sign-in rate limit.
- Tag responses no longer include `id`. A client that used it should use the tag's name.
- New wikis no longer get the built-in guide; the documentation is on the [online demo](https://codingman.cc/JustWiki/) and follows the latest release. The guide pages an existing wiki already has stay where they are as ordinary pages, and upgrading no longer changes them.
- `GET /api/settings` returns `welcome_page_slugs` instead of `guide_home_slugs`. It maps each UI language to its letter, the page that was the guide's home in an upgraded wiki.

### Added

- More MCP tools: `delete_page` moves a page and its subpages to the trash, `revert_page` restores an earlier version the way the history's revert button does, `diff_page_versions` compares two versions, and `list_tags` lists the tags in use with how many pages carry each. They check permissions the way the web UI does, including a token's page subtree limit. `GET /api/pages/{slug}/diff` now also takes the current version number.
- MCP tools for comments and periodic reviews: `list_comments`, `add_comment` and `resolve_comment` read a page's discussion, comment or reply, and resolve or reopen a thread; `list_due_reviews` lists the pages whose review is overdue or due soon, and `verify_page` marks a page as checked.
- MCP tools for media: `upload_media` stores an image, PDF or text file of up to 1 MB and returns the Markdown that embeds it, and `read_media` reads a file back, images as images, SVG and text as text, PDFs as an embedded file. Upload checks and read permissions are the same as in the web UI. An agent with only MCP can now attach screenshots and source files to the pages it writes.
- New MCP tools for agents that maintain part of the wiki. `find_orphan_pages` lists pages nothing links to and `find_broken_links` lists links to missing or trashed pages, both optionally limited to the pages under one page. `set_page_tags` replaces a page's tags, `move_page` moves a page with its subpages, and `list_page_versions` and `read_page_version` read its history. `read_page` now also returns the page's tags. The MCP guide page explains how to give an AI its own account and how to run an LLM Wiki on JustWiki.
- Selecting text in the editor shows a small format toolbar: bold, italic, strikethrough, inline code and link. `Ctrl+K` (`⌘K`) in the editor's text opens its link field, with or without a selection, and edits the link under the cursor; everywhere else it still opens search.
- `/table` in the editor inserts a 3 × 3 table with the cursor in the first cell, inside lists too. Typing a Markdown table line by line never turned into a table, so pasting one was the only way before.
- Callouts look in the editor the way they do on the page, with the same label in place of the `:::type` and `:::` markers. Moving the cursor onto a marker shows it as text again. Clicking the label switches the callout to info, warning, tip or danger, or removes the callout and keeps its text.
- Sticky notes: `:::sticky` sticks a short note of yellow paper beside the text, on the right, or on the left with `:::sticky left`. Each note on a page leans a little differently. On a phone the note sits between paragraphs. `/callout-sticky` in the editor inserts one, and the HTML and PDF exports show it too.
- A new wiki starts with a letter from the colleague who left, one per UI language, with sticky notes and a photo of the coffee machine. It's an ordinary page: rewrite it into your team's own or delete it.
- Dropping an image file onto the editor uploads it where it lands, as pasting one always did. While it uploads, a note in the text shows which file is on its way and you can keep typing; if the upload fails, the note says why and stays until you close it. Before, a failed paste left no trace on the page. The image's alt text is now the file's name instead of the word "image". A paste that carries text along with a picture of it, as a spreadsheet's does, goes in as text.
- Code blocks show their language in the editor, in the corner where the page prints it. Click it to type another one, with the languages the page can highlight as suggestions, and press Enter.
- An API token can be limited to one page and its subpages with **Limited to** in Profile → API Tokens (`root_slug` in `POST /api/auth/tokens`). It can only edit inside that subtree, through REST and MCP alike: it can't create top-level pages or move pages out, and it reads other pages as its owner can. A limited token never acts as an admin, even when its owner is one. Purging the root page from the trash revokes the token. This keeps an AI agent inside its own part of the wiki without setting permissions on every other top-level page.
- Admin → Media has a **Show unused only** filter, which only the Diagrams tab had before.
- The media library and the trash can select several rows at once: a checkbox on each row, select all, and Shift-click for a range. Media can delete the selected unused files; the trash can restore the selected pages, and admins can delete them forever, with the confirmation counting the subpages that go too. Files the server refuses to delete stay selected, each with the reason.

### Changed

- On wide screens the Journal and Lamplight themes set the text larger: from a 1920-pixel-wide window to 2560 the body grows from 17 to 21 px, still about 36 characters a line, and the margin and its notes grow with it. Tables, lone images, Mermaid diagrams and mindmaps well over the text's width now reach across the margin the way wide code blocks already did, on pages without margin notes too, in the editor as on the page. A block only a little too wide is scaled down to stay in the column.
- Questions that used the browser's own confirm box, such as leaving the editor with unsaved changes or deleting a user, now open JustWiki's dialog, and its buttons say what they do ("Discard and leave" / "Keep editing"). The browser box showed the site address as its title and labelled its buttons in the browser's language, so after pressing the editor's Cancel, its Cancel meant "stay". Closing the tab or reloading still gets the browser's own warning, which only the browser can show.
- The 6-digit sign-in and setup code is typed into six boxes, sends itself once the sixth digit is in, and marks a wrong code before letting you type again. Autofill, pasting and recovery codes work as before; recovery codes are upper-cased and grouped as you type.
- Writing at the end of a long page keeps some room under the cursor, so the `[[`, `@` and `/` menus no longer open below the bottom of the screen; those menus also open upward when there's no space below.
- In the editor, Tab now goes title, text, Cancel, Save and then on to the rest of the page. It used to jump from the text straight to Save and loop back to the title, so Cancel could only be reached with Shift+Tab.
- The image and table toolbars stay inside the editor's column. They used to slide over the top bar's search box or the side rail when the image was tilted, wrapped to the right or scrolled partly out of view. Escape closes either toolbar and returns to the text.
- On a phone-width screen, where images always show full width and upright, the image toolbar's wrap and tilt controls are switched off and a line says so. They used to look active and change nothing.
- The `/` menu matches descriptions and aliases as well as names (`/表格`, `/grid`, `/blockquote`), says so when nothing matches instead of vanishing, and shows the code block's `</>` icon, which was blank.
- In the Journal and Lamplight themes the text column always leaves room for the margin, so every page starts on the same left edge. The title used to move about 100 px sideways between pages with and without margin notes. Pages without notes leave the margin empty; the text stays 36 characters wide.
- Recent changes, the graph, reviews, the trash, the dashboard, admin, the profile, the new-page screen and version history share one heading: title, a line about the screen, and its actions on the right. The trash no longer has a back button, version history names the page it belongs to and links to it once, and the graph has the name the sidebar gives it.
- Settings sections in admin and the profile open with a rule instead of sitting in rounded cards, and the review list, the trash and version history are ruled lists, like the tables on a page.
- The new-page screen lists templates one per row, with each template's sections beside its name, so templates with similar names can be told apart.
- The dashboard leads with the wiki's own data, split into database and media. The disk's free space is one line underneath; it used to be the headline, and on a shared server it was mostly other programs' files. Pages, version and runtime are a list instead of three cards.
- The default templates are all named in Chinese: "Troubleshooting" is now 問題排除 and ADR is described as 架構決策紀錄. Upgrading renames them where the name and description are still the shipped ones. The version list (`GET /api/pages/{slug}/versions`) also returns `page_title`.
- Search snippets come from the page text and leave out code blocks unless the words are only in code, and they no longer start or end in the middle of a word. When the word appeared in a Mermaid diagram above the text, the snippet used to show the diagram's source.
- The notebook mark in the top bar is just the notebook and its red ribbon; its dots and highlighter blurred together at that size.
- Leftover English is translated: role names in Japanese and Korean, the role on the profile, the description of `/quote`, and the home page setting, which now asks for the page's code from its address.
- The offer to restore an unsaved draft uses the theme's colours instead of bright blue.

### Removed

- The editor's Preview pane is gone. The editor already shows the page as it will look, so a second copy beside it only took up room.
- Draw.io is removed. On upgrade, each existing diagram becomes an SVG image in the page that used it, in that page's history, and in templates and drafts, and the image is listed under Admin → Media. A diagram no page uses shows there as unused. A diagram that was saved without a preview becomes a placeholder image. The draw.io source (XML) is not kept, so export any diagram you still want to edit before upgrading. `/api/diagrams` no longer exists, and sync targets no longer write a `diagrams/` folder.

### Fixed

- Home or End on the first or last line of a callout or sticky note put the cursor outside its hidden `:::` marker, so what was typed next ended up outside the callout and broke it. Shift+Home and Shift+End selected the marker too. They now stop at the edge of the text; the arrow keys still reach the marker.
- In the editor, the language field of a code block with no language was cut off by the block and couldn't be seen or clicked. Once it could be, clicking it lost focus straight away, so the language couldn't be typed. Both work again.
- The editor redrew every code block about 60 times a second while the cursor was in a code block. On a page with a code block inside a callout, or with margin notes and a code block too wide for the text, it did so wherever the cursor was. The editor no longer redraws them, and such a wide code block now reaches into the margin in the editor as it does on the page.
- In the editor, sticky notes sat in the flow of the text, so the paragraphs beside them broke on different words than on the page. The editor now shows the page's note floated beside the text. Clicking it or moving into it with the arrow keys opens its text for editing, and moving the cursor out shows the note again.
- Search results showed the `:::sticky` markers of sticky notes as text.
- Behind a CDN that caches by file extension, such as Cloudflare by default, an image a signed-in reader had opened was served to anyone with its link for hours, a deleted image stayed reachable, and an image first requested while signed out could keep failing to load for signed-in readers. API responses now carry `Cache-Control: private`, so shared caches don't keep them.
- The callout items in the editor's `/` menu inserted `:::tip :::` as one line of text, and whatever was typed next landed after the closing marker, so the page showed the raw markers. They now insert a callout with the cursor inside it.
- `/mermaid` inserted its fence as paragraph text, which was saved with escaped backticks and never drawn. It now inserts a `mermaid` code block.
- Tab in a table's last cell moved focus out of the editor to the table toolbar, and the next keystrokes were lost. It adds a row and continues there.
- A page ending in a formula, table, divider or code block had nowhere to click or move to for writing after it; text typed there went into the block above. There is always an empty line to continue on, which doesn't change the saved Markdown.
- Rotating a selected image by 90° made the page jump by half the change in the image's height.
- On a narrow screen the editor's Cancel and Save buttons broke onto two lines each when the save status took two lines.
- Tilting an image turns it about its own centre. The photo used to slide sideways and down as it tilted; now its corners reach a little into the margin, and in the editor the page scrolls so the photo stays under the slider.
- Dragging an image in the editor moves it. Chrome hands the dragged image over as a file, so the drop uploaded a copy and left the original where it was.
- Most dates and times were off by the reader's time zone: in Taiwan, a page created at 16:19 showed 08:19 in recent changes. Comments, notifications, version history, the trash, search results and times like "3 hours ago" were off the same way.
- Opening the editor on a page with a heading that ended in a code block, formula or table showed "Unsaved changes" before anything was typed, saved a draft, and offered that draft on the next visit.
- A link to a page that doesn't exist, or that the reader can't open, went to the home page without a word. It now says the page isn't there and links home; other loading errors offer a retry.
- On a phone, version history squeezed the comparison into a sliver beside a fixed-width list.
- On a Mac, the format toolbar, the save hint and the search and edit buttons named their shortcuts with Ctrl, but in the editor Ctrl+K deletes to the end of the line there and Ctrl+B and Ctrl+E move the cursor. On a Mac they now show ⌘K, ⌘B, ⌥⌘X and so on.
- In the admin guide's settings tables, the links to Your Profile and Permissions & Accounts cut the row short and showed a stray `[[profile` or `[[permissions`.
- A page link with a label in a table cell, as the editor's `[[` search inserts it, split the table row when the page was saved: the page dropped the label and showed a stray `[[`, and the editor grew an extra column. The editor now writes such links as `[[slug\|label]]`, and importing a table with Obsidian or Markdown page links does too.
- Opening a link like `/page/<slug>%23/edit` and leaving the editor moved the page and its subpages to the trash. A page address whose code has anything but letters and digits now goes to the home page.
- On a narrow screen the floating table of contents button covered the comment form at the end of the page, and a link reached with Tab could stop right under it. The space for the button is now kept below the whole page, and focus stops above the button.

### Security

- An editor could hide someone else's page and take control of it: moving the page under a page of their own needed only edit access, and restricting that page, or moving it into a restricted area, then decided who could see the moved page. Setting a page's first permissions, and any move that changes the permissions a page inherits, now need Manage on every page they affect, down to sub-pages with permissions of their own. Pages in the trash count too, and admins are not limited. The error names the pages that stop the change.
- A login link with `?redirect=/\example.com`, or a tab after the slash, sent the user to another site after a password or two-step sign-in. Only paths on this wiki are accepted now.
- Someone who knew a password could keep guessing the 6-digit code by signing in again from other IP addresses, since each sign-in allowed 5 wrong codes and the rate limit counts per address. Turning off two-step verification and making new recovery codes had no limit at all. Wrong codes now count per account across all three: after 10 in 15 minutes, a code is refused until the oldest of them is 15 minutes old, and the page asks the user to wait.
- With `TRUST_PROXY` on, a client behind a proxy that sets only `X-Real-IP` could send its own `X-Forwarded-For` and get a fresh rate-limit bucket on every request. The new `TRUST_PROXY_HEADER` names the one header to read (`x-forwarded-for` by default, or `x-real-ip`), and the other is ignored.
- An LDAP login reset the account's role to `LDAP_DEFAULT_ROLE` when group sync was off, undoing an admin who had demoted the user. The role now follows LDAP groups only when the group search runs (`LDAP_SYNC_GROUPS` on and `LDAP_GROUP_BASE` set); otherwise the role set in JustWiki stays.
- For up to 30 seconds after a backup restore, page lists, the tree, the graph and search filtered the restored pages with access worked out from the old database, so a reader could see a page the restored database restricts. Restoring now clears that cache.
- Removing a tag from a page answered differently depending on whether some other page, possibly one the editor can't read, carried the tag, and adding a tag returned its id, which showed whether the tag was new. Removing now looks only at the page's own tags, and tag responses no longer include ids.
- `jw` wrote page files wherever the server's slug pointed, so a compromised server or a crafted backup could make `clone`, `pull` or `push` write or delete `.md` files outside the workspace. A slug with anything but letters and digits now stops the command with an error.

## 1.3.0

Upgrading from 1.2 needs only the new image. The one database migration runs on startup, after the usual pre-upgrade backup.

### Upgrading

- Everyone has to sign in once more after the upgrade. Browser sessions now carry a session id so that logout can end them, and sessions from earlier versions don't have one. API tokens keep working.
- The migration re-reads the links on every page, so Markdown links to other pages show up in backlinks and the graph right away.
- Page titles are capped at 500 characters. A page that already has a longer title has to have it shortened on its next edit before it can be saved.
- `POST /api/auth/tokens` answers 422 when the request has a field it doesn't know, such as `scopes` for `scope`, instead of ignoring it and creating a write token.
- Setting the home page in the admin settings to a slug with no live page is refused with 422. Clearing it still works, and saving the other settings is not blocked by a home page that was deleted later.
- `DELETE /api/diagrams/{id}` answers 404 instead of 403 to a non-admin for a diagram they can't see, the same as `GET`.
- Responses carry `Cross-Origin-Resource-Policy: same-origin`, so other sites can no longer embed this wiki's images, media or diagram SVGs, public pages included.

### Added

- Two-step verification for users who sign in with a password, local or LDAP. They turn it on in their profile by scanning a QR code with an authenticator app, and get ten one-time recovery codes. Sign-in then asks for a 6-digit code or a recovery code after the password. Admins see who has it in Admin → Users, can reset it for someone who lost their phone and their codes, and can require it for admins or for everyone; a required user who hasn't set it up is sent to the setup screen after signing in. SSO sign-in doesn't ask for a code. The secrets are encrypted with a key derived from `SECRET_KEY`, so changing `SECRET_KEY` makes existing authenticator codes stop working, and people then need a recovery code or an admin reset.
- Backlinks and the graph count Markdown links to wiki pages, such as `[text](/page/slug)` or a full URL on this site, as well as `[[wikilinks]]`. Images and links inside code are skipped.
- Inviting a user by email now gives the admin a one-time link to pass on, valid for 72 hours, on which the invitee sets a password. Invited accounts could only sign in through SSO before, so on a site without SSO they were stuck. **Setup link** in Admin → Users makes a new one for an invited account nobody has signed in to yet, and cancels the earlier ones. Links aren't offered while LDAP is enabled.
- Deleting a user now also ends their sessions and API tokens, so restoring the account doesn't bring them back.
- `POST /api/pages` accepts `is_public`, so a page can be created already shared publicly. It needs the same `manage` permission as turning sharing on later.
- `EXPOSE_API_DOCS` (default `true`). Set it to `false` and `/docs`, `/redoc` and `/openapi.json` are no longer served; those paths show the app instead.
- `HSTS_INCLUDE_SUBDOMAINS` (default `false`). On an HTTPS site, `true` adds `includeSubDomains` to the HSTS header, so browsers use HTTPS for every subdomain of the wiki's host for a year. Turn it on only when all of them serve valid HTTPS, because turning it off again doesn't undo it for past visitors.

### Fixed

- Importing a Markdown file over the 10 MB per-page limit, or an archive whose only Markdown files are over it, now says the files are too large instead of reporting that the upload has no Markdown.
- Saving a profile that re-sends the current digest setting no longer fails when the server has no SMTP or the user has no email, so other profile fields can still be edited. Turning digests on without them now says which one is missing.
- @mentions of usernames with a dot, such as the `john.doe` an invite or SSO sign-in derives from an email address, now notify that user. Before, the dot ended the name, so `@john.doe` notified `john` or nobody. The @ suggestions now stay open while you type the dot. A dot followed directly by letters is part of the name, so `@alice.md` mentions `alice.md`. Deactivated users no longer get mention or watch notifications, and they no longer show up in the @ suggestions.
- Logging out now ends the session on the server. Before, it only cleared the cookie, and a copied token kept working until it expired. Other devices stay signed in.
- A diagram saved through the API without `svg_cache` has no preview. The page, the editor and `GET /api/diagrams/{id}/svg` now say to open it from the page editor and save it to make one, instead of showing an untranslated placeholder, loading forever or answering "No SVG cache available".
- The built-in guide says that purging from the trash and managing templates are admin-only, even with `manage` permission on a page. Only new installs pick this up, since the guide is seeded on first launch.

## 1.2.0

Upgrading from 1.1 needs only the new image. The one database migration runs on startup, after the usual pre-upgrade backup.

### Upgrading

- The migration adds the sync targets table and gives every draw.io diagram a key that stays the same across sites.
- Browser requests from `localhost` origins are now accepted only when `PUBLIC_BASE_URL` is itself a localhost URL. A frontend on `localhost` talking to a deployed site has to be listed in `ALLOWED_ORIGINS`.
- Request bodies are capped at 20 MB by default. Media uploads keep their 105 MB cap and the upload size set by the admin; import and backup restore keep their own caps.

### Added

- Sync targets push part of the wiki to git repositories on a schedule, for read-only mirrors to read from. A target covers a page and the pages under it, or all public pages, and writes them as Markdown files in the `jw` format with the media and diagrams they use. Pages with their own permissions are never pushed. "Rebuild history" replaces the branch with a single commit when something should not have gone out. The access tokens are left out of git backups.
- `jw`, a command-line client in `cli/` that keeps pages as Markdown files in a local folder. `jw pull` brings in edits made on the site and merges them with local ones; `jw push` sends local edits back and reports pages changed on the site in the meantime as conflicts. Commit the folder to git and docs can go through pull requests, with CI running `jw push` after each merge. The server is unchanged: `jw` uses the REST API with an API token.
- Responses carry `Permissions-Policy` (camera, microphone, geolocation and other unused features turned off) and `Cross-Origin-Opener-Policy: same-origin`.
- A rate-limited login answers with `Retry-After`, and `HEAD /api/health` returns 200.

### Fixed

- Validation errors (422) no longer echo the request body back, so an oversized request can't double in size on the way out, and deeply nested JSON gets a 422 instead of a 500.
- The developer guide's example of an edit conflict shows the error the server actually returns. Only new installs pick this up, since the guide is seeded on first launch.

## 1.1.0

Upgrading from 1.0 needs only the new image: this release has no database migrations.

### Upgrading

- Comments now update over a server-sent event stream. The Caddy and nginx examples in the README work unchanged; any other reverse proxy or CDN in front of JustWiki must not buffer `text/event-stream` responses.

### Added

- Git backup: pushes the whole site (database as SQL, media, and a Markdown copy of each page) to a git repository over HTTPS on a schedule, committing only when something changed. A `restore.py` in the repository turns a clone back into a backup `.zip` for Restore. The Docker image now includes `git`.
- New, edited, deleted, resolved and reopened comments show up for everyone who has the page open, without a reload.
- `CSP_EXTRA_SCRIPT_SRC` adds `https://` hosts to the Content-Security-Policy's `script-src`, for scripts a proxy injects into every page, such as Cloudflare Web Analytics. Unset, the policy is unchanged.

### Changed

- Flowcharts are laid out with ELK by default, so edges run at right angles and fan-outs line up; `layout: dagre` in a diagram's front matter brings back the old layout. Pie slices, mindmap branches, Gantt bars, subgraphs and other diagram colours follow the active theme, and diagrams are centred.
- The sidebar opens only the built-in guide in the visitor's language; the guides in other languages start collapsed.

### Fixed

- An image build that started earlier, or was cancelled, can no longer publish over a newer image with the same tag.

## 1.0.0

The first stable release. Upgrading from any 0.1.x needs nothing beyond pulling the new image: the database migrates on startup.

### Upgrading

- **Back up first anyway.** Startup now does it for you: when the database has migrations to run, it writes `just-wiki-before-1.0.0-<time>.zip` to the backup folder (`data/backups/` by default) before touching anything. If that backup can't be written, nothing is migrated and JustWiki doesn't start; the log says why.
- **Migrations are automatic.** Every released version from 0.1.5 on is tested: a database written by each one is upgraded and checked for pages, history, permissions, comments, media, diagrams, tokens and search.
- **No downgrades.** A database migrated by 1.0 can't be opened by 0.1.x. To go back, run the old image and restore the pre-upgrade backup (README, "Upgrading").
- `latest` now also moves when a release is tagged; pin `1.0` to stay on 1.0.x fixes.

### Added

- Pre-upgrade backup on startup, kept out of scheduled-backup rotation.
- Scheduled backups to an admin-chosen folder, with an interval, a number to keep, warnings when the folder is on the same disk or inside the container, and a list to download from.
- Drafts are kept on the server per user and page, so they follow you to another browser; the editor shows who else is editing the page.
- Links to a heading (`#heading`) jump to it.
- Comments on a selected passage, threaded replies, and resolving threads.
- Daily or weekly email digests of unread notifications, with one-click unsubscribe.
- Import from Notion exports (Markdown and CSV); old Wiki.js URLs redirect to the imported pages.
- Multi-word searches require every word before falling back to any word.
- Built-in guide pages on Mermaid and MCP; a Wiki.js 3 comparison.

### Changed

- The Journal theme is the default regardless of the system dark-mode setting.
- PRs into `beta` run the tests, and `main` requires them to pass.
- Changing your password, or an admin resetting or suspending an account, also revokes that user's API tokens. Anyone whose sessions had been revoked before upgrading signs in again once.
- Old Wiki.js URLs redirect only for someone who can read the page; signed-out visitors log in first.
- Pages can be nested at most 50 levels deep.
- A group that is the only entry in a page's permissions can't be deleted until the page gets other permissions.

### Security

A review of sign-in, sessions, permissions, CSRF, upload and restore, import, MCP, webhooks, public pages and outbound requests found and fixed:

- Session revocation spared tokens minted in the same second; sessions now carry a generation (migration 023).
- API tokens created from a stolen session survived a password change, reset or suspension.
- After restoring an older backup, a session could sign in as a new account that reused its user id.
- A second `token` cookie planted by a sibling subdomain could switch the browser into another account.
- A first LDAP login could take over a password-less account created by OIDC signup with the same username.
- OIDC signup accepted unverified emails for the email allowlists and trusted them for account linking; a string `"false"` counted as verified.
- Pages nested more than 50 levels below a restricted page were treated as unrestricted.
- Deleting a group could open pages that were restricted only to it.
- The trash list showed a page's content to its creator after their access was removed.
- Old-URL redirects revealed restricted imported pages to people who couldn't read them.
- Naming a media file in your own page granted access to it, and export inlined it.
- Quadratic wikilink parsing, unbounded search terms and version diffs could stall the server; import under-counted its decompression budget and parsed huge archive directories before checking the entry limit.
- A profile email with a line break stopped email digests for other users; display names had no length limit.

## 0.1.11 — 2026-11-30

### Added

- MCP server at `/mcp` with read and write tools, authenticated by API tokens with a read or write scope.
- Import from Markdown folders, Obsidian, HackMD and Wiki.js.
- Periodic page review with due reminders, and draft autosave.
- Page thanks: readers can thank a page's author.
- Trash previews before restore or purge.
- A read-only demo of the real app, published as the user guide.
- Admin settings for sessions, upload size and password rules; a `manage` permission level.
- Monospace reading font option and a wider reading area; show/hide toggle on password fields.

### Changed

- Backend and frontend ship as one Docker image (amd64 and arm64) serving everything on one port.
- Page slugs are random IDs instead of being derived from titles; existing links are rewritten (migration 014).
- New notebook look and colour palette.
- HTML export renders with markdown-it-py.

### Removed

- The 3D graph view and the built-in AI chat (MCP replaces it).

### Security

- Hardening for internet-facing deployments: refusing default secrets and admin passwords in production, stricter cookies, headers and CSP, upload checks, and rate limits.

## 0.1.10 — 2026-05-09

### Added

- User profiles and @mentions.
- Excel-style paste into tables.

### Changed

- Redesigned 2D graph view and fonts.
- Writes are serialised through one re-entrant write transaction.

### Fixed

- Pasting into tables, and other editor fixes.

## 0.1.9 — 2026-04-28

### Fixed

- Editing Markdown tables.

## 0.1.8 — 2026-04-27

### Changed

- The image's version is stamped from the git tag.

## 0.1.7 — 2026-04-27

### Fixed

- Graph view, IME composition in the editor.

## 0.1.6 — 2026-04-26

### Added

- Optimistic locking on revert; mindmap layouts.

### Fixed

- Security and async-correctness fixes in auth, bookmarks and the AI chat; multi-step page changes run in one transaction; a bounded public-page rate limiter.

## 0.1.5 — 2026-04-25

### Added

- `ANONYMOUS_READ` for read-only access without signing in.
- Demo site.

## 0.1.4 — 2026-04-25

### Added

- AGENTS.md for coding agents.

### Fixed

- Graph view and mindmap fixes.

## 0.1.3 — 2026-04-25

### Added

- OIDC single sign-on (Google, GitHub, generic) and LDAP login, with invitation-only sign-up.
- Personal API tokens for Bearer authentication.
- Mindmap pages; translations.

### Changed

- Page content edits require `base_version`; schema migrations are recorded in a ledger.

## 0.1.2 — 2026-04-19

### Added

- Admin trash for deleted users.

### Fixed

- Deleting a user no longer fails on foreign keys.

## 0.1.1 — 2026-04-19

First tagged 0.1 release.
