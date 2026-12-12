# Mermaid Diagrams

A code block tagged `mermaid` is drawn as a diagram by [Mermaid](https://mermaid.js.org/): flowcharts, sequence diagrams, data models, schedules and more, all written as text. In the editor, type `/mermaid` to insert one. Every example on this page is rendering live — compare it with the source shown above it.

Diagrams take the wiki's colours and font and redraw when you switch themes or between light and dark, so there is no need to set a Mermaid theme.

:::tip
To draw a Markdown outline as a mindmap, org chart, timeline or fishbone, the `mindmap` block is simpler: see [[mindmap|Mindmaps]].
:::

## Writing a diagram

The first line names the diagram type; the lines after it describe the diagram:

````
```mermaid
flowchart LR
    A[Write] --> B[Review] --> C[Publish]
```
````

```mermaid
flowchart LR
    A[Write] --> B[Review] --> C[Publish]
```

If the source has a mistake, the block shows `Mermaid error:` and the reason instead of the diagram.

## Flowchart

`flowchart` followed by a direction: `TD` (top down), `LR` (left to right), `BT` or `RL`. `graph` is an older name for the same thing.

- Node shapes: `[box]`, `(rounded)`, `{decision}`, `([stadium])`, `[(database)]`, `((circle))`
- Edges: `-->` arrow, `---` line, `-.->` dotted, `==>` thick, `-->|text|` with a label
- `subgraph Title` … `end` draws a box around a group of nodes

````
```mermaid
flowchart TD
    A([Request]) --> B{Signed in?}
    B -->|Yes| C[Load page]
    B -->|No| D[Sign-in page]
    D -.-> B
    subgraph Backend
        C --> E[(Database)]
    end
```
````

```mermaid
flowchart TD
    A([Request]) --> B{Signed in?}
    B -->|Yes| C[Load page]
    B -->|No| D[Sign-in page]
    D -.-> B
    subgraph Backend
        C --> E[(Database)]
    end
```

## Sequence diagram

Messages between participants, in time order from top to bottom. `->>` is a call, `-->>` a reply, `-)` a message that doesn't wait for an answer. `alt` / `else` / `end` and `loop` / `end` frame conditions and repeats; `Note over` adds a note.

````
```mermaid
sequenceDiagram
    actor User
    participant Wiki
    participant DB as Database
    User->>Wiki: Save page
    Wiki->>DB: Store new version
    DB-->>Wiki: OK
    alt page has watchers
        Wiki-)User: Send notifications
    end
    Note over User,Wiki: The editor shows "Saved"
```
````

```mermaid
sequenceDiagram
    actor User
    participant Wiki
    participant DB as Database
    User->>Wiki: Save page
    Wiki->>DB: Store new version
    DB-->>Wiki: OK
    alt page has watchers
        Wiki-)User: Send notifications
    end
    Note over User,Wiki: The editor shows "Saved"
```

## Class diagram

Classes with their fields and methods, and how they relate: `<|--` inherits, `*--` is made of, `o--` has, `-->` uses. Quoted text on each side of a relation gives its multiplicity.

````
```mermaid
classDiagram
    class Page {
        +str slug
        +str title
        +render() str
    }
    class Version {
        +int number
        +datetime created_at
    }
    class Template
    Page "1" *-- "many" Version : history
    Page <|-- Template
```
````

```mermaid
classDiagram
    class Page {
        +str slug
        +str title
        +render() str
    }
    class Version {
        +int number
        +datetime created_at
    }
    class Template
    Page "1" *-- "many" Version : history
    Page <|-- Template
```

## State diagram

The states something moves through and what moves it. `[*]` is the start or the end.

````
```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Published : publish
    Published --> Draft : edit
    Published --> Trash : delete
    Trash --> Draft : restore
    Trash --> [*] : purge
```
````

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Published : publish
    Published --> Draft : edit
    Published --> Trash : delete
    Trash --> Draft : restore
    Trash --> [*] : purge
```

## Entity relationship diagram

Tables, their columns and how they relate. The symbols at each end of a line give the cardinality: `||` exactly one, `o|` zero or one, `}|` one or more, `}o` zero or more.

````
```mermaid
erDiagram
    USER ||--o{ PAGE : writes
    PAGE ||--|{ VERSION : has
    PAGE }o--o{ TAG : "tagged with"
    USER {
        int id PK
        string username
    }
    PAGE {
        int id PK
        string slug
        int author_id FK
    }
```
````

```mermaid
erDiagram
    USER ||--o{ PAGE : writes
    PAGE ||--|{ VERSION : has
    PAGE }o--o{ TAG : "tagged with"
    USER {
        int id PK
        string username
    }
    PAGE {
        int id PK
        string slug
        int author_id FK
    }
```

## Gantt chart

A schedule. Each task line is `name : options`: an optional state (`done`, `active`, `crit`), an optional id, then a start date or `after <id>`, then a length or an end date. `milestone` marks a single point in time.

````
```mermaid
gantt
    title Docs migration
    dateFormat YYYY-MM-DD
    section Prepare
    Inventory pages  :done, a1, 2026-01-05, 5d
    Plan structure   :active, a2, after a1, 3d
    section Move
    Import content   :a3, after a2, 7d
    Fix links        :crit, a4, after a3, 4d
    section Launch
    Announce         :milestone, after a4, 0d
```
````

```mermaid
gantt
    title Docs migration
    dateFormat YYYY-MM-DD
    section Prepare
    Inventory pages  :done, a1, 2026-01-05, 5d
    Plan structure   :active, a2, after a1, 3d
    section Move
    Import content   :a3, after a2, 7d
    Fix links        :crit, a4, after a3, 4d
    section Launch
    Announce         :milestone, after a4, 0d
```

## Pie chart

Each line is a quoted label and its value; the slices are sized by share of the total. Add `showData` after `pie` to print the values too.

````
```mermaid
pie title Pages by space
    "Engineering" : 42
    "Product" : 23
    "Support" : 18
    "HR" : 7
```
````

```mermaid
pie title Pages by space
    "Engineering" : 42
    "Product" : 23
    "Support" : 18
    "HR" : 7
```

## Mindmap

Mermaid's own mindmap: indentation sets the level, and nodes take the same shapes as a flowchart.

````
```mermaid
mindmap
  root((Wiki))
    Writing
      Editor
      Rich content
    Organizing
      Tags
      Templates
    Teams
      Permissions
```
````

```mermaid
mindmap
  root((Wiki))
    Writing
      Editor
      Rich content
    Organizing
      Tags
      Templates
    Teams
      Permissions
```

## Timeline

Periods from left to right. Each line is `period : event`; more `: event` parts on the same line stack under the same period.

````
```mermaid
timeline
    title Product roadmap
    Q1 : Interviews
    Q2 : Prototype : Usability tests
    Q3 : Beta
    Q4 : Launch
```
````

```mermaid
timeline
    title Product roadmap
    Q1 : Interviews
    Q2 : Prototype : Usability tests
    Q3 : Beta
    Q4 : Launch
```

## More diagram types

Mermaid also draws user journeys (`journey`), git histories (`gitGraph`), requirement diagrams (`requirementDiagram`), quadrant charts (`quadrantChart`), XY charts (`xychart`), Sankey diagrams (`sankey`), block diagrams (`block`), architecture diagrams (`architecture-beta`), kanban boards (`kanban`), packet diagrams (`packet`), treemaps (`treemap`) and more. The syntax for each is in the [Mermaid documentation](https://mermaid.js.org/intro/).

## Layouts

Flowcharts, state, class, entity relationship and requirement diagrams and Mermaid mindmaps can use a different algorithm to place their nodes. Set it in a `config` block at the very top of the diagram:

````
```mermaid
---
config:
  layout: elk
---
flowchart LR
    A --> B
```
````

| Layout | How it places nodes | Good for |
|---|---|---|
| `dagre` | In layers along the flow direction. The default for state, class, entity relationship and requirement diagrams | Most diagrams |
| `elk` | In layers too, but works harder at fewer crossings and routes edges at right angles. The default for flowcharts | Flowcharts, especially large or tangled ones |
| `elk.mrtree` | As a tree growing from the root | Hierarchies where each node has one parent |
| `elk.stress` | Keeps nodes about as far apart as the path between them is long, with no main direction | Networks with undirected links (`---`) |
| `elk.force` | Like springs: edges pull their nodes together, all nodes push each other apart | Small networks, spotting clusters |
| `elk.sporeOverlap` | Only pushes overlapping nodes apart; the result is usually cramped | Rarely the right choice |
| `cose-bilkent` | Like springs, spreading branches around the centre. The default for Mermaid mindmaps | Mermaid mindmaps |
| `swimlane` | Each top-level `subgraph` of a flowchart becomes a lane | Processes that pass between teams or systems |

Not every pairing works:

- `elk` and the `elk.*` layouts work on flowcharts, state, class, entity relationship and requirement diagrams, but a Mermaid mindmap shows an error with them.
- `cose-bilkent` works only on Mermaid mindmaps; other diagrams show an error with it.
- Other diagram types — sequence, Gantt, pie, timeline and the rest — always have the same arrangement and ignore `layout`.

### dagre and elk

The same flowchart with the default layout (`elk` for flowcharts):

```mermaid
flowchart LR
    Editor --> API
    Editor --> Search
    API --> DB[(Database)]
    API --> Search
    API --> Queue
    Queue --> Mailer
    Queue --> Search
    Search --> DB
    Mailer --> DB
```

And with `layout: dagre`:

```mermaid
---
config:
  layout: dagre
---
flowchart LR
    Editor --> API
    Editor --> Search
    API --> DB[(Database)]
    API --> Search
    API --> Queue
    Queue --> Mailer
    Queue --> Search
    Search --> DB
    Mailer --> DB
```

### swimlane

````
```mermaid
---
config:
  layout: swimlane
---
flowchart LR
    subgraph Author
        A[Write draft] --> B[Request review]
        F[Revise]
    end
    subgraph Reviewer
        C{Approve?}
    end
    subgraph Wiki
        D[Publish] --> E[Notify watchers]
    end
    B --> C
    C -->|Yes| D
    C -->|No| F
    F --> B
```
````

```mermaid
---
config:
  layout: swimlane
---
flowchart LR
    subgraph Author
        A[Write draft] --> B[Request review]
        F[Revise]
    end
    subgraph Reviewer
        C{Approve?}
    end
    subgraph Wiki
        D[Publish] --> E[Notify watchers]
    end
    B --> C
    C -->|Yes| D
    C -->|No| F
    F --> B
```

### elk.mrtree

````
```mermaid
---
config:
  layout: elk.mrtree
---
flowchart TD
    Home --> Guides
    Home --> Reference
    Guides --> Install
    Guides --> Editor
    Reference --> API
    Reference --> CLI
```
````

```mermaid
---
config:
  layout: elk.mrtree
---
flowchart TD
    Home --> Guides
    Home --> Reference
    Guides --> Install
    Guides --> Editor
    Reference --> API
    Reference --> CLI
```

### elk.stress

Undirected links (`---`) with no start or end:

````
```mermaid
---
config:
  layout: elk.stress
---
flowchart LR
    Alice --- Bob
    Alice --- Carol
    Bob --- Carol
    Carol --- Dave
    Dave --- Erin
    Dave --- Frank
    Erin --- Frank
    Frank --- Grace
```
````

```mermaid
---
config:
  layout: elk.stress
---
flowchart LR
    Alice --- Bob
    Alice --- Carol
    Bob --- Carol
    Carol --- Dave
    Dave --- Erin
    Dave --- Frank
    Erin --- Frank
    Frank --- Grace
```

### A Mermaid mindmap with dagre

The mindmap from above, drawn top-down as a tree instead of spreading around the centre:

````
```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    Writing
      Editor
      Rich content
    Organizing
      Tags
      Templates
    Teams
      Permissions
```
````

```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    Writing
      Editor
      Rich content
    Organizing
      Tags
      Templates
    Teams
      Permissions
```
