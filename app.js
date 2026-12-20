/* 4자 AI 비서실 — 프론트엔드 앱
 * ---------------------------------------------------------------------------
 * - 빌드 도구 없이 동작하는 순수 정적 사이트 (GitHub Pages 호스팅)
 * - 모든 외부 텍스트는 textContent / createTextNode 로만 그립니다. (innerHTML 미사용)
 * - 릴레이 서버 주소와 공유 키는 이 브라우저의 localStorage 에만 저장합니다.
 */
(function () {
  'use strict';

  const CONFIG = window.AI_OFFICE_CONFIG || {};
  const STORAGE_KEYS = {
    relayUrl: 'aiOffice.relayUrl',
    sharedKey: 'aiOffice.sharedKey',
  };
  const POLL_INTERVAL_MS =
    Number.isFinite(Number(CONFIG.pollIntervalMs)) && Number(CONFIG.pollIntervalMs) > 0
      ? Math.max(2000, Number(CONFIG.pollIntervalMs))
      : 5000;
  const REQUEST_TIMEOUT_MS = 20000;
  const SEND_TIMEOUT_MS = 30000;
  // 제미나이·ChatGPT는 서버가 바로 호출해 응답하므로 더 길게 기다립니다.
  const IMMEDIATE_TIMEOUT_MS = 90000;

  const NAMES = {
    user: '나',
    pickle: '피클',
    muse: '메타 뮤즈',
    gemini: '제미나이',
    chatgpt: 'ChatGPT',
    system: '안내',
  };
  const SHORT = { user: '나', pickle: '피', muse: '뮤', gemini: '제', chatgpt: 'GPT' };
  const TARGET_LABEL = { muse: '메타 뮤즈', pickle: '피클', gemini: '제미나이', chatgpt: 'ChatGPT' };
  const STATUS_LABEL = {
    unconfigured: '설정 필요',
    connecting: '연결 확인 중',
    online: '연결됨',
    auth: '인증 필요',
    offline: '오프라인',
    server_error: '서버 설정 오류',
  };

  const ui = {
    relayUrl: '',
    sharedKey: '',
    connection: 'unconfigured',
    lastErrorMessage: '',
    messages: [],
    activeMeeting: null,
    pendingTasks: [],
    agentStatuses: null,
    serverConfig: null,
    mode: 'direct',
    target: 'muse',
    turns: 4,
    sending: false,
    polling: false,
    lastSignature: '',
    seenMeetingId: null,
    seenMeetingStatus: null,
    confirmAction: null,
    toastTimer: null,
    bannerAction: null,
  };

  const els = {};

  // -------------------------------------------------------------------------
  // 작은 도우미
  // -------------------------------------------------------------------------
  class ApiError extends Error {
    constructor(code, status, message, data) {
      super(message || '요청을 처리하지 못했어요.');
      this.name = 'ApiError';
      this.code = code;
      this.status = status;
      this.data = data || null;
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatTime(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    return sameDay ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  function timestampForFile() {
    const d = new Date();
    return (
      `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}` +
      `-${pad2(d.getHours())}${pad2(d.getMinutes())}`
    );
  }

  function isConfigured() {
    return Boolean(ui.relayUrl && ui.sharedKey);
  }

  function normalizeRelayUrl(raw) {
    let value = String(raw || '').trim();
    if (!value) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
    let parsed;
    try {
      parsed = new URL(value);
    } catch (_err) {
      throw new Error('릴레이 서버 주소 형식이 올바르지 않아요. 예: https://ai-office-relay.onrender.com');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('릴레이 서버 주소는 https:// 로 시작해야 해요.');
    }
    return parsed.href.replace(/\/+$/, '');
  }

  // -------------------------------------------------------------------------
  // 설정 (localStorage)
  // -------------------------------------------------------------------------
  function loadSettings() {
    let storedUrl = '';
    let storedKey = '';
    try {
      storedUrl = localStorage.getItem(STORAGE_KEYS.relayUrl) || '';
      storedKey = localStorage.getItem(STORAGE_KEYS.sharedKey) || '';
    } catch (_err) {
      // 저장소 접근이 막힌 환경(시크릿 모드 등)에서도 동작하도록 무시
    }
    const fallbackUrl = typeof CONFIG.relayUrl === 'string' ? CONFIG.relayUrl : '';
    try {
      ui.relayUrl = normalizeRelayUrl(storedUrl || fallbackUrl);
    } catch (_err) {
      ui.relayUrl = '';
    }
    ui.sharedKey = String(storedKey || '').trim();
  }

  function persistSettings(relayUrl, sharedKey) {
    try {
      localStorage.setItem(STORAGE_KEYS.relayUrl, relayUrl);
      localStorage.setItem(STORAGE_KEYS.sharedKey, sharedKey);
    } catch (_err) {
      // 저장 실패해도 현재 세션에서는 값이 유지됩니다.
    }
  }

  // -------------------------------------------------------------------------
  // API 호출
  // -------------------------------------------------------------------------
  async function apiFetch(path, options) {
    const opts = options || {};
    const method = opts.method || 'GET';
    const timeoutMs = opts.timeoutMs || REQUEST_TIMEOUT_MS;
    if (!ui.relayUrl) {
      throw new ApiError('NO_CONFIG', 0, '릴레이 서버 주소가 설정되지 않았어요.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = { Accept: 'application/json, text/markdown, text/plain' };
    if (opts.auth !== false) headers.Authorization = `Bearer ${ui.sharedKey}`;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    let response;
    try {
      response = await fetch(ui.relayUrl + path, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') {
        throw new ApiError(
          'TIMEOUT',
          0,
          '서버 응답이 늦어지고 있어요. Render 무료 서버가 잠들었다 깨어나는 중일 수 있어요.',
        );
      }
      throw new ApiError('NETWORK', 0, '릴레이 서버에 연결할 수 없어요.');
    }
    clearTimeout(timer);

    let text = '';
    try {
      text = await response.text();
    } catch (_err) {
      text = '';
    }
    const contentType = response.headers.get('content-type') || '';
    let data = null;
    if (contentType.includes('application/json')) {
      try {
        data = text ? JSON.parse(text) : null;
      } catch (_err) {
        data = null;
      }
    }

    if (!response.ok) {
      const message =
        (data && (data.error || data.message)) || `요청에 실패했어요. (HTTP ${response.status})`;
      throw new ApiError('HTTP', response.status, message, data);
    }
    return { status: response.status, data, text, contentType };
  }

  // -------------------------------------------------------------------------
  // 상태 새로고침
  // -------------------------------------------------------------------------
  let refreshInFlight = null;
  let refreshQueued = false;

  function refreshState() {
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
      if (refreshQueued) {
        refreshQueued = false;
        setTimeout(() => {
          refreshState();
        }, 60);
      }
    });
    return refreshInFlight;
  }

  async function doRefresh() {
    if (!isConfigured()) {
      ui.connection = 'unconfigured';
      ui.lastRenderSignature = '';
      renderAll();
      return;
    }
    if (ui.connection === 'unconfigured' || ui.connection === 'connecting') {
      ui.connection = 'connecting';
      renderStatus();
    }
    try {
      const res = await apiFetch('/api/state', { timeoutMs: REQUEST_TIMEOUT_MS });
      ui.connection = 'online';
      ui.lastErrorMessage = '';
      applyState(res.data || {});
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        ui.connection = 'auth';
        ui.lastErrorMessage = err.message;
      } else if (err instanceof ApiError && (err.status === 500 || err.status === 400)) {
        ui.connection = 'server_error';
        ui.lastErrorMessage = err.message;
      } else {
        ui.connection = 'offline';
        ui.lastErrorMessage = err && err.message ? err.message : '연결에 실패했어요.';
      }
      ui.lastRenderSignature = '';
      renderStatus();
      renderBanner();
      renderEmptyState();
    }
  }

  function applyState(data) {
    ui.messages = Array.isArray(data.messages) ? data.messages : [];
    ui.activeMeeting = data.activeMeeting || null;
    ui.pendingTasks = Array.isArray(data.pendingTasks) ? data.pendingTasks : [];
    ui.agentStatuses = data.agentStatuses || null;
    ui.serverConfig = data.config || null;

    const meeting = ui.activeMeeting;
    if (meeting) {
      if (ui.seenMeetingId === meeting.id && ui.seenMeetingStatus === 'active' && meeting.status === 'completed') {
        showToast('4자 자동 회의가 완료되었어요! 🎉');
      }
      ui.seenMeetingId = meeting.id;
      ui.seenMeetingStatus = meeting.status;
    }

    renderAll();
  }

  // -------------------------------------------------------------------------
  // 렌더링
  // -------------------------------------------------------------------------
  function renderAll() {
    renderStatus();
    renderBanner();
    renderMeetingBar();
    renderEmptyState();
    renderMessages();
    updateComposer();
  }

  function renderStatus() {
    els.statusBadge.dataset.state = ui.connection;
    els.statusText.textContent = STATUS_LABEL[ui.connection] || '알 수 없음';
  }

  function renderBanner() {
    const conn = ui.connection;
    let text = '';
    let actionLabel = '';
    let actionFn = null;
    let kind = 'info';

    if (conn === 'auth') {
      kind = 'auth';
      text = '공유 키가 서버와 맞지 않아요. 설정에서 RELAY_SHARED_KEY 값을 다시 확인해 주세요.';
      actionLabel = '설정 열기';
      actionFn = openSettings;
    } else if (conn === 'server_error') {
      kind = 'server_error';
      text = `릴레이 서버에 설정 문제가 있어요: ${ui.lastErrorMessage || '환경변수를 확인해 주세요.'}`;
      actionLabel = '다시 시도';
      actionFn = () => refreshState();
    } else if (conn === 'offline') {
      kind = 'offline';
      text = '릴레이 서버에 연결할 수 없어요. Render 무료 서버가 잠들었다면 깨어나는 데 1분 정도 걸릴 수 있어요. 자동으로 다시 연결을 시도할게요.';
      actionLabel = '지금 다시 시도';
      actionFn = () => refreshState();
    }

    if (!text) {
      els.banner.hidden = true;
      els.bannerAction.hidden = true;
      ui.bannerAction = null;
      return;
    }

    els.banner.hidden = false;
    els.banner.dataset.kind = kind;
    els.bannerText.textContent = text;
    ui.bannerAction = actionFn;
    if (actionLabel) {
      els.bannerAction.hidden = false;
      els.bannerAction.textContent = actionLabel;
    } else {
      els.bannerAction.hidden = true;
    }
  }

  function renderMeetingBar() {
    const meeting = ui.activeMeeting;
    if (!meeting) {
      els.meetingBar.hidden = true;
      return;
    }
    els.meetingBar.hidden = false;
    els.meetingBar.dataset.status = meeting.status;

    const total = Number(meeting.totalTurns) || 0;
    const done = Number(meeting.completedTurns) || 0;
    const current = Number(meeting.currentTurn) || 0;
    let title = '4자 자동 회의';
    let progress = '';
    let fill = 0;

    if (meeting.status === 'active') {
      title = '4자 자동 회의 진행 중';
      const awaitingName = TARGET_LABEL[meeting.awaiting] || meeting.awaiting || '다음 차례';
      const auto = meeting.awaiting === 'gemini' || meeting.awaiting === 'chatgpt';
      const suffix = auto ? ' 차례 (자동 응답 중)' : ' 차례';
      progress = `${current} / ${total}턴 · ${awaitingName}${suffix}`;
      fill = total > 0 ? Math.round((done / total) * 100) : 0;
      els.stopMeetingBtn.hidden = false;
    } else if (meeting.status === 'completed') {
      title = '4자 자동 회의 완료';
      progress = `${total} / ${total}턴을 모두 마쳤어요 · 주제: ${meeting.topic || ''}`;
      fill = 100;
      els.stopMeetingBtn.hidden = true;
    } else {
      title = '4자 자동 회의 중지됨';
      progress = `${done} / ${total}턴까지 진행했어요`;
      fill = total > 0 ? Math.round((done / total) * 100) : 0;
      els.stopMeetingBtn.hidden = true;
    }

    els.meetingTitle.textContent = title;
    els.meetingProgress.textContent = progress;
    els.meetingProgressFill.style.width = `${Math.max(0, Math.min(100, fill))}%`;
  }

  function renderEmptyState() {
    const hasMessages = ui.messages.length > 0 || ui.sending;
    const configured = isConfigured();
    const showState = !hasMessages && (!configured || ui.connection === 'online');
    els.emptyState.hidden = !showState;
    if (!showState) return;
    els.emptyUnconfigured.hidden = configured;
    els.emptyReady.hidden = !configured;
  }

  function buildAvatar(sender) {
    return el('div', `avatar avatar-${sender}`, SHORT[sender] || '?');
  }

  function buildMessageNode(msg) {
    if (msg.sender === 'system') {
      return el('div', 'system-note', msg.text);
    }
    const row = el('div', `msg msg-${msg.sender}`);
    row.appendChild(buildAvatar(msg.sender));

    const body = el('div', 'msg-body');
    const meta = el('div', 'msg-meta');
    meta.appendChild(el('strong', '', NAMES[msg.sender] || msg.sender));

    // 태그 (회의 턴 / 지시 대상)
    if (msg.mode === 'roundtable' && msg.sender === 'user' && msg.totalTurns) {
      meta.appendChild(el('span', 'msg-tag', `4자 회의 시작 · ${msg.totalTurns}턴`));
    } else if (msg.mode === 'roundtable' && typeof msg.turn === 'number') {
      meta.appendChild(
        el('span', 'msg-tag', `${msg.turn}/${msg.totalTurns || '?'}턴`),
      );
    } else if (msg.mode === 'direct' && msg.sender === 'user' && msg.target) {
      meta.appendChild(el('span', 'msg-tag', `→ ${TARGET_LABEL[msg.target] || msg.target}`));
    }

    meta.appendChild(el('span', '', formatTime(msg.ts)));
    body.appendChild(meta);

    const bubble = el('div', 'bubble', msg.text);
    body.appendChild(bubble);
    row.appendChild(body);
    return row;
  }

  function buildTypingRow(sender) {
    const row = el('div', 'typing-row');
    row.appendChild(buildAvatar(sender));
    const bubble = el('div', 'typing-bubble');
    const label =
      sender === 'gemini'
        ? '제미나이 생각 중…'
        : sender === 'chatgpt'
          ? 'ChatGPT 생각 중…'
          : `${NAMES[sender] || sender} 응답 대기 중…`;
    bubble.appendChild(el('span', '', label));
    const dots = el('span', 'dots');
    dots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i += 1) dots.appendChild(el('i'));
    bubble.appendChild(dots);
    row.appendChild(bubble);
    return row;
  }

  function typingAgents() {
    const set = new Set();
    for (const task of ui.pendingTasks) {
      if (task && task.agent) set.add(task.agent);
    }
    if (ui.sending) {
      set.add(ui.mode === 'roundtable' ? 'muse' : ui.target);
    }
    return Array.from(set).filter(
      (a) => a === 'pickle' || a === 'muse' || a === 'gemini' || a === 'chatgpt',
    );
  }

  function renderMessages(forceScroll) {
    const typing = typingAgents();
    const meeting = ui.activeMeeting;
    const signature = JSON.stringify([
      ui.messages.length,
      ui.messages.length ? ui.messages[ui.messages.length - 1].id : '',
      meeting ? meeting.id : '',
      meeting ? meeting.status : '',
      meeting ? meeting.currentTurn : 0,
      meeting ? meeting.completedTurns : 0,
      meeting ? meeting.awaiting : '',
      typing.join(','),
    ]);
    if (signature === ui.lastSignature) return;
    ui.lastSignature = signature;

    const chat = els.chat;
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 140;

    const fragment = document.createDocumentFragment();
    for (const msg of ui.messages) {
      fragment.appendChild(buildMessageNode(msg));
    }
    for (const agent of typing) {
      fragment.appendChild(buildTypingRow(agent));
    }

    els.messages.replaceChildren(fragment);

    if (nearBottom || forceScroll) {
      requestAnimationFrame(() => {
        chat.scrollTop = chat.scrollHeight;
      });
    }
  }

  function updateComposer() {
    const busy = ui.sending;
    const activeMeeting = ui.activeMeeting && ui.activeMeeting.status === 'active';
    const roundtableBlocked = ui.mode === 'roundtable' && activeMeeting;

    els.modeDirectBtn.classList.toggle('is-active', ui.mode === 'direct');
    els.modeRoundBtn.classList.toggle('is-active', ui.mode === 'roundtable');
    els.modeDirectBtn.setAttribute('aria-selected', String(ui.mode === 'direct'));
    els.modeRoundBtn.setAttribute('aria-selected', String(ui.mode === 'roundtable'));
    els.directOptions.hidden = ui.mode !== 'direct';
    els.roundtableOptions.hidden = ui.mode !== 'roundtable';

    for (const chip of els.directOptions.querySelectorAll('[data-target]')) {
      chip.classList.toggle('is-active', chip.dataset.target === ui.target);
    }
    for (const chip of els.roundtableOptions.querySelectorAll('[data-turns]')) {
      chip.classList.toggle('is-active', Number(chip.dataset.turns) === ui.turns);
      chip.disabled = activeMeeting && ui.mode === 'roundtable';
    }

    if (ui.mode === 'direct') {
      const immediate = ui.target === 'gemini' || ui.target === 'chatgpt';
      els.messageInput.placeholder = immediate
        ? `${TARGET_LABEL[ui.target]}에게 바로 물어보세요`
        : `${TARGET_LABEL[ui.target]}에게 지시할 내용을 입력하세요`;
    } else {
      els.messageInput.placeholder = '4자 자동 회의 안건을 입력하세요';
    }

    els.sendBtn.disabled = busy || !isConfigured() || roundtableBlocked;
    els.sendLabel.textContent = busy ? '보내는 중' : '보내기';

    let hint = '';
    if (busy) {
      hint =
        ui.mode === 'direct' && (ui.target === 'gemini' || ui.target === 'chatgpt')
          ? `${TARGET_LABEL[ui.target]} 답변을 기다리는 중이에요…`
          : '보내는 중이에요…';
    } else if (!isConfigured()) {
      hint = '오른쪽 위 설정(⚙)에서 릴레이 서버 주소와 공유 키를 입력해 주세요.';
    } else if (ui.mode === 'direct') {
      if (ui.target === 'gemini' || ui.target === 'chatgpt') {
        hint = `${TARGET_LABEL[ui.target]}가 바로 답해요. (같은 방의 최근 대화를 함께 읽어요)`;
      } else {
        hint = `${TARGET_LABEL[ui.target]}에게 1:1로 지시해요. ${TARGET_LABEL[ui.target]}가 확인하면 답장이 올라와요.`;
      }
    } else if (roundtableBlocked) {
      hint = '이미 진행 중인 회의가 있어요. 완료되거나 중지된 뒤 새 회의를 시작할 수 있어요.';
    } else {
      hint = `${ui.turns}턴 자동 회의 · 순서: 메타 뮤즈 → 피클 → 제미나이 → ChatGPT${ui.turns > 4 ? ' → 반복' : ''}`;
    }
    els.composerHint.textContent = hint;
    els.composerHint.classList.toggle('is-busy', busy);
  }

  function showToast(text, kind) {
    const toast = els.toast;
    toast.textContent = text;
    toast.dataset.kind = kind || 'info';
    toast.hidden = false;
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 3600);
  }

  // -------------------------------------------------------------------------
  // 사용자 동작
  // -------------------------------------------------------------------------
  function autoResizeInput() {
    const input = els.messageInput;
    input.style.height = 'auto';
    const next = Math.min(Math.max(input.scrollHeight, 44), 160);
    input.style.height = `${next}px`;
  }

  function setMode(mode) {
    ui.mode = mode === 'roundtable' ? 'roundtable' : 'direct';
    updateComposer();
  }

  function setTarget(target) {
    if (!TARGET_LABEL[target]) return;
    ui.target = target;
    updateComposer();
    els.messageInput.focus();
  }

  function setTurns(turns) {
    const n = Number(turns);
    if (![3, 4, 6, 8, 9, 12].includes(n)) return;
    ui.turns = n;
    updateComposer();
    els.messageInput.focus();
  }

  async function handleSend() {
    if (ui.sending) return;
    const text = els.messageInput.value.trim();
    if (!text) {
      els.messageInput.focus();
      return;
    }
    if (!isConfigured()) {
      showToast('먼저 설정에서 릴레이 서버 주소와 공유 키를 입력해 주세요.', 'error');
      openSettings();
      return;
    }
    if (ui.mode === 'roundtable' && ui.activeMeeting && ui.activeMeeting.status === 'active') {
      showToast('이미 진행 중인 회의가 있어요. 먼저 회의를 중지하거나 완료를 기다려 주세요.', 'error');
      return;
    }

    const isImmediateDirect =
      ui.mode === 'direct' && (ui.target === 'gemini' || ui.target === 'chatgpt');
    ui.sending = true;
    ui.lastRenderSignature = '';
    updateComposer();
    renderEmptyState();
    renderMessages(true);

    try {
      if (ui.mode === 'direct') {
        const res = await apiFetch('/api/messages', {
          method: 'POST',
          body: { sender: 'user', text, mode: 'direct', target: ui.target },
          timeoutMs: isImmediateDirect ? IMMEDIATE_TIMEOUT_MS : SEND_TIMEOUT_MS,
        });
        els.messageInput.value = '';
        autoResizeInput();
        if (res.data && res.data.geminiError) {
          showToast(`제미나이 응답을 받지 못했어요: ${res.data.geminiError}`, 'error');
        }
        if (res.data && res.data.chatgptError) {
          showToast(`ChatGPT 응답을 받지 못했어요: ${res.data.chatgptError}`, 'error');
        }
      } else {
        await apiFetch('/api/messages', {
          method: 'POST',
          body: { sender: 'user', text, mode: 'roundtable', turns: ui.turns },
          timeoutMs: SEND_TIMEOUT_MS,
        });
        els.messageInput.value = '';
        autoResizeInput();
        showToast(`4자 자동 회의를 시작했어요. (${ui.turns}턴)`);
      }
    } catch (err) {
      const message = err && err.message ? err.message : '메시지를 보내지 못했어요.';
      showToast(message, 'error');
      if (err instanceof ApiError && err.status === 401) {
        ui.connection = 'auth';
        renderStatus();
        renderBanner();
      }
    } finally {
      ui.sending = false;
      ui.lastRenderSignature = '';
      updateComposer();
      renderEmptyState();
      await refreshState();
      renderMessages(true);
      updateComposer();
    }
  }

  function openConfirm(options) {
    const opts = options || {};
    ui.confirmAction = opts.onConfirm || null;
    els.confirmTitle.textContent = opts.title || '확인';
    els.confirmText.textContent = opts.text || '';
    els.confirmOkBtn.textContent = opts.okLabel || '확인';
    els.confirmOkBtn.classList.toggle('btn-danger', opts.danger !== false);
    els.confirmOkBtn.classList.toggle('btn-primary', opts.danger === false);
    if (typeof els.confirmDialog.showModal === 'function') {
      els.confirmDialog.showModal();
    } else {
      els.confirmDialog.setAttribute('open', '');
    }
  }

  function closeConfirm() {
    if (typeof els.confirmDialog.close === 'function') {
      els.confirmDialog.close();
    } else {
      els.confirmDialog.removeAttribute('open');
    }
  }

  function requestStopMeeting() {
    const meeting = ui.activeMeeting;
    if (!meeting || meeting.status !== 'active') return;
    openConfirm({
      title: '회의를 중지할까요?',
      text: '진행 중인 4자 자동 회의를 멈추고, 대기 중인 다음 차례를 취소해요.',
      okLabel: '회의 중지',
      danger: true,
      onConfirm: async () => {
        try {
          await apiFetch(`/api/meetings/${encodeURIComponent(meeting.id)}/stop`, {
            method: 'POST',
            body: {},
            timeoutMs: SEND_TIMEOUT_MS,
          });
          showToast('4자 자동 회의를 중지했어요.');
        } catch (err) {
          showToast(err && err.message ? err.message : '회의를 중지하지 못했어요.', 'error');
        }
        await refreshState();
      },
    });
  }

  function requestClearAll() {
    openConfirm({
      title: '대화를 모두 지울까요?',
      text: '방의 모든 메시지, 회의 기록, 대기 작업이 서버에서 지워져요. 되돌릴 수 없어요.',
      okLabel: '모두 지우기',
      danger: true,
      onConfirm: async () => {
        try {
          await apiFetch('/api/messages', { method: 'DELETE', timeoutMs: SEND_TIMEOUT_MS });
          ui.seenMeetingId = null;
          ui.seenMeetingStatus = null;
          ui.lastRenderSignature = '';
          showToast('방을 비웠어요.');
        } catch (err) {
          showToast(err && err.message ? err.message : '대화를 지우지 못했어요.', 'error');
        }
        await refreshState();
      },
    });
  }

  async function fetchMarkdown() {
    if (!isConfigured()) {
      showToast('먼저 설정에서 릴레이 서버 주소와 공유 키를 입력해 주세요.', 'error');
      openSettings();
      return null;
    }
    try {
      const res = await apiFetch('/api/export', { timeoutMs: SEND_TIMEOUT_MS });
      return res.text || '';
    } catch (err) {
      showToast(err && err.message ? err.message : '내보내기에 실패했어요.', 'error');
      return null;
    }
  }

  async function handleCopy() {
    const text = await fetchMarkdown();
    if (text === null) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('대화 내용을 마크다운으로 복사했어요.');
    } catch (_err) {
      showToast('복사에 실패했어요. .md 내보내기를 이용해 주세요.', 'error');
    }
  }

  async function handleExport() {
    const text = await fetchMarkdown();
    if (text === null) return;
    const filename = `ai-office-transcript-${timestampForFile()}.md`;
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(`${filename} 파일로 내보냈어요.`);
  }

  // -------------------------------------------------------------------------
  // 설정 모달
  // -------------------------------------------------------------------------
  function openSettings() {
    els.relayUrlInput.value = ui.relayUrl || (typeof CONFIG.relayUrl === 'string' ? CONFIG.relayUrl : '');
    els.sharedKeyInput.value = ui.sharedKey;
    els.sharedKeyInput.type = 'password';
    els.toggleKeyBtn.textContent = '보기';
    els.settingsError.hidden = true;
    els.settingsError.textContent = '';
    if (typeof els.settingsDialog.showModal === 'function') {
      els.settingsDialog.showModal();
    } else {
      els.settingsDialog.setAttribute('open', '');
    }
    setTimeout(() => els.relayUrlInput.focus(), 30);
  }

  function closeSettings() {
    if (typeof els.settingsDialog.close === 'function') {
      els.settingsDialog.close();
    } else {
      els.settingsDialog.removeAttribute('open');
    }
  }

  function handleSettingsSubmit(event) {
    event.preventDefault();
    els.settingsError.hidden = true;
    let relayUrl = '';
    try {
      relayUrl = normalizeRelayUrl(els.relayUrlInput.value);
    } catch (err) {
      els.settingsError.textContent = err.message;
      els.settingsError.hidden = false;
      return;
    }
    const sharedKey = els.sharedKeyInput.value.trim();
    if (!relayUrl) {
      els.settingsError.textContent = '릴레이 서버 주소를 입력해 주세요. 예: https://ai-office-relay.onrender.com';
      els.settingsError.hidden = false;
      return;
    }
    if (!sharedKey) {
      els.settingsError.textContent = '공유 키(RELAY_SHARED_KEY)를 입력해 주세요.';
      els.settingsError.hidden = false;
      return;
    }
    ui.relayUrl = relayUrl;
    ui.sharedKey = sharedKey;
    persistSettings(relayUrl, sharedKey);
    closeSettings();
    ui.connection = 'connecting';
    ui.lastRenderSignature = '';
    renderStatus();
    updateComposer();
    showToast('설정을 저장했어요. 서버에 연결하는 중…');
    refreshState();
  }

  function toggleKeyVisibility() {
    const input = els.sharedKeyInput;
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    els.toggleKeyBtn.textContent = showing ? '보기' : '숨기기';
  }

  // -------------------------------------------------------------------------
  // 이벤트 연결
  // -------------------------------------------------------------------------
  function cacheElements() {
    const ids = [
      'statusBadge', 'statusText', 'copyBtn', 'exportBtn', 'settingsBtn', 'clearBtn',
      'banner', 'bannerText', 'bannerAction', 'meetingBar', 'meetingTitle', 'meetingProgress',
      'meetingProgressFill', 'stopMeetingBtn', 'chat', 'emptyState', 'emptyUnconfigured',
      'emptyReady', 'emptySettingsBtn', 'suggestions', 'messages', 'modeDirectBtn',
      'modeRoundBtn', 'directOptions', 'roundtableOptions', 'messageInput', 'sendBtn',
      'sendLabel', 'composerHint', 'settingsDialog', 'settingsForm', 'relayUrlInput',
      'sharedKeyInput', 'toggleKeyBtn', 'settingsError', 'settingsCancelBtn', 'settingsSaveBtn',
      'confirmDialog', 'confirmTitle', 'confirmText', 'confirmCancelBtn', 'confirmOkBtn',
      'toast',
    ];
    for (const id of ids) els[id] = $(id);
  }

  function bindEvents() {
    els.copyBtn.addEventListener('click', handleCopy);
    els.exportBtn.addEventListener('click', handleExport);
    els.settingsBtn.addEventListener('click', openSettings);
    els.clearBtn.addEventListener('click', requestClearAll);
    els.emptySettingsBtn.addEventListener('click', openSettings);
    els.stopMeetingBtn.addEventListener('click', requestStopMeeting);

    els.bannerAction.addEventListener('click', () => {
      if (typeof ui.bannerAction === 'function') ui.bannerAction();
    });

    els.modeDirectBtn.addEventListener('click', () => setMode('direct'));
    els.modeRoundBtn.addEventListener('click', () => setMode('roundtable'));

    els.directOptions.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-target]');
      if (btn) setTarget(btn.dataset.target);
    });
    els.roundtableOptions.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-turns]');
      if (btn) setTurns(btn.dataset.turns);
    });

    for (const btn of els.suggestions.querySelectorAll('.suggestion')) {
      btn.addEventListener('click', () => {
        els.messageInput.value = btn.textContent || '';
        autoResizeInput();
        els.messageInput.focus();
      });
    }

    els.sendBtn.addEventListener('click', handleSend);
    els.messageInput.addEventListener('input', () => {
      autoResizeInput();
      updateComposer();
    });
    els.messageInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        if (event.isComposing || event.keyCode === 229) return; // 한글 IME 조합 중에는 전송하지 않음
        event.preventDefault();
        handleSend();
      }
    });

    els.settingsForm.addEventListener('submit', handleSettingsSubmit);
    els.settingsCancelBtn.addEventListener('click', closeSettings);
    els.toggleKeyBtn.addEventListener('click', toggleKeyVisibility);
    els.settingsDialog.addEventListener('click', (event) => {
      if (event.target === els.settingsDialog) closeSettings();
    });

    els.confirmCancelBtn.addEventListener('click', () => {
      ui.confirmAction = null;
      closeConfirm();
    });
    els.confirmOkBtn.addEventListener('click', () => {
      const action = ui.confirmAction;
      ui.confirmAction = null;
      closeConfirm();
      if (typeof action === 'function') action();
    });
    els.confirmDialog.addEventListener('click', (event) => {
      if (event.target === els.confirmDialog) {
        ui.confirmAction = null;
        closeConfirm();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isConfigured()) refreshState();
    });
    window.addEventListener('online', () => {
      if (isConfigured()) refreshState();
    });
  }

  function startPolling() {
    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!isConfigured()) return;
      if (refreshInFlight) return;
      refreshState();
    }, POLL_INTERVAL_MS);
  }

  function init() {
    cacheElements();
    loadSettings();
    bindEvents();
    autoResizeInput();
    if (isConfigured()) {
      ui.connection = 'connecting';
      renderAll();
      refreshState();
    } else {
      ui.connection = 'unconfigured';
      renderAll();
    }
    startPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
