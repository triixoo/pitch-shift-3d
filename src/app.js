/* Pitch Shift 3D — app shell: input, loop, lobby, HUD and interface. */
(() => {
  'use strict';
  const { Match, ROSTERS, HUMAN_COLORS, HL, HW, clamp, hyp, Renderer, Audio, Net, KITS } = window.PS;
  const $ = id => document.getElementById(id);
  const STEP = 1 / 60;

  const match = new Match();
  const renderer = new Renderer($('pitch'));
  const audio = new Audio();
  const net = new Net();
  let mode = 'offline';           // offline | host | guest
  let myId = 'local';
  let nick = localStorage.getItem('ps3d-nick') || ('Игрок ' + (1 + Math.floor(Math.random() * 90)));
  let started = false;
  let acc = 0, last = performance.now();
  let snapTimer = 0, inputTimer = 0, uiTimer = 0, lobbyDirty = true;
  let lobby = [];                 // [{id,name,team,color}] (guests mirror of host)
  let snaps = [];                 // guest snapshot buffer
  let guestStats = null, guestTactics = null;
  let localCharge = 0;
  let pendingEvents = [];
  const showNames = () => mode !== 'offline';

  match.addHuman(myId, nick, 0);
  match.settings.halfLen = +$('length').value;
  match.settings.difficulty = +$('difficulty').value;

  /* ---------------- input ---------------- */
  const keys = new Set();
  const touch = { x: 0, y: 0, sprint: false, pass: false, shoot: false, lob: false };
  const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA'); };
  addEventListener('keydown', e => {
    if (typing()) return;
    const k = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    if (e.repeat) return;
    keys.add(k);
    audio.resume();
    if (k === 'KeyV') cycleCamera();
    if (k === 'KeyF') toggleFull();
    if ((k === 'KeyP' || k === 'Escape') && started && mode !== 'guest') {
      if (k === 'Escape' && $('arena').classList.contains('full')) { toggleFull(); return; }
      togglePause();
    }
    if (k === 'Enter' && !started && mode !== 'guest') startMatch();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  // touch stick
  const stick = $('stick'), knob = $('knob');
  let stickId = null;
  const stickMove = e => {
    const r = stick.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
    const m = hyp(x, y); if (m > 1) { x /= m; y /= m; }
    touch.x = x; touch.y = y; knob.style.transform = `translate(${x * 36}px,${y * 36}px)`;
  };
  stick.addEventListener('pointerdown', e => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); stickMove(e); audio.resume(); });
  stick.addEventListener('pointermove', e => { if (e.pointerId === stickId) stickMove(e); });
  const stickEnd = e => { if (e.pointerId !== stickId) return; stickId = null; touch.x = touch.y = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', stickEnd); stick.addEventListener('pointercancel', stickEnd);
  document.querySelectorAll('[data-touch]').forEach(b => {
    const k = b.dataset.touch;
    b.addEventListener('pointerdown', e => { e.preventDefault(); touch[k] = true; b.classList.add('hot'); audio.resume(); });
    const up = () => { touch[k] = false; b.classList.remove('hot'); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
  });

  function readInput() {
    let f = 0, r = 0;
    const has = c => keys.has(c);
    if (has('KeyW') || has('ArrowUp')) f += 1;
    if (has('KeyS') || has('ArrowDown')) f -= 1;
    if (has('KeyD') || has('ArrowRight')) r += 1;
    if (has('KeyA') || has('ArrowLeft')) r -= 1;
    let sprint = has('ShiftLeft') || has('ShiftRight') || touch.sprint;
    let pass = has('Space') || touch.pass, shoot = has('KeyX') || has('KeyK') || touch.shoot, lob = has('KeyC') || has('KeyL') || touch.lob, through = has('KeyE') || has('KeyJ');
    if (touch.x || touch.y) { r += touch.x; f -= touch.y; }
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
      if (hyp(ax, ay) > .18) { r += ax; f -= ay; }
      const bt = i => gp.buttons[i] && gp.buttons[i].pressed;
      if (bt(12)) f += 1; if (bt(13)) f -= 1; if (bt(14)) r -= 1; if (bt(15)) r += 1;
      pass = pass || bt(0); shoot = shoot || bt(1); lob = lob || bt(2); through = through || bt(3); sprint = sprint || bt(7) || bt(5);
      break;
    }
    const m = hyp(f, r); if (m > 1) { f /= m; r /= m; }
    const B = renderer.inputBasis();
    return { mx: B.fx * f + B.rx * r, mz: B.fz * f + B.rz * r, sprint, pass, shoot, lob, through };
  }

  /* ---------------- events ---------------- */
  function handleEvent(ev) {
    renderer.onEvent(ev);
    switch (ev.k) {
      case 'kick': audio.kick(ev.power || 10); break;
      case 'header': audio.kick(7); break;
      case 'whistle': audio.whistle(ev.n); break;
      case 'goal': audio.roar(true); setState('goal', 'Гол!'); feed(`ГОЛ! ${ev.scorer}. Счёт ${ev.score[0]}:${ev.score[1]}`); flashScore(ev.team); break;
      case 'save': audio.groan(); break;
      case 'post': audio.post(); break;
      case 'net': audio.net(); break;
      case 'tackle': audio.kick(5); break;
      case 'feed': feed(ev.text); break;
      case 'log': addLog(ev.time, ev.text, ev.imp); break;
      case 'banner': banner(ev.mini, ev.title, ev.sub, ev.dur); break;
      case 'restart': feed(`${ev.label}. Мяч у «${ROSTERS[ev.team].name === 'Север' ? 'Севера' : 'Феникса'}»`); hudRestart = { label: ev.label, team: ev.team, t: 0 }; break;
      case 'fulltime': showFulltime(ev); break;
      case 'tactic': if (mode === 'guest') { guestTactics = guestTactics || [{}, {}]; guestTactics[ev.t] = { m: ev.m, f: ev.f }; } syncTacticUI(); break;
    }
  }
  let hudRestart = null;
  function feed(text) { $('feed').textContent = text; }
  const logItems = [];
  function addLog(time, text, imp) {
    logItems.unshift({ time, text, imp });
    if (logItems.length > 40) logItems.pop();
    $('events').innerHTML = logItems.map(l => `<li><time>${esc(l.time)}</time><span${l.imp ? ' style="color:#f0f3f6;font-weight:600"' : ''}>${esc(l.text)}</span></li>`).join('');
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let bannerT = 0;
  function banner(mini, title, sub, dur = 2.5) {
    $('banner-mini').textContent = mini || ''; $('banner-title').textContent = title || ''; $('banner-sub').textContent = sub || '';
    const b = $('banner'); b.hidden = true; void b.offsetWidth; b.hidden = false; bannerT = dur;
  }
  function flashScore(team) { const el = $(team ? 'away-score' : 'home-score'); el.animate([{ color: '#ccf568', transform: 'scale(1.35)' }, { color: '', transform: 'scale(1)' }], { duration: 900, easing: 'ease-out' }); }
  function setState(cls, text) { const p = $('state-pill'); p.className = 'state-pill ' + (cls || ''); $('state-name').textContent = text; }

  /* ---------------- match control ---------------- */
  function startMatch() {
    if (mode === 'guest') return;
    audio.resume();
    match.settings.halfLen = +$('length').value;
    match.settings.difficulty = +$('difficulty').value;
    match.start();
    started = true;
    logItems.length = 0; $('events').innerHTML = '';
    $('overlay').hidden = true;
    $('main-action').textContent = 'Пауза';
    feed('Стартовый свисток! Мяч в игре');
    audio.whistle(1);
    if (mode === 'host') { net.broadcast({ t: 'start' }); lobbyDirty = true; }
    $('pitch').focus();
  }
  function togglePause() {
    if (!started || match.phase === 'fulltime') return;
    match.paused = !match.paused;
    showOverlay(match.paused ? 'pause' : null);
    $('main-action').textContent = match.paused ? 'Продолжить' : 'Пауза';
  }
  function showOverlay(kind, data) {
    const o = $('overlay');
    if (!kind) { o.hidden = true; return; }
    o.hidden = false; $('banner').hidden = true; bannerT = 0;
    const play = $('overlay-play'), online = $('overlay-online');
    online.hidden = true; play.hidden = false;
    if (kind === 'pause') { $('overlay-title').textContent = 'Пауза'; $('overlay-text').textContent = 'Матч остановлен. P или Esc, чтобы продолжить.'; play.textContent = 'Продолжить'; play.onclick = togglePause; }
    if (kind === 'wait') { $('overlay-title').textContent = 'Вы в комнате ' + net.code; $('overlay-text').textContent = 'Ждём, пока хост начнёт матч. Выберите команду в панели «Онлайн-комната».'; play.hidden = true; }
    if (kind === 'remote-pause') { $('overlay-title').textContent = 'Пауза'; $('overlay-text').textContent = 'Хост поставил матч на паузу.'; play.hidden = true; }
    if (kind === 'full') {
      $('overlay-title').textContent = `${data.score[0]} : ${data.score[1]}`; $('overlay-text').textContent = data.res + '. ' + (mode === 'guest' ? 'Хост может запустить реванш.' : 'Сыграем ещё?');
      play.textContent = 'Реванш'; play.hidden = mode === 'guest'; play.onclick = startMatch;
    }
  }
  function showFulltime(ev) { setState('', 'Матч окончен'); setTimeout(() => showOverlay('full', ev), 2500); $('main-action').textContent = mode === 'guest' ? '—' : 'Реванш'; }
  $('overlay-play').onclick = startMatch;
  $('overlay-online').onclick = () => { $('online-panel').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('online-panel').animate([{ borderColor: '#ccf568' }, { borderColor: '' }], { duration: 1400 }); };
  $('main-action').onclick = () => { audio.resume(); if (mode === 'guest') return; if (!started || match.phase === 'fulltime') startMatch(); else togglePause(); };
  $('length').onchange = () => { match.settings.halfLen = +$('length').value; lobbyDirty = true; };
  $('difficulty').onchange = () => { match.settings.difficulty = +$('difficulty').value; lobbyDirty = true; };

  /* ---------------- camera / fullscreen ---------------- */
  const camModes = ['broadcast', 'player', 'wide'];
  function cycleCamera() { const i = (camModes.indexOf($('camera').value) + 1) % camModes.length; $('camera').value = camModes[i]; renderer.setCamera(camModes[i]); }
  $('camera').onchange = () => renderer.setCamera($('camera').value);
  function toggleFull() { $('arena').classList.toggle('full'); setTimeout(() => renderer.resize(), 30); }
  $('expand').onclick = toggleFull;

  /* ---------------- tactics ---------------- */
  function myTeam() {
    if (mode === 'guest') { const me = lobby.find(h => h.id === myId); return me ? me.team : -1; }
    const h = match.humans.get(myId); return h ? h.team : 0;
  }
  function currentTactics() { return mode === 'guest' ? (guestTactics || [{ m: 1, f: '4-3-3' }, { m: 1, f: '4-3-3' }]) : match.tactics; }
  function syncTacticUI() {
    const t = myTeam(); const tc = currentTactics()[t === 1 ? 1 : 0] || { m: 1, f: '4-3-3' };
    $('tactic-team').textContent = '· ' + (t === 1 ? 'Феникс' : t === 0 ? 'Север' : 'зритель');
    document.querySelectorAll('#mentality button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.m === tc.m)));
    if (tc.f) $('formation').value = tc.f;
    const dis = t !== 0 && t !== 1;
    document.querySelectorAll('#mentality button').forEach(b => b.disabled = dis); $('formation').disabled = dis;
  }
  function setTactic(m, f) {
    const t = myTeam(); if (t !== 0 && t !== 1) return;
    if (mode === 'guest') net.send({ t: 'tactic', m, f }); else { match.setTactic(t, m, f); lobbyDirty = true; }
    syncTacticUI();
  }
  document.querySelectorAll('#mentality button').forEach(b => b.onclick = () => setTactic(+b.dataset.m, null));
  $('formation').onchange = () => setTactic(null, $('formation').value);

  /* ---------------- online ---------------- */
  $('nick').value = nick;
  $('nick').onchange = () => {
    nick = $('nick').value.trim().slice(0, 14) || nick; $('nick').value = nick; localStorage.setItem('ps3d-nick', nick);
    if (mode === 'guest') net.send({ t: 'name', name: nick });
    else { const h = match.humans.get(myId); if (h) h.name = nick; lobbyDirty = true; renderRoster(); }
  };
  function netChip(on, text) { $('net-chip').classList.toggle('on', on); $('net-chip-text').textContent = text; }
  function netStatus(t) { $('net-status').textContent = t || ''; }
  function enterRoomUI() {
    $('net-idle').hidden = true; $('net-room').hidden = false; $('room-code').textContent = net.code;
    $('length').disabled = $('difficulty').disabled = mode === 'guest';
    $('main-action').hidden = mode === 'guest';
    history.replaceState(null, '', '#room=' + net.code);
  }
  $('host').onclick = async () => {
    audio.resume();
    $('host').disabled = true; $('host').textContent = 'Открываем…';
    try {
      await net.hostRoom();
      mode = 'host'; myId = 'host';
      // re-key the local human
      const old = match.humans.get('local'); match.removeHuman('local');
      match.addHuman('host', nick, old ? old.team : 0);
      enterRoomUI(); netChip(true, 'Хост · ' + net.code);
      netStatus('Отправьте ссылку друзьям. Когда все зайдут, нажмите «Начать матч».');
      lobbyDirty = true; renderRoster();
    } catch (e) { netStatus(''); alertNet(e.message || String(e)); }
    $('host').disabled = false; $('host').textContent = 'Создать комнату';
  };
  async function doJoin(codeStr) {
    if (!codeStr || codeStr.length < 4) { alertNet('Введите код комнаты'); return; }
    audio.resume();
    $('join').disabled = true; $('join').textContent = '…';
    try {
      await net.joinRoom(codeStr, nick);
      mode = 'guest'; myId = net.myId; started = false;
      enterRoomUI(); netChip(true, 'В комнате ' + net.code);
      netStatus('Подключено к хосту.');
      showOverlay('wait');
    } catch (e) { net.leave(); alertNet(e.message || String(e)); }
    $('join').disabled = false; $('join').textContent = 'Войти';
  }
  function alertNet(text) { $('net-idle').querySelector('.net-note').textContent = text; $('net-idle').querySelector('.net-note').style.color = '#fa705d'; }
  $('join').onclick = () => doJoin($('join-code').value);
  $('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') doJoin($('join-code').value); });
  $('copy-link').onclick = async () => {
    const url = location.origin + location.pathname + '#room=' + net.code;
    try { await navigator.clipboard.writeText(url); $('copy-link').textContent = 'Ссылка скопирована'; }
    catch (e) { prompt('Ссылка на комнату:', url); }
    setTimeout(() => $('copy-link').textContent = 'Скопировать ссылку', 1800);
  };
  $('leave').onclick = () => leaveRoom('Вы вышли из комнаты');
  function leaveRoom(msg) {
    const wasGuest = mode === 'guest';
    net.leave();
    mode = 'offline'; myId = 'local';
    for (const id of [...match.humans.keys()]) match.removeHuman(id);
    match.addHuman('local', nick, 0);
    if (wasGuest) { started = false; match.reset(); showOverlay(null); $('overlay').hidden = false; resetOverlay(); }
    $('net-idle').hidden = false; $('net-room').hidden = true;
    $('length').disabled = $('difficulty').disabled = false;
    $('main-action').hidden = false; $('main-action').textContent = started ? 'Пауза' : 'Начать матч';
    netChip(false, 'Офлайн'); history.replaceState(null, '', location.pathname);
    feed(msg); lobby = []; snaps = []; renderRoster(); syncTacticUI();
  }
  function resetOverlay() {
    $('overlay-title').textContent = 'Pitch Shift 3D';
    $('overlay-text').textContent = 'Футбол 11 на 11. Играйте против ИИ или откройте онлайн-комнату и пригласите друзей по ссылке.';
    $('overlay-play').hidden = false; $('overlay-play').textContent = 'Начать матч'; $('overlay-play').onclick = startMatch; $('overlay-online').hidden = false;
  }

  // host side
  net.addEventListener('guest-msg', e => {
    const { id, msg } = e.detail;
    if (msg.t === 'hello') {
      const counts = [0, 0]; for (const h of match.humans.values()) if (h.team >= 0) counts[h.team]++;
      match.addHuman(id, String(msg.name || 'Гость').slice(0, 14), counts[0] <= counts[1] ? 0 : 1);
      lobbyDirty = true; renderRoster();
      feed(`${msg.name} подключился`); audio.ui();
      net.sendTo(id, { t: 'welcome', id, started });
    } else if (msg.t === 'in') {
      const d = msg.d; match.setInput(id, { mx: +d[0] || 0, mz: +d[1] || 0, sprint: !!d[2], pass: !!d[3], shoot: !!d[4], lob: !!d[5], through: !!d[6] });
    } else if (msg.t === 'team') { match.setHumanTeam(id, [0, 1, -1].includes(msg.team) ? msg.team : -1); lobbyDirty = true; renderRoster(); }
    else if (msg.t === 'name') { const h = match.humans.get(id); if (h) { h.name = String(msg.name).slice(0, 14); lobbyDirty = true; renderRoster(); } }
    else if (msg.t === 'tactic') { const h = match.humans.get(id); if (h && (h.team === 0 || h.team === 1)) { match.setTactic(h.team, msg.m, msg.f); lobbyDirty = true; } }
  });
  net.addEventListener('guest-left', e => { const h = match.humans.get(e.detail.id); if (h) feed(`${h.name} отключился`); match.removeHuman(e.detail.id); lobbyDirty = true; renderRoster(); });
  net.addEventListener('error', e => netStatus(e.detail.text));
  function lobbyMsg() {
    return { t: 'lobby', humans: [...match.humans.values()].map(h => ({ id: h.id, name: h.name, team: h.team, color: h.color })), settings: match.settings, tactics: match.tactics, started };
  }
  // guest side
  net.addEventListener('host-msg', e => {
    const msg = e.detail;
    if (msg.t === 's') {
      msg.at = performance.now();
      snaps.push(msg); if (snaps.length > 30) snaps.shift();
      if (msg.ev) for (const ev of msg.ev) handleEvent(ev);
      if (msg.stt) guestStats = msg.stt;
      if (!started && msg.ph !== 'pre') { started = true; $('overlay').hidden = true; }
      if (msg.pz && $('overlay').hidden) showOverlay('remote-pause'); else if (!msg.pz && started && msg.ph !== 'fulltime' && $('overlay-title').textContent === 'Пауза') showOverlay(null);
    } else if (msg.t === 'lobby') {
      lobby = msg.humans; guestTactics = msg.tactics;
      $('length').value = String(msg.settings.halfLen); $('difficulty').value = String(msg.settings.difficulty);
      renderRoster(); syncTacticUI(); updateHumansLine();
    } else if (msg.t === 'start') { started = true; $('overlay').hidden = true; logItems.length = 0; $('events').innerHTML = ''; audio.whistle(1); }
    else if (msg.t === 'welcome') { myId = msg.id; if (msg.started) { started = true; $('overlay').hidden = true; } }
    else if (msg.t === 'full') { leaveRoom('Комната заполнена (максимум 8 игроков)'); }
  });
  net.addEventListener('host-left', () => leaveRoom('Хост закрыл комнату'));

  function rosterData() { return mode === 'guest' ? lobby : [...match.humans.values()].map(h => ({ id: h.id, name: h.name, team: h.team, color: h.color })); }
  function renderRoster() {
    const list = rosterData();
    const teamName = t => t === 0 ? 'Север' : t === 1 ? 'Феникс' : 'Зритель';
    $('roster').innerHTML = list.map(h => {
      const me = h.id === myId, canEdit = me || mode === 'host';
      return `<div class="roster-row"><span class="dot" style="background:${h.color}"></span><span>${esc(h.name)}${me ? ' <span style="color:var(--faint)">(вы)</span>' : ''}${h.id === 'host' ? ' <span style="color:var(--faint)">· хост</span>' : ''}</span>
        <em style="color:${h.team === 0 ? '#84d9ff' : h.team === 1 ? '#fa7864' : 'var(--faint)'}">${teamName(h.team)}</em>
        ${canEdit ? `<button type="button" data-swap="${esc(h.id)}" title="Сменить команду">⇄</button>` : ''}</div>`;
    }).join('');
    $('roster').querySelectorAll('[data-swap]').forEach(b => b.onclick = () => {
      const id = b.dataset.swap, h = list.find(x => x.id === id); if (!h) return;
      const next = h.team === 0 ? 1 : h.team === 1 ? -1 : 0;
      if (mode === 'guest') net.send({ t: 'team', team: next });
      else { match.setHumanTeam(id, next); lobbyDirty = true; renderRoster(); }
    });
    updateHumansLine(); syncTacticUI();
  }
  function updateHumansLine() {
    const list = rosterData();
    for (const t of [0, 1]) {
      const names = list.filter(h => h.team === t).map(h => h.name);
      $(t ? 'away-humans' : 'home-humans').textContent = names.length ? names.join(', ') : 'ИИ';
    }
  }

  /* ---------------- views ---------------- */
  function hostView() {
    const ctrl = new Map();
    for (const h of match.humans.values()) if (h.player >= 0) ctrl.set(h.player, { color: h.color, name: h.name, local: h.id === myId });
    const me = match.humans.get(myId);
    return {
      players: match.players.map(p => ({ x: p.x, z: p.z, face: p.face, spd: hyp(p.vx, p.vz), st: p.st, diveDir: p.diveDir })),
      ball: match.ball, ctrl, owner: match.ball.owner, localPlayer: me && me.player >= 0 ? me.player : null,
      attackDir: me && me.team >= 0 ? match.dir(me.team) : 1, showNames: showNames(),
      score: match.score, clock: match.clockText(), half: match.half, phase: match.phase, restart: match.restart && match.restart.type,
      taker: match.restart && match.restart.taker, stamina: me && me.player >= 0 ? match.players[me.player].stamina : 1, myTeam: me ? me.team : 0
    };
  }
  const lerpA = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
  let lastGuestView = null;
  function guestView() {
    if (!snaps.length) return lastGuestView;
    const rt = performance.now() - 110;
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = snaps.length - 1; i > 0; i--) if (snaps[i - 1].at <= rt) { a = snaps[i - 1]; b = snaps[i]; break; }
    const t = b.at > a.at ? clamp((rt - a.at) / (b.at - a.at), 0, 1) : 1;
    const players = [];
    for (let i = 0; i < 22; i++) {
      const o = i * 5;
      const jump = hyp(a.p[o] - b.p[o], a.p[o + 1] - b.p[o + 1]) > 6;
      const tt = jump ? 1 : t;
      players.push({ x: a.p[o] + (b.p[o] - a.p[o]) * tt, z: a.p[o + 1] + (b.p[o + 1] - a.p[o + 1]) * tt, face: lerpA(a.p[o + 2], b.p[o + 2], tt), spd: b.p[o + 3], st: b.p[o + 4] });
    }
    const bj = hyp(a.b[0] - b.b[0], a.b[2] - b.b[2]) > 8 ? 1 : t;
    const ball = { x: a.b[0] + (b.b[0] - a.b[0]) * bj, y: a.b[1] + (b.b[1] - a.b[1]) * bj, z: a.b[2] + (b.b[2] - a.b[2]) * bj };
    const ctrl = new Map();
    let localPlayer = null, myT = -1;
    for (const [id, pl, team] of b.hm) {
      const h = lobby.find(x => x.id === id);
      if (id === myId) { myT = team; if (pl >= 0) localPlayer = pl; }
      if (pl >= 0) ctrl.set(pl, { color: h ? h.color : '#fff', name: h ? h.name : '?', local: id === myId });
    }
    const half = b.h;
    const dir0 = half === 2 ? -1 : 1;
    const v = {
      players, ball, ctrl, owner: b.o, localPlayer, attackDir: myT === 1 ? -dir0 : dir0, showNames: true,
      score: b.sc, clock: clockText(b.tm, b.h, b.hl), half: b.h, phase: b.ph, restart: b.rs, taker: b.rt,
      stamina: localPlayer != null && b.stam ? b.stam[localPlayer] / 100 : 1, myTeam: myT
    };
    lastGuestView = v; return v;
  }
  function clockText(tm, half, hl) {
    const m = Math.min(45, tm / hl * 45) + (half === 2 ? 45 : 0);
    const mm = Math.floor(m), ss = Math.floor((m - mm) * 60);
    return String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  }

  /* ---------------- HUD ---------------- */
  const hud = $('hud'), hg = hud.getContext('2d');
  function drawHud(view, dt) {
    const r = hud.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    const W = r.width | 0, H = r.height | 0;
    if (hud.width !== W * dpr || hud.height !== H * dpr) { hud.width = W * dpr; hud.height = H * dpr; }
    hg.setTransform(dpr, 0, 0, dpr, 0, 0);
    hg.clearRect(0, 0, W, H);
    if (!view) return;
    // score bug (top-left)
    hg.font = '800 13px "Shift Roboto", Arial'; hg.textBaseline = 'middle';
    const bx = 14, by = 14;
    hg.fillStyle = 'rgba(12,17,24,.86)'; rr(bx, by, 196, 30, 7); hg.fill();
    hg.fillStyle = KITS[0].shirt; hg.fillRect(bx, by, 5, 30);
    hg.fillStyle = '#f0f3f6'; hg.fillText('СЕВ', bx + 13, by + 15);
    hg.fillText(`${view.score[0]} – ${view.score[1]}`, bx + 52, by + 15);
    hg.fillText('ФЕН', bx + 104, by + 15);
    hg.fillStyle = KITS[1].shirt; hg.fillRect(bx + 136, by + 6, 3, 18);
    hg.fillStyle = '#ccf568'; hg.fillText(view.clock, bx + 146, by + 15);
    // restart hint
    if (view.restart && (view.phase === 'restart' || view.phase === 'kickoff')) {
      const labels = { throw: 'АУТ', corner: 'УГЛОВОЙ', goalkick: 'УДАР ОТ ВОРОТ', kickoff: 'НАЧАЛО С ЦЕНТРА' };
      const mine = view.localPlayer != null && view.taker === view.localPlayer;
      const text = (labels[view.restart] || '') + (mine ? (view.restart === 'corner' ? ' · C подача, Space розыгрыш' : ' · Space пас, C навес') : '');
      if (labels[view.restart]) {
        hg.font = '800 14px "Shift Roboto", Arial'; const tw = hg.measureText(text).width + 28;
        hg.fillStyle = 'rgba(12,17,24,.86)'; rr(W / 2 - tw / 2, 14, tw, 30, 7); hg.fill();
        hg.fillStyle = mine ? '#ccf568' : '#f0f3f6'; hg.textAlign = 'center'; hg.fillText(text, W / 2, 29); hg.textAlign = 'left';
      }
    }
    // radar
    const rw = Math.min(180, W * .22), rh = rw * (HW * 2) / (HL * 2);
    const rx = W - rw - 16, ry = H - rh - 14;
    hg.fillStyle = 'rgba(10,20,14,.62)'; rr(rx - 4, ry - 4, rw + 8, rh + 8, 6); hg.fill();
    hg.strokeStyle = 'rgba(255,255,255,.35)'; hg.lineWidth = 1; hg.strokeRect(rx, ry, rw, rh);
    hg.beginPath(); hg.moveTo(rx + rw / 2, ry); hg.lineTo(rx + rw / 2, ry + rh); hg.stroke();
    hg.beginPath(); hg.arc(rx + rw / 2, ry + rh / 2, 9.15 / (HL * 2) * rw, 0, 7); hg.stroke();
    const mx = x => rx + (x + HL) / (HL * 2) * rw, mz = z => ry + (z + HW) / (HW * 2) * rh;  // far touchline (-z) at the top, as in the broadcast view
    view.players.forEach((p, i) => {
      const c = view.ctrl.get(i);
      hg.fillStyle = i < 11 ? '#5fb4ff' : '#ff6a55';
      hg.beginPath(); hg.arc(mx(p.x), mz(p.z), c ? 3.6 : 2.6, 0, 7); hg.fill();
      if (c) { hg.strokeStyle = c.color; hg.lineWidth = 1.6; hg.stroke(); }
    });
    hg.fillStyle = '#fff'; hg.beginPath(); hg.arc(mx(view.ball.x), mz(view.ball.z), 2.4, 0, 7); hg.fill();
    // offscreen arrow for local player
    if (view.localPlayer != null) {
      const p = view.players[view.localPlayer];
      const s = renderer.project(p.x, 1, p.z);
      if (!s.vis || s.x < 0 || s.x > W || s.y < 0 || s.y > H) {
        const cx = clamp(s.x, 24, W - 24), cy = clamp(s.y, 60, H - 24);
        hg.fillStyle = '#ccf568'; hg.beginPath(); hg.arc(cx, cy, 9, 0, 7); hg.fill();
      }
    }
  }
  function rr(x, y, w, h, r) { hg.beginPath(); hg.roundRect(x, y, w, h, r); }

  /* ---------------- UI refresh ---------------- */
  function refreshUI(view) {
    if (!view) return;
    $('home-score').textContent = view.score[0]; $('away-score').textContent = view.score[1];
    $('clock').textContent = view.clock;
    $('period').textContent = view.phase === 'halftime' ? 'Перерыв' : view.phase === 'fulltime' ? 'Финал' : (view.half === 2 ? '2-й тайм' : '1-й тайм');
    if (view.phase === 'play') setState('live', mode === 'offline' ? 'Мяч в игре' : 'Онлайн · в игре');
    else if (view.phase === 'pre') setState('', mode === 'guest' ? 'Ждём хоста' : 'До начала');
    else if (view.phase === 'halftime') setState('', 'Перерыв');
    else if (view.phase === 'restart' || view.phase === 'kickoff') setState('live', 'Стандарт');
    if (match.paused && mode !== 'guest') setState('', 'Пауза');
    const lp = view.localPlayer;
    if (lp != null) {
      const team = lp < 11 ? 0 : 1, entry = ROSTERS[team].players[lp % 11];
      $('player-number').textContent = entry[0]; $('player-name').textContent = entry[1];
      $('jersey').style.background = KITS[team].shirt;
    } else { $('player-number').textContent = '—'; $('player-name').textContent = view.myTeam === -1 ? 'Зритель' : '—'; }
    $('stamina').style.width = Math.round((view.stamina ?? 1) * 100) + '%';
    const st = mode === 'guest' ? guestStats : match.stats;
    if (st) renderStats(st);
  }
  function renderStats(s) {
    const tot = (s.poss[0] + s.poss[1]) || 1, poss = Math.round(s.poss[0] / tot * 100);
    const pct = t => s.passes[t] ? Math.round(s.passOk[t] / s.passes[t] * 100) + '%' : '—';
    const row = (label, a, b, share) => `<small>${label}</small><span>${a}</span><div class="bar"><b style="width:${share}%"></b></div><span>${b}</span>`;
    const sh = (a, b) => (a + b) ? Math.round(a / (a + b) * 100) : 50;
    $('stats').innerHTML = row('Владение', poss + '%', (100 - poss) + '%', poss) +
      row('Удары', s.shots[0], s.shots[1], sh(s.shots[0], s.shots[1])) +
      row('В створ', s.onTarget[0], s.onTarget[1], sh(s.onTarget[0], s.onTarget[1])) +
      row('Точность передач', pct(0), pct(1), sh(s.passOk[0], s.passOk[1])) +
      row('Угловые', s.corners[0], s.corners[1], sh(s.corners[0], s.corners[1]));
  }

  /* ---------------- loop ---------------- */
  let lastSim = performance.now();
  function simTick(input) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastSim) / 1000); lastSim = now;
    if (mode === 'guest') {
      inputTimer += dt;
      if (inputTimer > 1 / 30) { inputTimer = 0; net.send({ t: 'in', d: [round2(input.mx), round2(input.mz), input.sprint ? 1 : 0, input.pass ? 1 : 0, input.shoot ? 1 : 0, input.lob ? 1 : 0, input.through ? 1 : 0] }); }
      return;
    }
    match.setInput(myId, input);
    if (started) {
      acc += dt;
      while (acc >= STEP) { match.step(STEP); acc -= STEP; }
    }
    const evs = match.events.splice(0);
    for (const ev of evs) handleEvent(ev);
    if (mode === 'host') {
      pendingEvents.push(...evs);
      snapTimer += dt;
      if (snapTimer >= 0.05) {
        snapTimer = 0;
        const s = match.snapshot();
        if (pendingEvents.length) { s.ev = pendingEvents; pendingEvents = []; }
        if ((uiStatTick = (uiStatTick + 1) % 20) === 0) s.stt = match.stats;
        if (match.paused) s.pz = 1;
        net.broadcast(s);
      }
      if (lobbyDirty) { lobbyDirty = false; net.broadcast(lobbyMsg()); }
    }
  }
  // Browsers freeze requestAnimationFrame in hidden tabs; a worker clock keeps the host's match running.
  const idleInput = { mx: 0, mz: 0 };
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),16)'], { type: 'text/javascript' })));
    w.onmessage = () => { if (document.hidden && mode !== 'guest') simTick(idleInput); };
  } catch (e) { setInterval(() => { if (document.hidden && mode !== 'guest') simTick(idleInput); }, 16); }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const input = readInput();
    simTick(input);
    const view = mode === 'guest' ? guestView() : hostView();
    // local shot power meter
    if (view && view.localPlayer != null && input.shoot && (view.owner === view.localPlayer)) localCharge = Math.min(1, localCharge + dt * 1.1);
    else if (!input.shoot) localCharge = Math.max(0, localCharge - dt * 3);
    $('power').style.width = Math.round(localCharge * 100) + '%';
    if (view) {
      renderer.draw(view, dt);
      audio.setExcitement(clamp((Math.abs(view.ball.x) - 22) / 30, 0, 1));
    }
    drawHud(view, dt);
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').hidden = true; }
    uiTimer += dt; if (uiTimer > 0.12) { uiTimer = 0; refreshUI(view); }
    requestAnimationFrame(frame);
  }
  let uiStatTick = 0;
  const round2 = v => Math.round(v * 100) / 100;

  /* ---------------- misc UI ---------------- */
  $('sound').onclick = () => { audio.resume(); const on = !audio.on; audio.toggle(on); $('sound').classList.toggle('off', !on); $('sound').setAttribute('aria-pressed', String(on)); };
  document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-nav]').forEach(x => x.classList.toggle('is-current', x === b));
    if (b.dataset.nav === 'help') $('help').showModal();
    if (b.dataset.nav === 'online') $('overlay-online').onclick();
    if (b.dataset.nav === 'match') $('arena').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => document.querySelectorAll('[data-nav]').forEach(x => x.classList.toggle('is-current', x.dataset.nav === 'match')), 1500);
  });
  $('help').querySelector('[data-close]').onclick = () => $('help').close();
  window.addEventListener('resize', () => renderer.resize());
  renderStats(match.stats); syncTacticUI(); renderRoster();
  setState('', 'До начала');

  // auto-join from link
  const m = location.hash.match(/room=([A-Z0-9]{4,6})/i);
  if (m) {
    $('join-code').value = m[1].toUpperCase();
    $('overlay-title').textContent = 'Приглашение в матч';
    $('overlay-text').textContent = `Комната ${m[1].toUpperCase()}. Введите имя в панели «Онлайн-комната», если нужно, и подключайтесь.`;
    $('overlay-play').textContent = 'Подключиться'; $('overlay-play').onclick = () => doJoin(m[1]);
    $('overlay-online').hidden = true;
  }
  window.PS.debug = { match, get mode() { return mode; } };
  requestAnimationFrame(frame);
})();
