# 리치 콘텐츠

JustWiki 페이지에는 일반 텍스트 외에도 콜아웃, 다이어그램, 수식, 아키텍처 그림을 넣을 수 있습니다. 이 페이지의 예시는 모두 실제로 렌더링된 것이니, 바로 위에 보이는 원본과 비교해 보세요.

## 콜아웃

`:::종류`로 열고 `:::`로 닫습니다. 그 사이에는 일반 Markdown을 쓸 수 있습니다.

```
:::info
콜아웃 내용입니다. **Markdown**을 지원합니다.
:::
```

:::info
**정보** — 배경 지식이나 보충 설명.
:::

:::tip
**팁** — 지름길이나 좋은 사용법.
:::

:::warning
**경고** — 실수하기 쉬운 부분.
:::

:::danger
**위험** — 데이터를 잃거나 서비스를 멈추게 할 수 있는 작업.
:::

## Mermaid 다이어그램

`mermaid`로 표시한 코드 블록은 다이어그램으로 렌더링됩니다. 플로차트, 시퀀스, 클래스, 상태, 간트, 파이 차트 등을 지원합니다.

````
```mermaid
graph LR
    A[작성] --> B[저장]
    B --> C[인덱싱]
    C --> D[검색과 탐색]
```
````

```mermaid
graph LR
    A[작성] --> B[저장]
    B --> C[인덱싱]
    C --> D[검색과 탐색]
```

```mermaid
sequenceDiagram
    participant 사용자
    participant Wiki
    participant DB
    사용자->>Wiki: 페이지 편집
    Wiki->>DB: 내용 저장
    DB-->>Wiki: 확인
    Wiki-->>사용자: 저장 완료
```

모든 다이어그램 종류, 레이아웃, 더 많은 예제: [[mermaid|Mermaid 다이어그램]]

## 마인드맵, 타임라인, 피시본

`mindmap`으로 표시한 코드 블록은 Markdown 개요를 다이어그램으로 그립니다. 마인드맵, 조직도, 타임라인, 피시본 외에 다섯 가지 레이아웃이 더 있습니다. 문법과 예시는 [[mindmap|마인드맵]]을 참고하세요.

## 수식 (KaTeX)

인라인 수식은 달러 기호 하나로 감쌉니다: `$E = mc^2$` → $E = mc^2$

블록 수식은 달러 기호 두 개를 사용합니다.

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

## Draw.io 다이어그램

시스템 아키텍처, 네트워크 구성, UI 흐름처럼 자유로운 그림이 필요하면 편집기에서 `/drawio`를 입력해 내장 Draw.io 편집기를 여세요. 저장하면 페이지에 `::drawio[id]` 지시문이 들어가고, 이것이 다이어그램으로 렌더링됩니다. 나중에 다이어그램을 클릭하면 편집기에서 다시 열리므로, 따로 관리할 이미지 파일이 없습니다. 미리보기는 저장할 때 Draw.io 편집기가 만드는 SVG입니다. API로 `xml_data`만 보내 만든 다이어그램은 누군가 페이지 편집기에서 열어 저장하기 전까지 미리보기가 없으므로, 가능하면 `svg_cache`도 함께 보내세요.

모든 다이어그램은 **관리 → 라이브러리 → 다이어그램**에서 사용 중인 페이지와 함께 확인할 수 있습니다.

## 코드 블록

여는 백틱 뒤에 언어 이름을 붙이면 구문 강조가 적용됩니다.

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
