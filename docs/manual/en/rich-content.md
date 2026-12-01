# Rich Content

Beyond plain text, a JustWiki page can hold callouts, diagrams, math and architecture drawings. Every example on this page is rendering live — compare it with the source shown above it.

![Callouts and Mermaid rendered](/api/media/rich-content-en.png)

## Callouts

Open with `:::kind` and close with `:::`. Anything in between is regular Markdown:

```
:::info
Callout content, with **Markdown** support.
:::
```

:::info
**Info** — background or supporting detail.
:::

:::tip
**Tip** — a shortcut or a good practice.
:::

:::warning
**Warning** — something that's easy to get wrong.
:::

:::danger
**Danger** — an action that can lose data or take a service down.
:::

## Mermaid diagrams

A code block tagged `mermaid` renders as a diagram: flowchart, sequence, class, state, gantt, pie and more.

````
```mermaid
graph LR
    A[Write] --> B[Save]
    B --> C[Index]
    C --> D[Search & explore]
```
````

```mermaid
graph LR
    A[Write] --> B[Save]
    B --> C[Index]
    C --> D[Search & explore]
```

```mermaid
sequenceDiagram
    participant User
    participant Wiki
    participant DB
    User->>Wiki: Edit page
    Wiki->>DB: Store content
    DB-->>Wiki: OK
    Wiki-->>User: Saved
```

## Mindmap blocks

A code block tagged `mindmap` draws a mindmap inside the article, with Markdown headings or bullets setting the levels. A single `#` heading becomes the centre node; otherwise the centre reads "Mindmap". Nodes can carry images from the media library (`![alt](/api/media/...)`); click one to enlarge it. Put a layout after the tag; the [[en-mindmap|Mindmap Example]] shows each one:

- `lr`: left to right (the default)
- `rl`: right to left
- `both`: centre node in the middle, first-level branches split in source order, earlier ones on the right and later ones on the left
- `tree`: tree chart, centre node at the top left and each level indented below its parent like a file explorer; it stays narrow, so it suits phones and narrow columns
- `org`: org chart, centre node on top and each level in its own row below, every parent centred over its children
- `brace`: brace map, placed like `lr` but each parent groups all its children with one brace
- `timeline`: timeline, centre node at the left end of an axis and first-level nodes as events alternating above and below it in source order; dates are not parsed and spacing does not follow time
- `fishbone`: fishbone, centre node as the head on the right, first-level nodes as big bones alternating above and below the spine, second-level nodes as small bones off them
- `radial`: radial

````
```mindmap radial
# Release
## Build
### Write tests
### Implement
## Review
## Ship
```
````

```mindmap radial
# Release
## Build
### Write tests
### Implement
## Review
## Ship
```

Type `/mindmap` in the editor to open the mindmap dialog: source on the left, live preview on the right; Tab / Shift+Tab indent and outdent list lines. The editor draws the mindmap too; click it to reopen the dialog. For a bigger example, see the [[en-mindmap|Mindmap Example]].

## Math (KaTeX)

Inline math uses single dollar signs: `$E = mc^2$` → $E = mc^2$

Block math uses double dollar signs:

```
$$
\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}
$$
```

$$
\int_{-\infty}^{\infty} e^{-x^2} dx = \sqrt{\pi}
$$

$$
\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}
$$

## Draw.io diagrams

For free-form drawings — system architecture, network topology, UI flows — type `/drawio` in the editor to open the built-in Draw.io editor. Once saved, the page contains a `::drawio[id]` directive that renders as the diagram. Click the diagram later to reopen it in the editor; there are no image files to manage.

Every diagram is listed under **Admin → Library → Diagrams**, along with the pages that use it.

## Code blocks

Add a language name after the opening backticks for syntax highlighting:

````
```python
def hello():
    print("Hello, JustWiki!")
```
````

```python
def hello():
    print("Hello, JustWiki!")
```

```javascript
const greet = () => console.log("Hello!");
```

```bash
docker compose up -d
```
