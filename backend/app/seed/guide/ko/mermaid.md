# Mermaid 다이어그램

`mermaid`로 표시한 코드 블록은 [Mermaid](https://mermaid.js.org/)가 다이어그램으로 그립니다. 플로차트, 시퀀스 다이어그램, 데이터 모델, 일정표 등을 모두 텍스트로 쓸 수 있습니다. 에디터에서 `/mermaid`를 입력하면 삽입됩니다. 이 페이지의 예제는 모두 실시간으로 렌더링된 것이니 위에 보이는 소스와 비교해 보세요.

다이어그램은 위키의 색상과 글꼴을 사용하고, 테마나 라이트/다크 모드를 바꾸면 다시 그려지므로 Mermaid 테마를 따로 지정할 필요가 없습니다.

:::tip
Markdown 개요를 마인드맵, 조직도, 타임라인, 피시본으로 그리려면 `mindmap` 블록이 더 간단합니다. [[mindmap|마인드맵]]을 참고하세요.
:::

## 다이어그램 쓰기

첫 줄에 다이어그램 종류를 쓰고, 다음 줄부터 내용을 씁니다.

````
```mermaid
flowchart LR
    A[작성] --> B[검토] --> C[게시]
```
````

```mermaid
flowchart LR
    A[작성] --> B[검토] --> C[게시]
```

소스에 오류가 있으면 다이어그램 대신 `Mermaid error:`와 이유가 표시됩니다.

## 플로차트 (flowchart)

`flowchart` 뒤에 방향을 씁니다. `TD`(위에서 아래), `LR`(왼쪽에서 오른쪽), `BT`, `RL`. `graph`는 같은 다이어그램의 예전 이름입니다.

- 노드 모양: `[사각형]`, `(둥근 사각형)`, `{분기}`, `([캡슐])`, `[(데이터베이스)]`, `((원))`
- 연결선: `-->` 화살표, `---` 직선, `-.->` 점선, `==>` 굵은 선, `-->|텍스트|` 레이블 붙이기
- `subgraph 제목` … `end`는 노드 묶음을 상자로 감쌉니다

````
```mermaid
flowchart TD
    A([요청]) --> B{로그인했나?}
    B -->|예| C[페이지 불러오기]
    B -->|아니요| D[로그인 페이지]
    D -.-> B
    subgraph 백엔드
        C --> E[(데이터베이스)]
    end
```
````

```mermaid
flowchart TD
    A([요청]) --> B{로그인했나?}
    B -->|예| C[페이지 불러오기]
    B -->|아니요| D[로그인 페이지]
    D -.-> B
    subgraph 백엔드
        C --> E[(데이터베이스)]
    end
```

## 시퀀스 다이어그램 (sequence)

참여자 사이의 메시지를 시간 순서대로 위에서 아래로 나열합니다. `->>`는 호출, `-->>`는 응답, `-)`는 응답을 기다리지 않는 메시지입니다. `alt` / `else` / `end`와 `loop` / `end`로 조건과 반복을 묶고, `Note over`로 메모를 붙입니다.

````
```mermaid
sequenceDiagram
    actor 사용자
    participant Wiki
    participant DB as 데이터베이스
    사용자->>Wiki: 페이지 저장
    Wiki->>DB: 새 버전 기록
    DB-->>Wiki: 완료
    alt 구독자가 있음
        Wiki-)사용자: 알림 보내기
    end
    Note over 사용자,Wiki: 에디터에 "저장됨" 표시
```
````

```mermaid
sequenceDiagram
    actor 사용자
    participant Wiki
    participant DB as 데이터베이스
    사용자->>Wiki: 페이지 저장
    Wiki->>DB: 새 버전 기록
    DB-->>Wiki: 완료
    alt 구독자가 있음
        Wiki-)사용자: 알림 보내기
    end
    Note over 사용자,Wiki: 에디터에 "저장됨" 표시
```

## 클래스 다이어그램 (class)

클래스의 필드와 메서드, 그리고 클래스 사이의 관계입니다. `<|--` 상속, `*--` 구성, `o--` 집합, `-->` 연관. 관계 양쪽에 따옴표로 쓴 텍스트는 다중성입니다.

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
    Page "1" *-- "many" Version : 기록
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
    Page "1" *-- "many" Version : 기록
    Page <|-- Template
```

## 상태 다이어그램 (state)

어떤 대상이 거치는 상태와 상태를 바꾸는 계기입니다. `[*]`는 시작 또는 끝입니다.

````
```mermaid
stateDiagram-v2
    [*] --> 초안
    초안 --> 게시됨 : 게시
    게시됨 --> 초안 : 편집
    게시됨 --> 휴지통 : 삭제
    휴지통 --> 초안 : 복원
    휴지통 --> [*] : 영구 삭제
```
````

```mermaid
stateDiagram-v2
    [*] --> 초안
    초안 --> 게시됨 : 게시
    게시됨 --> 초안 : 편집
    게시됨 --> 휴지통 : 삭제
    휴지통 --> 초안 : 복원
    휴지통 --> [*] : 영구 삭제
```

## ER 다이어그램 (er)

테이블, 컬럼, 테이블 사이의 관계입니다. 선 양 끝의 기호가 개수를 나타냅니다. `||` 정확히 하나, `o|` 0개 또는 1개, `}|` 1개 이상, `}o` 0개 이상.

````
```mermaid
erDiagram
    USER ||--o{ PAGE : 작성
    PAGE ||--|{ VERSION : 보유
    PAGE }o--o{ TAG : 태그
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
    USER ||--o{ PAGE : 작성
    PAGE ||--|{ VERSION : 보유
    PAGE }o--o{ TAG : 태그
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

## 간트 차트 (gantt)

일정표입니다. 작업 줄은 `이름 : 옵션` 형식으로 씁니다. 생략할 수 있는 상태(`done`, `active`, `crit`), 생략할 수 있는 id, 시작일 또는 `after <id>`, 마지막으로 기간 또는 종료일 순서입니다. `milestone`은 한 시점을 표시합니다.

````
```mermaid
gantt
    title 문서 이전
    dateFormat YYYY-MM-DD
    section 준비
    페이지 정리   :done, a1, 2026-01-05, 5d
    구조 설계     :active, a2, after a1, 3d
    section 이전
    내용 가져오기 :a3, after a2, 7d
    링크 수정     :crit, a4, after a3, 4d
    section 공개
    공지          :milestone, after a4, 0d
```
````

```mermaid
gantt
    title 문서 이전
    dateFormat YYYY-MM-DD
    section 준비
    페이지 정리   :done, a1, 2026-01-05, 5d
    구조 설계     :active, a2, after a1, 3d
    section 이전
    내용 가져오기 :a3, after a2, 7d
    링크 수정     :crit, a4, after a3, 4d
    section 공개
    공지          :milestone, after a4, 0d
```

## 파이 차트 (pie)

각 줄은 따옴표로 감싼 레이블과 값입니다. 조각 크기는 전체에서 차지하는 비율로 정해집니다. `pie` 뒤에 `showData`를 붙이면 값도 함께 표시됩니다.

````
```mermaid
pie title 공간별 페이지 수
    "개발" : 42
    "제품" : 23
    "고객 지원" : 18
    "인사" : 7
```
````

```mermaid
pie title 공간별 페이지 수
    "개발" : 42
    "제품" : 23
    "고객 지원" : 18
    "인사" : 7
```

## 마인드맵 (mindmap)

Mermaid 자체의 마인드맵입니다. 들여쓰기로 단계를 정하고, 노드 모양은 플로차트와 같은 방식으로 씁니다.

````
```mermaid
mindmap
  root((Wiki))
    작성
      에디터
      리치 콘텐츠
    정리
      태그
      템플릿
    팀
      권한
```
````

```mermaid
mindmap
  root((Wiki))
    작성
      에디터
      리치 콘텐츠
    정리
      태그
      템플릿
    팀
      권한
```

## 타임라인 (timeline)

기간을 왼쪽에서 오른쪽으로 나열합니다. 각 줄은 `기간 : 이벤트` 형식이고, 같은 줄에 `: 이벤트`를 더 붙이면 같은 기간 아래에 쌓입니다.

````
```mermaid
timeline
    title 제품 로드맵
    Q1 : 사용자 인터뷰
    Q2 : 프로토타입 : 사용성 테스트
    Q3 : 베타
    Q4 : 출시
```
````

```mermaid
timeline
    title 제품 로드맵
    Q1 : 사용자 인터뷰
    Q2 : 프로토타입 : 사용성 테스트
    Q3 : 베타
    Q4 : 출시
```

## 그 밖의 다이어그램

Mermaid는 사용자 여정(`journey`), git 기록(`gitGraph`), 요구사항 다이어그램(`requirementDiagram`), 사분면 차트(`quadrantChart`), XY 차트(`xychart`), 생키 다이어그램(`sankey`), 블록 다이어그램(`block`), 아키텍처 다이어그램(`architecture-beta`), 칸반 보드(`kanban`), 패킷 다이어그램(`packet`), 트리맵(`treemap`) 등도 그릴 수 있습니다. 각각의 문법은 [Mermaid 문서](https://mermaid.js.org/intro/)를 참고하세요.

## 레이아웃 (layout)

플로차트, 상태 다이어그램, 클래스 다이어그램, ER 다이어그램, 요구사항 다이어그램, Mermaid 마인드맵은 노드를 배치하는 알고리즘을 바꿀 수 있습니다. 다이어그램 맨 위에 `config` 블록을 써서 지정합니다.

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

| 레이아웃 | 노드 배치 방식 | 적합한 경우 |
|---|---|---|
| `dagre` | 흐름 방향을 따라 층으로 나눠 배치합니다. 상태, 클래스, ER, 요구사항 다이어그램의 기본값 | 대부분의 다이어그램 |
| `elk` | 마찬가지로 층으로 배치하지만, 교차를 줄이는 데 더 공을 들이고 선을 직각으로 꺾습니다. 플로차트의 기본값 | 플로차트, 특히 노드가 많거나 선이 얽힌 것 |
| `elk.mrtree` | 루트에서 뻗어 나가는 트리로 배치합니다 | 노드마다 부모가 하나인 계층 |
| `elk.stress` | 두 노드 사이의 거리를 그 사이 경로의 길이에 맞춥니다. 주된 방향이 없습니다 | 방향 없는 선(`---`)으로 이은 네트워크 |
| `elk.force` | 용수철처럼 선은 노드를 끌어당기고 노드끼리는 서로 밀어냅니다 | 작은 네트워크, 군집 찾기 |
| `elk.sporeOverlap` | 겹친 노드만 떼어 놓습니다. 결과가 대개 비좁습니다 | 쓸 일이 드묾 |
| `cose-bilkent` | 용수철처럼 가지를 중심 주위로 펼칩니다. Mermaid 마인드맵의 기본값 | Mermaid 마인드맵 |
| `swimlane` | 플로차트의 최상위 `subgraph`를 각각 레인으로 만듭니다 | 여러 팀이나 시스템을 오가는 프로세스 |

모든 조합이 되는 것은 아닙니다.

- `elk`와 `elk.*`는 플로차트, 상태, 클래스, ER, 요구사항 다이어그램에서 쓸 수 있지만, Mermaid 마인드맵에서는 오류가 납니다.
- `cose-bilkent`는 Mermaid 마인드맵에서만 쓸 수 있고, 다른 다이어그램에서는 오류가 납니다.
- 시퀀스, 간트, 파이, 타임라인 등 나머지 종류는 배치가 정해져 있어 `layout`을 무시합니다.

### dagre와 elk

같은 플로차트를 기본 레이아웃(플로차트는 `elk`)으로:

```mermaid
flowchart LR
    Editor[에디터] --> API
    Editor --> Search[검색]
    API --> DB[(데이터베이스)]
    API --> Search
    API --> Queue[큐]
    Queue --> Mailer[메일 발송]
    Queue --> Search
    Search --> DB
    Mailer --> DB
```

`layout: dagre`로 바꾸면:

```mermaid
---
config:
  layout: dagre
---
flowchart LR
    Editor[에디터] --> API
    Editor --> Search[검색]
    API --> DB[(데이터베이스)]
    API --> Search
    API --> Queue[큐]
    Queue --> Mailer[메일 발송]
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
    subgraph 작성자
        A[초안 작성] --> B[검토 요청]
        F[수정]
    end
    subgraph 검토자
        C{승인?}
    end
    subgraph Wiki
        D[게시] --> E[구독자에게 알림]
    end
    B --> C
    C -->|예| D
    C -->|아니요| F
    F --> B
```
````

```mermaid
---
config:
  layout: swimlane
---
flowchart LR
    subgraph 작성자
        A[초안 작성] --> B[검토 요청]
        F[수정]
    end
    subgraph 검토자
        C{승인?}
    end
    subgraph Wiki
        D[게시] --> E[구독자에게 알림]
    end
    B --> C
    C -->|예| D
    C -->|아니요| F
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
    Home[홈] --> Guides[가이드]
    Home --> Reference[레퍼런스]
    Guides --> Install[설치]
    Guides --> Editor[에디터]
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
    Home[홈] --> Guides[가이드]
    Home --> Reference[레퍼런스]
    Guides --> Install[설치]
    Guides --> Editor[에디터]
    Reference --> API
    Reference --> CLI
```

### elk.stress

시작도 끝도 없는 방향 없는 선(`---`):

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

### Mermaid 마인드맵을 dagre로 그리기

위의 마인드맵을 중심에서 펼치는 대신 위에서 아래로 내려가는 트리로 그립니다.

````
```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    작성
      에디터
      리치 콘텐츠
    정리
      태그
      템플릿
    팀
      권한
```
````

```mermaid
---
config:
  layout: dagre
---
mindmap
  root((Wiki))
    작성
      에디터
      리치 콘텐츠
    정리
      태그
      템플릿
    팀
      권한
```
