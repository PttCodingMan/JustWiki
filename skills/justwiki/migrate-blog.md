# Moving a blog into JustWiki

These steps move the posts of a static-site blog (Hexo, Hugo, Jekyll, Astro
and similar) into a JustWiki blog and keep the old links working. They use
the MCP tools from [SKILL.md](SKILL.md), and `jw` for large blogs.

## 1. Read the old site first

- Find the posts: Hexo `source/_posts/`, Hugo `content/posts/`, Jekyll
  `_posts/`, Astro `src/content/blog/`. Each is Markdown with front matter.
- Read the site's settings for how a post's address is built: Hexo
  `permalink` in `_config.yml`, Hugo `[permalinks]`, Jekyll `permalink`. Work
  out every post's old path from them, for example `/2020/01/02/my-post/` or
  `/posts/a1b2/`. A front matter `permalink` or `slug` wins over the pattern.
- A Hexo `:abbrlink` comes from the `hexo-abbrlink` plugin (in
  `package.json`, configured under `abbrlink:` in `_config.yml`). It writes
  each post's code into its front matter; if a post has none, take the
  address from the built site in `public/` or ask the user rather than
  computing it yourself.
- If the site lives under a path (Hexo `root`, or a `url` such as
  `https://example.com/blog`), every old path starts with that path.
- Note the site's time zone (Hexo `timezone`, Hugo `timeZone`). A front
  matter date without an offset is local time there.
- Skip drafts (`draft: true`, Hexo `source/_drafts/`) and posts the old site
  hid (Hexo `published: false`, the `hexo-hide-posts` plugin's `hidden: true`),
  unless the user says otherwise.

## 2. Make the blog

Create the page with `create_page(title, content_md, is_blog=true)`, or call
`set_blog(slug, true)` on a page the user names. Its content is the blog's
introduction, shown above the list; use the old site's description if it has
one, or leave it empty.

## 3. Map each post

| Old front matter | JustWiki |
|---|---|
| `title` | page title |
| `date` | `published_at`, with the site's offset added, such as `2020-01-02T10:00:00+08:00` |
| `tags` | tags |
| `categories` | ask the user: a path page per category with its posts under it (nested categories become nested paths), tags, or nothing. Without an answer, leave them out and say so in your report |
| `permalink`, `slug`, `abbrlink`, file name | the old path, recorded as an alias in step 6 |
| `description`, `updated`, `layout`, `comments` | not carried over |

Convert the body before creating the page:

- Remove the excerpt marker `<!-- more -->`.
- Turn template tags into Markdown. Hexo's common ones:

  | Tag | Markdown |
  |---|---|
  | `{% asset_img name.png [title] [alt] %}` | `![alt](<uploaded url>)`; the file is in the post's asset folder (step 4) |
  | `{% img [class] /path.png [title] %}` | an image |
  | `{% asset_link name [text] %}`, `{% asset_path name %}` | a link to, or the URL of, the uploaded file |
  | `{% codeblock [title] [lang:python] %}…{% endcodeblock %}` | a fenced block with that language |
  | `{% blockquote [author] %}…{% endblockquote %}`, `{% pullquote %}` | `>` lines |
  | `{% raw %}…{% endraw %}` | the content without the tags |
  | `{% include_code [title] [lang:x] path %}` | a fenced block holding that file from `source/downloads/code/` |
  | `{% youtube id %}`, `{% vimeo id %}` | a link to the video |
  | `{% post_link slug [text] %}` | leave until step 7, then a wikilink |

  Hugo shortcodes and Jekyll Liquid tags the same way. Tell the user about
  any tag you could not convert instead of leaving it in the text.
- Math in `$…$` and `$$…$$`, Mermaid fences and footnotes work as they are.

## 4. Upload images

Find every image the posts use: relative paths, site paths such as
`/images/a.png` (Hexo serves `source/images/` there), and a post's asset
folder. With Hexo `post_asset_folder: true` that folder sits next to the
post and has its name: `_posts/2021/deploy.md` keeps its files in
`_posts/2021/deploy/`.

Upload each file once with `upload_media` (up to 1 MB; larger files through
REST `POST /api/media/upload`) and point every reference at the returned
`url`. Keep the alt text the post had; the `markdown` that `upload_media`
returns uses the file name instead. Images on other sites can stay as links.

## 5. Create the posts

Below a blog, a page without subpages is a post and a page with subpages is
a path, so put each post under the blog or under its category's path page.
Don't give a post subpages: it would become a path.

For a few dozen posts, call `create_page(title, content_md, parent_slug=<blog
or path>, published_at=…)` and then `set_page_tags`.

For more, use `jw`: `jw clone --subtree <blog slug> <folder>`, write one file
per post into the folder,

```
---
title: "My post"
parent: <blog slug>
published: 2020-01-02T10:00:00+08:00
tags: ["python", "devops"]
---

The converted Markdown.
```

then `jw push`. It creates the pages, sets their dates and tags, and renames
each file to its new slug. Run `jw push` again until it reports nothing.

Posts start private. If the old blog was public, ask the user before making
them public: in the web UI's page menu, or REST
`PUT /api/pages/<slug>` with `{"is_public": true}`.

## 6. Keep the old addresses

For each post, `add_page_alias(slug, "<old path>")`. Record the path as the
old site served it, without the domain. Trailing slashes do not matter, and a
path ending in `.html` is kept as it is.

Add every form the old site answered: a static host serves a permalink ending
in `/` at `<path>/index.html` too, so add that as a second alias. If a post
had several addresses (an abbrlink and a dated path), add each one.

## 7. Fix links between posts

Once every post exists, rewrite links to another post as
`[[new slug|text]]` with `edit_page`: its old path (`/2019/05/other-post/`),
a relative path (`../other-post/`), a full URL on the old domain
(`https://blog.example.com/posts/a1b2/`), and Hexo `{% post_link %}` tags.

## 8. Check

- The blog's post count matches the number of posts you moved: REST
  `GET /api/pages/<blog>/posts` returns it as `total`.
- `find_broken_links(under=<blog>)` returns nothing.
- Every alias opens its post: `curl -sI -H "Authorization: Bearer $JW_TOKEN" <wiki>/<old path>`
  answers 301 with `Location: /page/<slug>`. Without the token only public
  posts redirect.
- A post's `published_at` (from `read_page`) is the old date in UTC, written
  `YYYY-MM-DD HH:MM:SS` without an offset: `2020-01-02 10:00` in Taipei reads
  `2020-01-02 02:00:00`.
- A private post's alias answers 200 without the token, because a visitor who
  can't read the page gets the app instead of a redirect. That is not a broken
  alias.
- `find_orphan_pages` does not list posts: the blog links to them.

Report what you moved, what you skipped and why, and anything you could not
convert.
