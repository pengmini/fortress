// main.js — 화면 전환, 입력, 네트워크, 게임 루프
import { Sim, TANK_TYPES, WEAPONS, DT, ITEMS, ITEM_KEYS } from './sim.js';
import { Renderer, drawTankShape, COLORS } from './render.js';
import { Net } from './net.js';
import { initAudio, sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const ITEM_ICONS = { double: '×2', amp: '↑', teleport: '⇄', heal: '+' };

const state = {
  mode: null, // 'host' | 'guest' | 'local'
  myIdx: 0,
  sim: null,
  info: null,
  snap: null,
  net: null,
  roomCode: null,
  opp: null,
  lastActive: -1,
  overShown: false,
  rematchAsked: false,
  input: { left: false, right: false, up: false, down: false, fire: false },
  acc: 0,
  last: performance.now(),
  gameMode: localStorage.getItem('td_mode') === 'noitems' ? 'noitems' : 'items',
};

const me = {
  name: localStorage.getItem('td_name') || '',
  tank: localStorage.getItem('td_tank') || 'thunder',
};
if (!TANK_TYPES[me.tank]) me.tank = 'thunder';

const renderer = new Renderer($('cv'));

/* ---------------- 공통 UI ---------------- */
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

function lobbyMsg(msg, ok = false) {
  $('lobbyMsg').textContent = msg;
  $('lobbyMsg').classList.toggle('ok', ok);
}

function tankLabel(type) {
  return TANK_TYPES[type] ? TANK_TYPES[type].name : type;
}

function escapeName(s) {
  return String(s || '').replace(/[<>&"']/g, '').slice(0, 10) || '플레이어';
}

/* ---------------- 로비 ---------------- */
function buildTankList() {
  const list = $('tankList');
  list.innerHTML = '';
  for (const [key, T] of Object.entries(TANK_TYPES)) {
    const card = document.createElement('button');
    card.className = 'tank-card' + (me.tank === key ? ' selected' : '');
    const cv = document.createElement('canvas');
    cv.width = 120;
    cv.height = 70;
    const c = cv.getContext('2d');
    c.scale(2, 2);
    drawTankShape(c, 30, 30, 0, 1, 35, COLORS[0], key, false);
    card.appendChild(cv);
    const W = WEAPONS[T.special];
    card.insertAdjacentHTML('beforeend',
      `<div class="tname">${T.name}</div><div class="tdesc">${T.desc}</div>` +
      `<div class="tstat">HP ${T.hp} · 연료 ${T.fuel}<br>${W.label} ×${T.uses}</div>`);
    card.onclick = () => {
      me.tank = key;
      localStorage.setItem('td_tank', key);
      list.querySelectorAll('.tank-card').forEach((el) => el.classList.remove('selected'));
      card.classList.add('selected');
    };
    list.appendChild(card);
  }
}

/* ---------------- 게임 모드 (아이템전 / 노템전) ---------------- */
function renderModeSegs() {
  for (const id of ['lobbyModeSeg', 'roomModeSeg']) {
    $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.gameMode));
  }
  $('roomModeSeg').classList.toggle('locked', state.mode === 'guest');
}
function setGameMode(mode, fromRoom) {
  if (fromRoom && state.mode !== 'host') return; // 참가자는 변경 불가
  state.gameMode = mode === 'noitems' ? 'noitems' : 'items';
  localStorage.setItem('td_mode', state.gameMode);
  renderModeSegs();
  if (state.mode === 'host' && state.net) state.net.send({ k: 'room', mode: state.gameMode });
}
$('lobbyModeSeg').querySelectorAll('button').forEach((b) => (b.onclick = () => setGameMode(b.dataset.mode, false)));
$('roomModeSeg').querySelectorAll('button').forEach((b) => (b.onclick = () => setGameMode(b.dataset.mode, true)));

function modeLabel(m) {
  return m === 'noitems' ? '노템전' : '아이템전';
}

function readName() {
  const v = $('nameInput').value.trim();
  me.name = escapeName(v || '플레이어' + Math.floor(Math.random() * 900 + 100));
  $('nameInput').value = me.name;
  localStorage.setItem('td_name', me.name);
}

function setLobbyBusy(b) {
  ['btnCreate', 'btnJoin', 'btnLocal'].forEach((id) => ($(id).disabled = b));
}

function peerErrorText(err) {
  switch (err && err.type) {
    case 'peer-unavailable': return '방을 찾을 수 없어요. 코드를 다시 확인해 주세요.';
    case 'timeout': return '연결 시간이 초과됐어요. 다시 시도해 주세요.';
    case 'network': return '네트워크 오류가 발생했어요.';
    case 'browser-incompatible': return '이 브라우저는 WebRTC를 지원하지 않아요.';
    case 'server-error': return '연결 서버에 문제가 있어요. 잠시 후 다시 시도해 주세요.';
    default: return '연결에 실패했어요. (' + ((err && (err.type || err.message)) || '알 수 없음') + ')';
  }
}

function newNet() {
  if (state.net) state.net.destroy();
  const net = new Net();
  state.net = net;
  net.on('open', () => {
    net.send({ k: 'hello', name: me.name, tank: me.tank });
    if (state.mode === 'host') net.send({ k: 'room', mode: state.gameMode });
  });
  net.on('data', onData);
  net.on('close', onDisconnect);
  return net;
}

$('btnCreate').onclick = async () => {
  initAudio();
  readName();
  lobbyMsg('방을 만드는 중...', true);
  setLobbyBusy(true);
  state.mode = 'host';
  state.myIdx = 0;
  state.opp = null;
  const net = newNet();
  try {
    const code = await net.host();
    state.roomCode = code;
    lobbyMsg('');
    showRoom();
  } catch (err) {
    lobbyMsg(peerErrorText(err));
    net.destroy();
    state.mode = null;
  }
  setLobbyBusy(false);
};

$('btnJoin').onclick = async () => {
  initAudio();
  readName();
  const code = $('codeInput').value.trim().toUpperCase();
  if (code.length !== 5) { lobbyMsg('5자리 방 코드를 입력해 주세요.'); return; }
  lobbyMsg('방에 접속하는 중...', true);
  setLobbyBusy(true);
  state.mode = 'guest';
  state.myIdx = 1;
  state.opp = null;
  state.roomCode = code;
  const net = newNet();
  try {
    await net.join(code);
    lobbyMsg('');
    showRoom();
  } catch (err) {
    lobbyMsg(peerErrorText(err));
    net.destroy();
    state.mode = null;
  }
  setLobbyBusy(false);
};
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnJoin').click(); });

$('btnLocal').onclick = () => {
  initAudio();
  readName();
  state.mode = 'local';
  state.myIdx = 0;
  hostStartGame();
};

/* ---------------- 대기실 ---------------- */
function showRoom() {
  $('roomCode').textContent = state.roomCode;
  updateRoom();
  show('room');
}

function updateRoom() {
  const isHost = state.mode === 'host';
  const host = isHost ? me : state.opp;
  const guest = isHost ? state.opp : me;
  $('slot0').textContent = host ? `${host.name} · ${tankLabel(host.tank)}` : '-';
  $('slot1').textContent = guest ? `${guest.name} · ${tankLabel(guest.tank)}` : '대기 중...';
  renderModeSegs();
  $('btnStart').style.display = isHost ? '' : 'none';
  $('btnStart').disabled = !(isHost && state.opp);
  const st = $('roomStatus');
  st.classList.add('ok');
  if (isHost) st.textContent = state.opp ? '상대가 들어왔어요! 게임을 시작하세요.' : '친구에게 방 코드를 알려주세요.';
  else st.textContent = state.opp ? `방장이 게임을 시작하기를 기다리는 중... (${modeLabel(state.gameMode)})` : '방장 정보를 받는 중...';
}

function inviteLink() {
  return `${location.origin}${location.pathname}?room=${state.roomCode}`;
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했어요!');
  } catch (e) {
    prompt('아래 내용을 복사하세요', text);
  }
}
$('btnCopyCode').onclick = () => copy(state.roomCode);
$('btnCopyLink').onclick = () => copy(inviteLink());
$('btnStart').onclick = () => { if (state.mode === 'host' && state.opp) hostStartGame(); };
$('btnLeaveRoom').onclick = () => leaveToLobby();

/* ---------------- 네트워크 메시지 ---------------- */
function onData(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.k) {
    case 'hello':
      state.opp = { name: escapeName(m.name), tank: TANK_TYPES[m.tank] ? m.tank : 'thunder' };
      if (document.getElementById('room').classList.contains('active')) updateRoom();
      if (state.mode === 'host') toast(`${state.opp.name} 님이 들어왔어요!`);
      break;
    case 'room':
      if (state.mode !== 'guest') return;
      state.gameMode = m.mode === 'noitems' ? 'noitems' : 'items';
      if ($('room').classList.contains('active')) updateRoom();
      break;
    case 'shop':
      if (state.mode === 'host' && state.sim) state.sim.shopAction(1, m.a, m.key);
      break;
    case 'item':
      if (state.mode === 'host' && state.sim) state.sim.useItem(1, m.key);
      break;
    case 'full':
      leaveToLobby('방이 이미 가득 찼어요.');
      break;
    case 'start':
      if (state.mode !== 'guest') return;
      state.sim = null;
      state.snap = null;
      startGameView(m.info, m.heights, m.seed, 1);
      break;
    case 'f':
      if (state.mode !== 'guest') return;
      for (const e of m.e || []) onGameEvent(e);
      state.snap = m.s;
      break;
    case 'in':
      if (state.mode === 'host' && state.sim) state.sim.setInput(1, m.i);
      break;
    case 'wp':
      if (state.mode === 'host' && state.sim) state.sim.selectWeapon(1, m.s);
      break;
    case 'rematch':
      if (state.mode === 'host') {
        toast('상대가 재대결을 원해요!');
        $('ovSub').textContent = '상대가 재대결을 원해요! "다시 하기"를 누르세요.';
      }
      break;
    case 'bye':
      onDisconnect();
      break;
    default:
      break;
  }
}

function onDisconnect() {
  if (state.mode !== 'host' && state.mode !== 'guest') return;
  const inGame = $('game').classList.contains('active');
  if (inGame) {
    state.sim = null; // 게임 중단
    $('ovTitle').textContent = '연결 끊김';
    $('ovSub').textContent = '상대와의 연결이 끊어졌어요.';
    $('btnRematch').style.display = 'none';
    $('overlay').classList.remove('hidden');
    state.overShown = true;
  } else if (state.mode === 'host') {
    state.opp = null;
    updateRoom();
    toast('상대가 나갔어요. 다른 상대를 기다립니다.');
  } else {
    leaveToLobby('방장과의 연결이 끊어졌어요.');
  }
}

function leaveToLobby(msg) {
  if (state.net) {
    state.net.send({ k: 'bye' });
    const n = state.net;
    state.net = null;
    setTimeout(() => n.destroy(), 100);
  }
  state.mode = null;
  state.sim = null;
  state.snap = null;
  state.opp = null;
  clearInput();
  $('overlay').classList.add('hidden');
  show('lobby');
  lobbyMsg(msg || '');
}

/* ---------------- 게임 시작 ---------------- */
function hostStartGame() {
  const seed = (Math.random() * 2 ** 31) >>> 0;
  let players;
  if (state.mode === 'local') {
    const keys = Object.keys(TANK_TYPES);
    players = [
      { name: '플레이어 1', tank: me.tank },
      { name: '플레이어 2', tank: keys[Math.floor(Math.random() * keys.length)] },
    ];
  } else {
    players = [
      { name: me.name, tank: me.tank },
      { name: state.opp.name, tank: state.opp.tank },
    ];
  }
  state.sim = new Sim({ seed, players, mode: state.gameMode });
  const info = state.sim.info();
  if (state.mode === 'host') state.net.send({ k: 'start', info, heights: state.sim.heights, seed });
  startGameView(info, state.sim.heights, seed, 0);
}

function startGameView(info, heights, seed, myIdx) {
  state.info = info;
  state.myIdx = myIdx;
  state.lastActive = -1;
  state.overShown = false;
  state.rematchAsked = false;
  state.acc = 0;
  renderer.reset(heights, info.players, seed);
  if (state.sim) state.snap = state.sim.snapshot();
  clearInput();
  $('overlay').classList.add('hidden');
  $('btnRematch').style.display = '';
  $('btnRematch').disabled = false;
  for (let i = 0; i < 2; i++) {
    const p = info.players[i];
    const tag = state.mode !== 'local' && i === myIdx ? ' (나)' : '';
    $(`p${i}name`).textContent = `${p.name}${tag} · ${tankLabel(p.type)}`;
  }
  $('itemBtns').classList.toggle('hidden', info.mode !== 'items');
  buildShop(info);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  show('game');
}

/* ---------------- 아이템 상점 ---------------- */
function shopPlayers() {
  return state.mode === 'local' ? [0, 1] : [state.myIdx];
}

function shopAction(p, a, key) {
  if (state.mode === 'guest') state.net && state.net.send({ k: 'shop', a, key });
  else if (state.sim) state.sim.shopAction(p, a, key);
  if (a === 'buy') sfx.buy();
}

function buildShop(info) {
  const cols = $('shopCols');
  cols.innerHTML = '';
  if (info.mode !== 'items') return;
  for (const p of shopPlayers()) {
    const col = document.createElement('div');
    col.className = `shop-col p${p}`;
    let html = `<div class="who"><span>${escapeName(info.players[p].name)}</span><span class="pts" id="shop${p}pts">1000P</span></div>`;
    for (const key of ITEM_KEYS) {
      const it = ITEMS[key];
      html += `<div class="shop-item"><div class="ic ${key}">${ITEM_ICONS[key]}</div>` +
        `<div class="txt"><div class="nm">${it.label}<small>${it.price}P</small></div><div class="ds">${it.desc}</div></div>` +
        `<div class="cnt"><button data-a="sell" data-key="${key}">−</button><b id="shop${p}${key}">0</b><button data-a="buy" data-key="${key}">+</button></div></div>`;
    }
    html += `<button class="btn primary" id="shop${p}ready">준비 완료</button>`;
    col.innerHTML = html;
    col.querySelectorAll('.cnt button').forEach((b) => (b.onclick = () => shopAction(p, b.dataset.a, b.dataset.key)));
    col.querySelector(`#shop${p}ready`).onclick = () => shopAction(p, 'ready');
    cols.appendChild(col);
  }
}

function updateShop(snap) {
  const open = snap.ph === 'shop';
  $('shop').classList.toggle('hidden', !open);
  if (!open) return;
  setText('shopTimer', Math.ceil(snap.st));
  for (const p of shopPlayers()) {
    if (!$(`shop${p}pts`)) continue;
    setText(`shop${p}pts`, `${snap.pts[p]}P`);
    const ready = !!snap.rd[p];
    ITEM_KEYS.forEach((key, k) => {
      setText(`shop${p}${key}`, snap.inv[p][k]);
      const col = $(`shop${p}${key}`).parentElement;
      col.querySelector('[data-a="buy"]').disabled = ready || snap.pts[p] < ITEMS[key].price;
      col.querySelector('[data-a="sell"]').disabled = ready || snap.inv[p][k] <= 0;
    });
    const rb = $(`shop${p}ready`);
    setText(`shop${p}ready`, ready ? '준비 완료됨 (취소하려면 클릭)' : '준비 완료');
    rb.classList.toggle('done', ready);
  }
  if (state.mode === 'local') setText('shopOpp', '두 플레이어 모두 준비 완료를 누르면 시작해요.');
  else setText('shopOpp', snap.rd[1 - state.myIdx] ? '상대: 준비 완료!' : '상대가 아이템을 고르는 중...');
}

function useItem(key) {
  if (state.mode === 'guest') state.net && state.net.send({ k: 'item', key });
  else if (state.sim) state.sim.useItem(state.mode === 'local' ? state.sim.active : 0, key);
}

// 게임 화면 아래 아이템 버튼 (키 3,4,5,6)
ITEM_KEYS.forEach((key, k) => {
  const b = document.createElement('button');
  b.className = 'wp it';
  b.id = `it_${key}`;
  b.title = ITEMS[key].desc;
  b.onclick = (e) => { e.currentTarget.blur(); useItem(key); };
  $('itemBtns').appendChild(b);
});

function updateItemButtons(snap) {
  const vi = viewIdx(snap);
  const inv = snap.inv[vi];
  const sel = snap.t[vi][10];
  const myTurn = snap.a === vi && snap.ph === 'aim';
  ITEM_KEYS.forEach((key, k) => {
    const b = $(`it_${key}`);
    setText(`it_${key}`, `${k + 3} · ${ITEMS[key].label} ×${inv[k]}`);
    b.classList.toggle('selected', sel === k + 1);
    b.disabled = sel !== k + 1 && (inv[k] <= 0 || (myTurn && snap.il === 1));
  });
}

/* ---------------- 입력 ---------------- */
const KEYMAP = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Space: 'fire',
  KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down',
};

function setKey(k, v) {
  if (state.input[k] === v) return;
  state.input[k] = v;
  if (state.mode === 'guest' && state.net) state.net.send({ k: 'in', i: { ...state.input } });
}

function clearInput() {
  for (const k of Object.keys(state.input)) setKey(k, false);
  document.querySelectorAll('#touchPad button').forEach((b) => b.classList.remove('pressed'));
}

function inGame() {
  return $('game').classList.contains('active');
}

window.addEventListener('keydown', (e) => {
  if (!inGame()) return;
  if (KEYMAP[e.code]) {
    e.preventDefault();
    setKey(KEYMAP[e.code], true);
  } else if (e.code === 'Digit1' || e.code === 'Numpad1') {
    selectWeapon(0);
  } else if (e.code === 'Digit2' || e.code === 'Numpad2') {
    selectWeapon(1);
  } else {
    const m = /^(?:Digit|Numpad)([3-6])$/.exec(e.code);
    if (m) useItem(ITEM_KEYS[Number(m[1]) - 3]);
  }
});
window.addEventListener('keyup', (e) => {
  if (!inGame()) return;
  if (KEYMAP[e.code]) {
    e.preventDefault();
    setKey(KEYMAP[e.code], false);
  }
});
window.addEventListener('blur', clearInput);

document.querySelectorAll('#touchPad button').forEach((b) => {
  const k = b.dataset.key;
  const down = (e) => { e.preventDefault(); initAudio(); b.classList.add('pressed'); setKey(k, true); };
  const up = (e) => { e.preventDefault(); b.classList.remove('pressed'); setKey(k, false); };
  b.addEventListener('pointerdown', down);
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('pointerleave', up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
});

function selectWeapon(slot) {
  if (state.mode === 'guest') state.net && state.net.send({ k: 'wp', s: slot });
  else if (state.sim) state.sim.selectWeapon(state.mode === 'local' ? state.sim.active : 0, slot);
}
$('wp0').onclick = (e) => { e.currentTarget.blur(); selectWeapon(0); };
$('wp1').onclick = (e) => { e.currentTarget.blur(); selectWeapon(1); };

$('btnQuit').onclick = () => {
  if (state.mode === 'local' || confirm('게임에서 나갈까요?')) leaveToLobby();
};
$('btnExit').onclick = () => leaveToLobby();
$('btnRematch').onclick = () => {
  if (state.mode === 'host' || state.mode === 'local') {
    if (state.mode === 'host' && !(state.net && state.net.connected)) { toast('상대와 연결되어 있지 않아요.'); return; }
    hostStartGame();
  } else if (state.mode === 'guest') {
    state.net.send({ k: 'rematch' });
    $('btnRematch').disabled = true;
    $('ovSub').textContent = '재대결을 요청했어요. 방장을 기다리는 중...';
  }
};

/* ---------------- 게임 이벤트 / HUD ---------------- */
function onGameEvent(e) {
  renderer.handleEvent(e);
  if (e.type === 'timeout') toast('시간 초과! 턴이 넘어갑니다.');
}

function viewIdx(snap) {
  return state.mode === 'local' ? snap.a : state.myIdx;
}

function setText(id, v) {
  const el = $(id);
  const s = String(v);
  if (el.textContent !== s) el.textContent = s;
}

function showBanner(text) {
  const b = $('banner');
  b.textContent = text;
  b.classList.remove('show');
  void b.offsetWidth;
  b.classList.add('show');
}

function updateHud(snap) {
  const info = state.info;
  for (let i = 0; i < 2; i++) {
    const t = snap.t[i];
    const max = info.players[i].maxHp;
    $(`p${i}hp`).style.width = `${(t[4] / max) * 100}%`;
    setText(`p${i}hptext`, `${t[4]} / ${max}`);
    $(`pbox${i}`).classList.toggle('active', snap.a === i && snap.ph !== 'over');
  }
  const w = snap.w;
  const n = Math.ceil(Math.abs(w) / 3.4);
  setText('wind', w === 0 ? '0 (무풍)' : w < 0 ? `${'◀'.repeat(n)} ${-w}` : `${w} ${'▶'.repeat(n)}`);
  const tm = Math.ceil(snap.tm);
  setText('timer', snap.ph === 'aim' ? tm : '·');
  $('timer').classList.toggle('warn', snap.ph === 'aim' && tm <= 5);

  updateShop(snap);
  if (snap.m) updateItemButtons(snap);

  let turnText;
  if (snap.ph === 'shop') turnText = '아이템 구매 중';
  else if (snap.ph === 'over') turnText = '게임 종료';
  else if (state.mode === 'local') turnText = `플레이어 ${snap.a + 1} 차례`;
  else turnText = snap.a === state.myIdx ? '내 차례!' : '상대 차례';
  setText('turnInfo', turnText);

  const vi = viewIdx(snap);
  const tv = snap.t[vi];
  const pinfo = info.players[vi];
  setText('angleVal', `${Math.round(tv[3])}°`);
  const pw = snap.a === vi ? snap.pw : 0;
  $('powerFill').style.width = `${pw}%`;
  setText('powerVal', Math.round(pw));
  const lp = snap.lp[vi];
  const mark = $('powerMark');
  if (lp >= 0) { mark.style.display = 'block'; mark.style.left = `calc(${lp}% - 1px)`; }
  else mark.style.display = 'none';
  $('fuelFill').style.width = `${(tv[5] / pinfo.maxFuel) * 100}%`;

  const special = TANK_TYPES[pinfo.type].special;
  $('wp0').classList.toggle('selected', tv[8] === 0);
  $('wp1').classList.toggle('selected', tv[8] === 1);
  setText('wp1', `2 · ${WEAPONS[special].label} ×${tv[9]}`);
  $('wp1').disabled = tv[9] <= 0;

  // 턴 전환 배너
  if (snap.ph === 'aim' && snap.a !== state.lastActive) {
    state.lastActive = snap.a;
    if (state.mode === 'local') showBanner(`플레이어 ${snap.a + 1} 차례`);
    else showBanner(snap.a === state.myIdx ? '내 차례!' : '상대 차례');
    if (state.mode === 'local' || snap.a === state.myIdx) sfx.turn();
  }

  // 게임 종료
  if (snap.ph === 'over' && !state.overShown) {
    state.overShown = true;
    setTimeout(() => showGameOver(snap.win), 900);
  }
}

function showGameOver(win) {
  if (!inGame()) return;
  let title;
  let good = false;
  if (win === -1) title = '무승부!';
  else if (state.mode === 'local') { title = `플레이어 ${win + 1} 승리!`; good = true; }
  else if (win === state.myIdx) { title = '승리! 🎉'; good = true; }
  else title = '패배...';
  $('ovTitle').textContent = title;
  $('ovSub').textContent = state.mode === 'guest' ? '재대결을 요청할 수 있어요.' : '';
  $('btnRematch').textContent = state.mode === 'guest' ? '재대결 요청' : '다시 하기';
  $('overlay').classList.remove('hidden');
  if (good) sfx.win(); else sfx.lose();
}

/* ---------------- 메인 루프 ---------------- */
// 시뮬레이션은 rAF와 분리: 방장 탭이 백그라운드여도 워커 타이머로 계속 진행
function tickSim(now) {
  const dt = Math.min(0.25, Math.max(0, (now - state.simLast) / 1000));
  state.simLast = now;
  const sim = state.sim;
  if (sim && inGame()) {
    if (state.mode === 'local') {
      sim.setInput(sim.active, state.input);
      sim.setInput(1 - sim.active, {});
    } else if (state.mode === 'host') {
      sim.setInput(0, state.input);
    }
    state.acc += dt;
    let steps = 0;
    while (state.acc >= DT && steps < 15) {
      sim.step();
      state.acc -= DT;
      steps++;
    }
    if (steps === 15) state.acc = 0;
    const evs = sim.events.splice(0);
    for (const e of evs) onGameEvent(e);
    if (steps > 0 || evs.length) {
      state.snap = sim.snapshot();
      if (state.mode === 'host' && state.net) state.net.send({ k: 'f', s: state.snap, e: evs });
    }
  }
}

state.simLast = performance.now();
try {
  const src = 'setInterval(function(){postMessage(0)},16)';
  const worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  worker.onmessage = () => tickSim(performance.now());
} catch (e) { /* 워커를 못 쓰면 rAF만 사용 */ }

function frame(now) {
  const dt = Math.min(0.1, (now - state.last) / 1000);
  state.last = now;
  tickSim(performance.now());

  if (inGame() && state.snap && state.info) {
    renderer.draw(state.snap, dt, { myIdx: state.mode === 'local' ? -1 : state.myIdx });
    updateHud(state.snap);
  }
  requestAnimationFrame(frame);
}

/* ---------------- 초기화 ---------------- */
$('nameInput').value = me.name;
buildTankList();
renderModeSegs();
const params = new URLSearchParams(location.search);
const roomParam = (params.get('room') || '').toUpperCase().slice(0, 5);
if (roomParam) {
  $('codeInput').value = roomParam;
  lobbyMsg('초대받은 방 코드가 입력됐어요. 닉네임과 탱크를 고르고 "참가하기"를 누르세요.', true);
}
if (typeof Peer === 'undefined') {
  lobbyMsg('네트워크 라이브러리를 불러오지 못했어요. 새로고침해 주세요.');
}
requestAnimationFrame(frame);
