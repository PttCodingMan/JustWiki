# Publishing a Static Site

A sync target can publish the wiki's public pages as a static website: plain files that GitHub Pages, Cloudflare Pages, Netlify or any web server can host without running JustWiki. Readers get the same reading view as here, with the page tree, table of contents, themes, search, math and diagrams, and there is nothing to sign in to or edit. This demo is built the same way.

## Setting it up

1. Create an empty repository for the site, and an access token that can push to it.
2. Under **Sync targets**, add a target and choose **A static website of the public pages** as what to push.
3. Enter the **Website address** the site will be served at, such as `https://name.github.io/wiki/` for a GitHub project site or `https://docs.example.com/` for your own domain. Then enter the repository URL, a branch such as `gh-pages`, and the token.
4. Press **Push now**, and turn on hosting for that branch. On GitHub this is Settings → Pages → Deploy from a branch.

After that the target rebuilds the site on its schedule, or whenever you press **Push now**, and adds a commit only when something changed. Other settings of sync targets, including **Rebuild history**, are described in [[backup|Backup & Restore]].

## What goes on the site

- Every public page. Pages with their own permissions are left out, and so are the pages under them. A public page whose parent is not public sits at the top level of the site's page tree.
- Only the images and files those pages use.
- A link to a page that is not on the site becomes plain text, so readers never land on a missing page.
- The site opens on the home page chosen in [[admin|the site settings]] if that page is public, and on the first top-level page otherwise.
- Comments, version history, accounts, authors and view counts stay on this site.

## Search engines and link previews

Each page has its own address that answers directly, with the page's title, the start of its text as the description, and link preview data built from the website address. The site also has a `sitemap.xml` and a `robots.txt`. The website address can be the root of a domain or a path under it, as long as it matches where the files are served.
