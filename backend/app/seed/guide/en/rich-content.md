# Rich Content

Beyond plain text, a JustWiki page can hold callouts, diagrams, math and architecture drawings. Every example on this page is rendering live — compare it with the source shown above it.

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

## Sticky notes

To leave a line beside the text, stick on a note with `:::sticky`. It sits at a slight angle next to the paragraph, on the right by default; write `:::sticky left` to put it on the left. When a page has several, each one leans a little differently.

```
:::sticky
Run the tests  
before you push!
:::
```

:::sticky
Run the tests  
before you push!
:::

Sticky notes suit a reminder of a line or two, or a quiet word to the reader like this one. For a longer explanation, a callout above is easier to read. On a phone, the note sits between paragraphs instead.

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

All diagram types, layouts and more examples: [[mermaid|Mermaid Diagrams]]

## Mindmaps, timelines and fishbones

A code block tagged `mindmap` draws a Markdown outline as a diagram: a mindmap, an org chart, a timeline, a fishbone and five more layouts. See [[mindmap|Mindmaps]] for the syntax and examples.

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

For free-form drawings — system architecture, network topology, UI flows — type `/drawio` in the editor to open the built-in Draw.io editor. Once saved, the page contains a `::drawio[id]` directive that renders as the diagram. Click the diagram later to reopen it in the editor; there are no image files to manage. The preview is an SVG that the Draw.io editor creates when you save. A diagram created through the API with only `xml_data` has no preview until someone opens it from the page editor and saves it, so send `svg_cache` too when you can.

Every diagram is listed under **Admin → Library → Diagrams**, along with the pages that use it.

## Code blocks

Add a language name after the opening backticks for syntax highlighting; the language also appears, faintly, in the block's top-left corner:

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
