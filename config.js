/* 3자 AI 비서실 — 기본 설정
 * ---------------------------------------------------------------------------
 * ⚠️ 이 저장소는 공개(public)입니다. API 키·공유 키 같은 비밀값은 절대 여기에 적지 마세요.
 *    비밀값은 앱의 '설정' 화면에서 입력하면 이 브라우저(localStorage)에만 저장됩니다.
 *
 * relayUrl: Render에 배포한 ai-office-relay 주소를 적어 두면
 *           방문자가 주소를 따로 입력하지 않아도 돼요. (예: "https://ai-office-relay.onrender.com")
 *           비워 두면 설정 화면에서 입력한 주소를 사용합니다.
 */
window.AI_OFFICE_CONFIG = {
  relayUrl: "",
  pollIntervalMs: 5000
};
