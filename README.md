# PDF KE COOL — GitHub Pages PWA (Ver 3.0 rev10)

## 빠른 배포 절차

1. GitHub에서 새 저장소(예: `pdf-ke-cool`)를 생성하고 이 폴더의 모든 파일(`index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `.nojekyll`, `icons/`)을 업로드합니다.
2. 저장소 **Settings → Pages → Source**에서 `Deploy from a branch` (`main` / `/ (root)`)를 선택해 배포합니다.
3. 배포된 URL(`https://<GitHub아이디>.github.io/<저장소명>/`)로 접속합니다.
4. **(Google 드라이브 연동 시)** Google Cloud Console에서 OAuth 2.0 웹 클라이언트 ID를 발급받고:
   - **승인된 JavaScript 원본**에 `https://<GitHub아이디>.github.io` 등록
   - `app.js` 상단 `PWA_CONFIG.GOOGLE_CLIENT_ID`에 발급받은 클라이언트 ID 입력 후 커밋
5. **iPad 설치:** Safari로 배포 URL 접속 → 공유 버튼 → **홈 화면에 추가**
   **PC / Android 설치:** Chrome 주소창 우측 설치 아이콘 또는 상단 **[앱 설치]** 버튼 클릭
