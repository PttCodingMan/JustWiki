# Blogs

A blog is a page whose subpages are its posts. Below it, a page without subpages is a post, and a page with subpages is a path that groups posts, like a category or a series. The blog page shows its own text as an introduction, then every post below it newest first, twenty to a page, with an archive by year and by tag. A path page does the same for the posts below it.

## Making a blog

Open the page's menu and choose **Make it a blog**; this needs manage permission on the page. The page's title is the blog's name. Pages already under it become posts or paths, and posts are dated by when they were created. **Make it a page again** in the same menu turns it back, and the posts become ordinary subpages.

The page tree shows the blog like any other page, with its paths and posts. Adding a subpage to a post turns that post into a path, and the new subpage becomes a post.

## Writing a post

Add a page under the blog, or under one of its paths. The editor shows a **Publish date** under the title of every post: the blog lists posts by it, and an empty field means the time the page was created. Set it when a post is older than its page, for example one moved from another blog. Tags work as on any page, and readers can pick a tag or a year from the archive.

A post shows its publish date at the top, and links to the posts before and after it in the whole blog at the end. The list, the archive and these links only include posts the reader can open.

## Feed

A public blog has an Atom feed of its public posts at `/api/pages/<blog code>/feed.xml`, which feed readers can subscribe to without signing in. A blog that is not public has no feed.

## Other addresses

**Other addresses** in a page's menu gives a page more addresses, such as `/how-to-fold`, each opening the page with a redirect. Use one as a short link to share, or keep the address a post had on an old blog. An address belongs to one page, and JustWiki's own addresses such as `/search` can't be used. A visitor who isn't signed in follows the address of a public page only.

## Publishing and moving

A blog published as a [[static-site|static site]] keeps its list, archive, feed and other addresses. To move an existing blog from Hexo, Hugo, Jekyll or a similar generator, an AI agent with the JustWiki skill can follow [the migration guide](https://github.com/PttCodingMan/JustWiki/blob/main/skills/justwiki/migrate-blog.md): it keeps the dates and tags, uploads the images and adds the old addresses.
