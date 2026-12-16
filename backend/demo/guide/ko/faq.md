# 자주 묻는 질문

## Cloudflare 무료 요금제만으로 배포할 수 있나요?

위키의 모든 기능을 돌릴 수는 없습니다. JustWiki는 계속 실행되는 프로그램이고, 데이터를 디스크의 SQLite 파일과 미디어 폴더에 저장합니다. Cloudflare 무료 요금제의 Workers는 요청이 올 때 짧은 코드만 실행하며, 디스크가 없고 CPU 시간도 요청당 10 ms뿐이라 JustWiki를 돌릴 수 없습니다.

그래도 머신을 뺀 나머지는 Cloudflare 무료 요금제에 맡길 수 있습니다. 방법은 두 가지입니다.

### 내 머신과 Cloudflare Tunnel: 모든 기능

[[install|설치와 배포]]의 절차대로 JustWiki를 내 머신에서 실행합니다. 오래된 컴퓨터, NAS, 라즈베리 파이, 저렴한 VPS 모두 괜찮고, 이미지는 amd64와 arm64를 모두 지원합니다. 그다음 무료인 [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)로 도메인을 `http://localhost:3000`에 연결합니다. 고정 IP도, 공유기의 포트 개방도 필요 없고 HTTPS는 Cloudflare가 처리합니다.

`.env`는 설치와 배포의 "도메인으로 공개하기"에 나온 대로 설정합니다. 마지막 줄은 Cloudflare Web Analytics를 켰을 때만 필요합니다([[admin|관리자 가이드]] 참고).

```bash
PUBLIC_BASE_URL=https://wiki.example.com
ALLOWED_ORIGINS=https://wiki.example.com
TRUST_PROXY=true
CSP_EXTRA_SCRIPT_SRC=https://static.cloudflareinsights.com
```

Cloudflare 무료 요금제를 거치는 요청에는 두 가지 제한이 있습니다.

- **요청 하나는 최대 [100 MB](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)입니다.** **업로드 파일 크기 제한**을 100 MB로 두면 그에 가까운 파일은 거부됩니다. 100 MB가 넘는 백업 `.zip`도 웹 UI의 **복원**으로는 되돌릴 수 없으니([[backup|백업 및 복원]] 참고), JustWiki가 실행 중인 머신에서 `http://localhost:3000`을 열어 복원하세요. 다른 컴퓨터에서 작업할 때는 `ssh -L 3000:localhost:3000 <호스트>`로 포트를 전달합니다. 이 URL도 `ALLOWED_ORIGINS`에 추가해야 합니다.
- **서버는 [125초](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/) 안에 응답을 시작해야 합니다.** 아주 큰 Notion이나 Markdown 압축 파일은 가져오는 도중 시간이 초과될 수 있으니 몇 번에 나눠 가져오세요.

### 정적 웹사이트로 Cloudflare Pages에 올리기: 읽기 전용

공개 페이지를 읽게만 하면 된다면 [[static-site|정적 웹사이트로 게시]]해 GitHub 저장소에 push하고, Cloudflare Pages를 그 브랜치에 연결합니다. 빌드 명령은 설정하지 않아도 됩니다. 독자는 정적 파일을 보므로 JustWiki는 글을 쓰고 게시할 때만 실행되어 있으면 됩니다. 사이트에는 로그인, 편집, 댓글 기능이 없습니다.

Cloudflare Pages 무료 요금제의 [제한](https://developers.cloudflare.com/pages/platform/limits/)은 사이트당 파일 20,000개, 파일당 25 MiB입니다. 페이지 하나에 파일이 10개쯤 들고 페이지에 쓴 이미지도 포함되므로, 대략 천몇백 페이지까지 올릴 수 있습니다.
