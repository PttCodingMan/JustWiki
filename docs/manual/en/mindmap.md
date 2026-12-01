# Mindmap Example

This is a regular article holding one mindmap block: an overview of JustWiki written as Markdown headings. Edit this page and click the map to see its source. For the syntax, see [[en-rich-content|Rich Content]].

```mindmap lr
# JustWiki Feature Overview

## Editing Experience

### Markdown WYSIWYG
### Slash Commands
### Wikilink Autocomplete
### Templates

## Rich Content

### Callout Blocks
### Mermaid Diagrams
### KaTeX Math
### Draw.io Integration
### Transclusion

## Organization & Views

### Page Tree
### Graph View
### Full-text Search
### Tags & Bookmarks

## Collaboration & Permissions

### Multi-user ACL
### Group Permissions
### Watch & Notifications
### Comments

## Versioning & History

### Version Diff
### Activity Log
### Trash Restore
### Database Backup

## Export & Sharing

### Markdown / HTML / PDF
### Site-wide Zip Export
### Public Pages

## Sign-in & Integration

### Local Accounts
### OIDC SSO
### LDAP
### Personal API Tokens

## AI Tools (MCP)

### MCP Server at /mcp
### Permission-aware
### Claude Code / Cursor
```

## Other structures

Change the layout name and the same outline is drawn as a different structure.

### both: both sides

The centre node sits in the middle and first-level branches split between the two sides in source order: earlier ones on the right, later ones on the left, cut where the two sides come closest in height. Both sides read top to bottom.

```mindmap both
# Trip Prep
## Documents
### Passport
### Visa
## Luggage
### Clothes
### Toiletries
## Transport
### Flights
### Airport transfer
## Lodging
```

### tree: tree chart

The centre node sits at the top left, one node per row in outline order, each level indented one step from its parent. The map grows downward instead of getting wide.

```mindmap tree
# Project Folder
## Docs
### Requirements
### Meeting notes
## Design
### Wireframes
## Code
### Frontend
### Backend
```

### org: org chart

The centre node sits on top, each level shares a row, and every parent is centred over its children. It reads best with few levels and few nodes per level.

```mindmap org
# CEO
## Product
### Design
### Engineering
## Operations
### Support
### Marketing
```

### brace: brace map

Placed like `lr`, but instead of one line per child, each parent groups all its children with a single brace. It suits "what is this made of" breakdowns.

```mindmap brace
# Computer
## Case
### CPU
### Memory
### Storage
## Peripherals
### Monitor
### Keyboard
```

### timeline: timeline

The centre node sits at the left end of an axis. First-level nodes are events placed along it in source order, alternating above and below, each linked to a dot on the axis. Nodes under an event grow away from the axis, laid out like `tree`. Dates are plain text: they are not parsed, and spacing does not follow time.

```mindmap timeline
# Product Launch
## Jan: interviews
### Talk to 10 users
## Feb: prototype
### Wireframes
### Usability test
## Mar: build
## Apr: beta
### Invite 50 users
## May: launch
```

### fishbone: fishbone

The centre node is the head on the right, with the spine running left. First-level nodes are big bones, starting nearest the head and alternating above and below, each slanting away from the spine. Second-level nodes are small bones on horizontal lines off their big bone, in source order moving away from the spine. Deeper levels sit under their small bone, laid out like `tree`. It suits laying out the causes of a problem.

```mindmap fishbone
# Site is slow
## Code
### Missing index
### Uncompressed images
## Infrastructure
### Undersized host
## Traffic
### Campaign spike
### Crawlers
## Third parties
### Payment API timeouts
```
