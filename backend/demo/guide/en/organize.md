# Organizing Pages

## Page hierarchy

Pages nest up to 50 levels below a top-level page, instead of a fixed Book → Chapter → Page as in BookStack. The left page tree shows every page you can read:

- Choose **New subpage** in a page's **Page actions** to create a page under it
- Drag pages in the tree to reorder them or move them under a different parent
- Sub-pages inherit their parent's permissions by default (see [[permissions|Permissions & Accounts]]), so moving a page into another branch can change who can read it

A good pattern is top-level pages for broad areas ("Product", "Engineering", "Operations") with projects or topics underneath. This guide is an example: one tree per language, with the chapters under its home page.

## Tags

Tags classify pages across the tree — think `onboarding`, `runbook`, `deprecated`:

- Click **+ tag** above a page to add one, × on a tag to remove it
- Filter search results by tag to see one kind of page

## Templates

Pick a template when creating a page to keep team docs consistent. Four ship by default:

| Template | Use it for |
|----------|-----------|
| 會議記錄 (meeting notes) | Agenda, discussion, decisions, action items |
| 技術文件 (tech doc) | Overview, architecture, API, caveats |
| 問題排除 (troubleshooting) | Symptoms, cause, resolution steps |
| ADR | Architecture Decision Record |

Only admins can add, edit and delete templates, in **Admin → Templates**. The whole team shares the same set, so manage permission on a page doesn't grant this.

## Deleting and the Trash

Deleted pages aren't gone right away — they move to **Trash** (in the sidebar):

- Deleting a page with subpages moves its whole tree to the trash; the confirmation tells you how many subpages go with it
- The tree is one item in the trash: restoring puts every page back where it was, and purging removes them all
- The original author or an admin can restore a page; its search index and backlinks are rebuilt automatically
- Only admins can delete permanently, even if you have manage permission on the page

