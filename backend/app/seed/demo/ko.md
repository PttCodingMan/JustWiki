![JustWiki 메인 화면: 왼쪽에 페이지 트리, 가운데에 페이지 내용, 오른쪽에 목차](/api/media/hero-en.png)

## 왜 JustWiki인가

| 비교 대상 | JustWiki의 차이점 |
|-----------|-------------------|
| Outline | PostgreSQL, Redis, MinIO도, 4 CPU / 8 GB 서버도 필요 없습니다 |
| Wiki.js | PostgreSQL 없이 컨테이너 하나, 메모리는 약 6분의 1입니다. 조사가 붙은 한국어 단어나 띄어쓰기 없는 문장 속 중국어·일본어 키워드도 찾을 수 있지만, Wiki.js v3 기본 검색은 이를 놓칩니다 |
| BookStack | Book → Chapter → Page에서 멈추지 않고, 원하는 만큼 깊이 중첩할 수 있습니다 |
| Notion, Obsidian | 직접 호스팅하므로 데이터가 내 서버에 남고, 여러 사람이 온전히 협업할 수 있습니다 |

## 설치하면 바로

- 가벼운 직접 호스팅: Docker 컨테이너 하나, 데이터는 SQLite 파일 하나와 미디어 폴더뿐
- 한중일 검색: 조사가 붙은 한국어 단어, 띄어쓰기 없는 중국어·일본어 문장에서도 키워드를 찾음
- 페이지 권한: 사용자와 그룹으로 누가 보고 누가 고칠지 정하고, 하위 페이지는 상위 페이지를 따름
- AI 읽기와 쓰기: 내장 MCP 서버로 Claude Code나 Cursor가 내 권한으로 자료를 찾고 페이지를 씀
- 가져오기: Markdown 폴더, Obsidian, HackMD, Wiki.js, Notion의 내용을 계층, 링크, 이미지와 함께 옮김
- Git 동기화: 페이지 한 가지나 공개 페이지 전체를 정기적으로 git 저장소에 push해 읽기 전용 미러 사이트에 사용

:::info
이 사이트는 읽기 전용입니다. 편집, 버전 기록, 댓글 같은 기능은 직접 설치해서 써 보세요. 설치 방법은 [GitHub](https://github.com/PttCodingMan/JustWiki)에 있습니다.
:::

팀 위키를 어떻게 쓸 수 있는지 궁금하다면 [[index|당신에게 남긴 페이지]]를, 처음부터 배우고 싶다면 [[quick-start|빠른 시작]]을 읽어 보세요.

---
