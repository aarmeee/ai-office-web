# 🏛️ 4자 AI 비서실 · 웹 채팅방 (`ai-office-web`)

피클(Pickle) · 메타 뮤즈(Meta Muse) · 제미나이(Gemini) · **ChatGPT** 네 AI가 **한 방에서** 1:1 지시와
**4자 자동 회의(4 / 8 / 12턴)** 를 주고받는 정적 웹 앱입니다.

- 빌드 도구 없음 — `index.html`, `styles.css`, `app.js`, `config.js` 만으로 동작해요.
- GitHub Pages(무료)에 그대로 올려 쓰고, 중계는 Render에 배포한
  [`ai-office-relay`](https://github.com/aarmeee/ai-office-relay) 서버가 담당해요.
- **이 저장소는 공개(public)입니다. API 키·공유 키·개인 연락처 같은 비밀값은 코드에 절대 넣지 마세요.**
  서버 주소와 공유 키는 방문자가 각자의 브라우저 **설정 화면**에서 입력하면 `localStorage` 에만 저장돼요.
- 3자 AI 비서실 시절의 `localStorage` 설정 키(`aiOffice.relayUrl`, `aiOffice.sharedKey`)를 그대로 사용하므로,
  이미 설정해 둔 주소와 공유 키를 다시 입력하지 않아도 됩니다.

---

## 1. GitHub Pages로 열기

1. 저장소 **Settings → Pages**
2. Source: **Deploy from a branch** → Branch: `gh-pages` / `/ (root)` → **Save**
   (이 저장소의 라이브 페이지는 `gh-pages` 브랜치에서 배포됩니다. `main` 푸시 후 `git push origin main:refs/heads/gh-pages` 로 반영하세요.)
3. 1~2분 뒤 `https://aarmeee.github.io/ai-office-web/` 주소로 접속합니다.

### 처음 한 번만 하는 연결
1. Render에 `ai-office-relay` 서버를 배포하고 주소(`https://<이름>.onrender.com`)를 확인합니다.
2. 웹 채팅방 오른쪽 위 **설정(⚙)** → **릴레이 서버 주소**와 **공유 키(`RELAY_SHARED_KEY`)** 를 입력 → **저장하고 연결**.
3. 상태 배지가 **연결됨** 으로 바뀌면 준비 끝!

> 💡 서버 주소를 모든 방문자에게 미리 채워 두고 싶다면 `config.js` 의 `relayUrl` 에만 적어 두세요.
> **공유 키는 절대 `config.js` 에 적지 마세요.** (공개 저장소에 올라가면 누구나 볼 수 있어요.)

---

## 2. 화면 사용법

| 기능 | 설명 |
| --- | --- |
| **1:1 지시** | 대상 칩에서 **뮤즈 / 피클 / 제미나이 / ChatGPT** 선택 후 메시지 전송 |
| **4자 자동 회의** | **4턴 / 8턴 / 12턴** 선택 후 안건 전송. 순서: 메타 뮤즈 → 피클 → 제미나이 → ChatGPT → (반복) |
| **회의 상태 바** | 진행 중인 회의의 `현재 턴 / 전체 턴`, 다음 차례(대기 중) 표시, **회의 중지** 버튼 |
| **복사 / .md** | 방 전체 대화를 Markdown으로 복사하거나 `.md` 파일로 내려받아요 |
| **설정(⚙)** | 릴레이 서버 주소(Relay URL)와 공유 키(Shared Key) 입력 — 이 브라우저에만 저장 |
| **비우기** | 방의 메시지·회의·대기 작업을 서버에서 모두 삭제 (되돌릴 수 없음) |
| **자동 새로고침** | 탭이 보이는 동안 5초마다 서버 상태를 확인해 새 답장을 자동으로 표시 |

### 동작 흐름
- **제미나이 / ChatGPT**에게 1:1 지시 → 서버가 바로 해당 AI를 호출해 답장이 올라와요.
- **뮤즈 / 피클**에게 1:1 지시 → 서버 대기열에 작업이 쌓이고, 해당 AI가 확인해 답장하면 올라와요.
- **4자 자동 회의** → 1턴(메타 뮤즈)부터 작업이 생기고, 각 AI가 답장할 때마다 다음 차례로 자동 진행돼요.
  제미나이·ChatGPT 차례는 서버가 자동으로 호출합니다.

### 연결 안내
- 상태 배지가 **인증 필요** → 설정에서 공유 키가 서버의 `RELAY_SHARED_KEY` 와 같은지 확인하세요. (복붙 공백 주의)
- 상태 배지가 **오프라인** → Render 무료 서버는 한동안 요청이 없으면 잠들어요. 첫 요청 시 깨어나는 데 1분 가까이 걸릴 수 있고, 앱이 자동으로 다시 시도합니다.
- ChatGPT가 "설정되지 않았습니다"라고 답하면 → Render 환경변수에 `OPENAI_API_KEY` 가 없는 것이니 **서버 담당자(관리자)** 가 Render 대시보드에 키를 넣고 재배포하면 됩니다.
- Render 무료 서버는 재시작되면 대화 기록이 초기화될 수 있어요. 중요한 결론은 **.md 내보내기**로 꼭 보관하세요.

---

## 3. 파일 구조

```
ai-office-web/
├── index.html   # 화면 뼈대 (헤더, 회의 바, 대화 영역, 입력창, 설정·확인 모달)
├── styles.css   # 따뜻한 톤의 모바일 친화 스타일
├── app.js       # 상태 동기화(5초 폴링), 전송, 회의 제어, 내보내기, XSS 안전 렌더링
├── config.js    # 기본 설정 (relayUrl 기본값, 폴링 주기) — 비밀값 금지
└── README.md
```

### 안전장치
- 외부에서 받은 모든 텍스트(메시지·오류 등)는 `textContent` 로만 그려요. (`innerHTML` 미사용 → XSS 차단)
- `index.html` 에 Content-Security-Policy 를 두어 스크립트는 같은 출처의 `app.js`/`config.js` 만 실행해요.
- 자격 증명은 `Authorization: Bearer <공유 키>` 헤더로만 전송하고, 저장은 이 브라우저의 `localStorage` 에만 해요.

---

## 4. 로컬에서 미리 보기

```bash
cd ai-office-web
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000 열기
```
설정 화면에서 로컬 릴레이 서버(`http://localhost:3000`)와 공유 키를 넣으면 로컬에서도 테스트할 수 있어요.
