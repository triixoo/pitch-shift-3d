/* Pitch Shift 3D — match simulation. Metres, x along the pitch, z across, y up.
   Runs on the host (or offline). Guests only receive snapshots. */
(() => {
  'use strict';
  const HL = 52.5, HW = 34, GW = 3.66, GH = 2.44, BR = 0.11, G = 9.81;
  const PEN_X = HL - 16.5, PEN_Z = 20.16;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const hyp = Math.hypot;
  const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

  const FORMATIONS = {
    '4-3-3': [['GK', -.95, 0], ['DF', -.62, -.72], ['DF', -.67, -.24], ['DF', -.67, .24], ['DF', -.62, .72], ['MF', -.36, -.46], ['MF', -.44, 0], ['MF', -.36, .46], ['FW', -.1, -.66], ['FW', -.05, 0], ['FW', -.1, .66]],
    '4-4-2': [['GK', -.95, 0], ['DF', -.62, -.72], ['DF', -.67, -.24], ['DF', -.67, .24], ['DF', -.62, .72], ['MF', -.36, -.72], ['MF', -.4, -.22], ['MF', -.4, .22], ['MF', -.36, .72], ['FW', -.07, -.2], ['FW', -.07, .2]],
    '3-5-2': [['GK', -.95, 0], ['DF', -.66, -.48], ['DF', -.69, 0], ['DF', -.66, .48], ['MF', -.36, -.82], ['MF', -.42, -.3], ['MF', -.48, 0], ['MF', -.42, .3], ['MF', -.36, .82], ['FW', -.07, -.2], ['FW', -.07, .2]],
    '4-2-3-1': [['GK', -.95, 0], ['DF', -.62, -.72], ['DF', -.67, -.24], ['DF', -.67, .24], ['DF', -.62, .72], ['MF', -.48, -.24], ['MF', -.48, .24], ['MF', -.24, -.64], ['MF', -.2, 0], ['MF', -.24, .64], ['FW', -.05, 0]]
  };
  const ROSTERS = [
    { name: 'Север', short: 'СЕВ', players: [[1, 'Д. Ветров'], [2, 'А. Громов'], [4, 'С. Лаптев'], [5, 'К. Орлов'], [3, 'Н. Зуев'], [8, 'П. Соколов'], [6, 'М. Беляев'], [10, 'А. Волков'], [7, 'Е. Рябов'], [9, 'И. Кравцов'], [11, 'Р. Седов']] },
    { name: 'Феникс', short: 'ФЕН', players: [[1, 'Т. Жаров'], [2, 'О. Дёмин'], [5, 'Г. Рудаков'], [4, 'Ф. Каримов'], [3, 'Л. Ершов'], [6, 'Б. Мальцев'], [8, 'Ю. Сафин'], [10, 'Д. Огнев'], [7, 'Р. Хасанов'], [9, 'К. Ярцев'], [11, 'С. Буров']] }
  ];
  const HUMAN_COLORS = ['#ccf568', '#ffd166', '#7ef0ff', '#ff8fd8', '#b69cff', '#ffffff', '#ff9f5a', '#7dffb2'];
  // Player states: 0 normal, 2 slide, 3 down, 4 dive, 5 celebrate, 6 hold/throw
  const ST = { N: 0, SLIDE: 2, DOWN: 3, DIVE: 4, CELEB: 5, HOLD: 6 };

  class Match {
    constructor() {
      this.settings = { halfLen: 180, difficulty: 1 };
      this.tactics = [{ m: 1, f: '4-3-3' }, { m: 1, f: '4-3-3' }];
      this.humans = new Map();
      this.events = [];
      this.paused = false;
      this.reset();
    }
    reset() {
      this.players = [];
      for (let t = 0; t < 2; t++) ROSTERS[t].players.forEach(([num, name], k) => {
        this.players.push({
          i: this.players.length, team: t, k, num, name, role: k === 0 ? 'GK' : 'X',
          x: 0, z: 0, vx: 0, vz: 0, face: t ? Math.PI : 0, st: ST.N, stT: 0, kickCd: 0, stamina: 1,
          pace: rnd(.94, 1.04), skill: rnd(.85, 1), human: 0, tx: 0, tz: 0, decideT: rnd(0, .3), immune: 0, wander: rnd(0, 9)
        });
      });
      this.ball = { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, dead: true, inHands: false, lastTouch: 0, lastKicker: -1, intended: -1, shot: false, inNet: false, spin: 0 };
      this.score = [0, 0];
      this.half = 1; this.time = 0;
      this.phase = 'pre'; this.phaseT = 0;
      this.restart = null; this.lastPoss = 0;
      this.stats = { poss: [0, 0], shots: [0, 0], onTarget: [0, 0], passes: [0, 0], passOk: [0, 0], tackles: [0, 0], corners: [0, 0] };
      this.pendingPass = null;
      this.applyFormation(0); this.applyFormation(1);
      this.kickoffPositions(0);
    }
    dir(t) { return (t === 0 ? 1 : -1) * (this.half === 2 ? -1 : 1); }
    emit(ev) { this.events.push(ev); }
    clockText() {
      const m = Math.min(45, this.time / this.settings.halfLen * 45) + (this.half === 2 ? 45 : 0);
      const mm = Math.floor(m), ss = Math.floor((m - mm) * 60);
      return String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
    }
    minute() { return Math.min(this.half * 45, Math.floor(Math.min(45, this.time / this.settings.halfLen * 45) + (this.half === 2 ? 45 : 0)) + 1); }
    log(text, important) { this.emit({ k: 'log', time: this.minute() + "'", text, imp: !!important }); }
    feed(text) { this.emit({ k: 'feed', text }); }
    applyFormation(t) {
      const f = FORMATIONS[this.tactics[t].f] || FORMATIONS['4-3-3'];
      this.players.filter(p => p.team === t).forEach(p => { const r = f[p.k]; p.role = r[0]; p.bx = r[1]; p.bz = r[2]; });
    }
    setTactic(t, m, f) {
      if (m != null) this.tactics[t].m = clamp(m | 0, 0, 2);
      if (f && FORMATIONS[f]) { this.tactics[t].f = f; this.applyFormation(t); }
      this.emit({ k: 'tactic', t, m: this.tactics[t].m, f: this.tactics[t].f });
    }

    /* ---------- humans ---------- */
    addHuman(id, name, team) {
      const used = new Set([...this.humans.values()].map(h => h.color));
      const color = HUMAN_COLORS.find(c => !used.has(c)) || '#ffffff';
      const h = { id, name, team, color, player: -1, input: { mx: 0, mz: 0 }, prev: {}, charge: 0, charging: false, idle: 0 };
      this.humans.set(id, h);
      this.assignHumans();
      return h;
    }
    removeHuman(id) { const h = this.humans.get(id); if (!h) return; if (h.player >= 0) this.players[h.player].human = 0; this.humans.delete(id); }
    setHumanTeam(id, team) { const h = this.humans.get(id); if (!h) return; if (h.player >= 0) this.players[h.player].human = 0; h.player = -1; h.team = team; this.assignHumans(); }
    setInput(id, input) { const h = this.humans.get(id); if (h) h.input = input; }
    control(h, p) {
      if (h.player >= 0 && this.players[h.player].human === h.id) this.players[h.player].human = 0;
      if (p.human && p.human !== h.id) { const other = this.humans.get(p.human); if (other) { other.player = h.player; if (h.player >= 0) this.players[h.player].human = other.id; } }
      h.player = p.i; p.human = h.id;
    }
    assignHumans() {
      for (const p of this.players) p.human = 0;
      for (const h of this.humans.values()) {
        h.player = -1;
        if (h.team !== 0 && h.team !== 1) continue;
        const free = this.players.filter(p => p.team === h.team && p.role !== 'GK' && !p.human);
        if (!free.length) continue;
        free.sort((a, b) => this.dist2(a, this.ball) - this.dist2(b, this.ball));
        h.player = free[0].i; free[0].human = h.id;
      }
    }
    humansOf(t) { return [...this.humans.values()].filter(h => h.team === t && h.player >= 0); }
    dist2(a, b) { return (a.x - b.x) ** 2 + (a.z - b.z) ** 2; }
    nearestFree(t, pt, exclude) {
      let best = null, bd = 1e9;
      for (const p of this.players) {
        if (p.team !== t || p.role === 'GK' || p.i === exclude) continue;
        if (p.human && (!exclude || p.human !== this.players[exclude]?.human)) continue;
        const d = this.dist2(p, pt); if (d < bd) { bd = d; best = p; }
      }
      return best;
    }
    switchHuman(h) {
      const cur = this.players[h.player];
      let best = null, bd = 1e9;
      for (const p of this.players) {
        if (p.team !== h.team || p.role === 'GK' || p.i === h.player || (p.human && p.human !== h.id)) continue;
        const d = this.dist2(p, this.predictPoint(0.4));
        if (d < bd) { bd = d; best = p; }
      }
      if (best && cur) this.control(h, best);
    }

    /* ---------- match flow ---------- */
    start() {
      this.reset();
      this.assignHumans();
      this.setupKickoff(0, true);
      this.log('Стартовый свисток', true);
    }
    kickoffPositions(team) {
      for (const p of this.players) {
        const d = this.dir(p.team);
        let ax = Math.min(p.bx * 0.92, -0.03), az = p.bz;
        let x = ax * HL * d, z = az * HW * 0.82 * d;
        if (p.team !== team && hyp(x, z) < 10) { const s = 10 / Math.max(.1, hyp(x, z)); x *= s; z *= s; if (Math.sign(x) !== -d) x = -d * 10; }
        p.x = x; p.z = z; p.vx = p.vz = 0; p.face = d > 0 ? 0 : Math.PI; p.st = ST.N; p.tx = x; p.tz = z; p.kx = x; p.kz = z;
      }
    }
    setupKickoff(team, first) {
      this.kickoffPositions(team);
      const d = this.dir(team);
      const mates = this.players.filter(p => p.team === team && p.role === 'FW');
      const taker = mates.sort((a, b) => Math.abs(a.bz) - Math.abs(b.bz))[0] || this.players.find(p => p.team === team && p.k === 10);
      taker.x = -0.35 * d; taker.z = 0; taker.face = d > 0 ? 0 : Math.PI;
      const second = this.players.filter(p => p.team === team && p !== taker && p.role !== 'GK').sort((a, b) => hyp(a.x, a.z) - hyp(b.x, b.z))[0];
      if (second) { second.x = second.kx = -1.5 * d; second.z = second.kz = 4; }
      Object.assign(this.ball, { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0, owner: taker.i, dead: true, inHands: false, intended: -1, shot: false, inNet: false, lastTouch: team });
      this.restart = { type: 'kickoff', team, taker: taker.i, x: 0, z: 0 };
      this.phase = 'kickoff'; this.phaseT = 0;
      this.giveTaker(taker);
      if (!first) this.emit({ k: 'whistle', n: 1 });
    }
    giveTaker(taker) {
      const hs = this.humansOf(taker.team);
      if (!hs.length || taker.role === 'GK') return;
      if (taker.human) return;
      hs.sort((a, b) => this.dist2(this.players[a.player], taker) - this.dist2(this.players[b.player], taker));
      this.control(hs[0], taker);
    }
    setRestart(type, team, x, z) {
      const b = this.ball;
      let taker;
      if (type === 'goalkick') taker = this.players.find(p => p.team === team && p.role === 'GK');
      else {
        const cands = this.players.filter(p => p.team === team && p.role !== 'GK');
        cands.sort((a, b2) => this.dist2(a, { x, z }) - this.dist2(b2, { x, z }));
        taker = cands[0];
      }
      const d = this.dir(team);
      if (type === 'goalkick') { x = -d * (HL - 5.5); z = (z > 0 ? 1 : -1) * 6; }
      if (type === 'corner') { x = Math.sign(x) * (HL - 0.4); z = Math.sign(z) * (HW - 0.4); this.stats.corners[team]++; }
      if (type === 'throw') { z = Math.sign(z) * (HW + 0.2); x = clamp(x, -HL + 1, HL - 1); }
      const inward = type === 'throw' ? -Math.sign(z) : 0;
      taker.x = x - (type === 'corner' ? Math.sign(x) * 0.6 : 0) + (type === 'goalkick' ? -d * 0.6 : 0);
      taker.z = z + (type === 'throw' ? Math.sign(z) * 0.4 : (type === 'corner' ? Math.sign(z) * 0.4 : 0));
      taker.vx = taker.vz = 0;
      taker.face = type === 'throw' ? (inward > 0 ? Math.PI / 2 : -Math.PI / 2) : Math.atan2(-z * 0.2 - taker.z * 0, d * 1) ;
      if (type === 'corner') taker.face = Math.atan2(-Math.sign(z), -Math.sign(x) * 0.6);
      if (type === 'goalkick') taker.face = d > 0 ? 0 : Math.PI;
      Object.assign(b, { x, y: type === 'throw' ? 2.0 : BR, z: type === 'throw' ? Math.sign(z) * HW : z, vx: 0, vy: 0, vz: 0, owner: taker.i, dead: true, inHands: type === 'throw', intended: -1, shot: false, inNet: false });
      this.restart = { type, team, taker: taker.i, x, z };
      this.phase = 'restart'; this.phaseT = 0;
      this.giveTaker(taker);
      const names = { throw: 'Аут', corner: 'Угловой', goalkick: 'Удар от ворот' };
      this.emit({ k: 'whistle', n: 0 });
      this.emit({ k: 'restart', type, team, label: names[type] });
      if (type === 'corner') this.log(`Угловой у ворот ${ROSTERS[team ^ 1].name === 'Север' ? '«Севера»' : '«Феникса»'}`);
    }
    endHalf() {
      this.emit({ k: 'whistle', n: 2 });
      if (this.half === 1) {
        this.phase = 'halftime'; this.phaseT = 0;
        this.emit({ k: 'banner', mini: '45:00', title: 'ПЕРЕРЫВ', sub: `${this.score[0]} : ${this.score[1]}`, dur: 3.5 });
        this.log('Перерыв', true);
      } else {
        this.phase = 'fulltime'; this.phaseT = 0;
        const [a, b] = this.score;
        const res = a === b ? 'Ничья' : `Победа ${a > b ? '«Севера»' : '«Феникса»'}`;
        this.emit({ k: 'banner', mini: 'Финальный свисток', title: `${a} : ${b}`, sub: res, dur: 2.4 });
        this.emit({ k: 'fulltime', score: [a, b], res });
        this.log(`Матч окончен. ${res}`, true);
      }
    }

    /* ---------- prediction ---------- */
    predictPoint(t) {
      const b = this.ball;
      if (b.owner >= 0) { const o = this.players[b.owner]; return { x: o.x + o.vx * t, z: o.z + o.vz * t }; }
      const sp = hyp(b.vx, b.vz);
      if (sp < .01) return { x: b.x, z: b.z };
      // rolling: decel ~ (3 + 0.04 v^2) approx; use 3.2 constant
      const a = b.y > .4 ? 0.6 : 3.2;
      const tStop = sp / a;
      const tt = Math.min(t, tStop);
      const s = sp * tt - .5 * a * tt * tt;
      return { x: b.x + b.vx / sp * s, z: b.z + b.vz / sp * s };
    }
    interceptFor(p, maxSpeed) {
      for (let k = 0; k <= 30; k++) {
        const t = k * .1, pt = this.predictPoint(t);
        const d = hyp(pt.x - p.x, pt.z - p.z) - 0.7;
        if (d <= maxSpeed * t + 0.2) return { t, x: pt.x, z: pt.z };
      }
      const pt = this.predictPoint(3);
      return { t: 3 + hyp(pt.x - p.x, pt.z - p.z) / maxSpeed, x: pt.x, z: pt.z };
    }

    /* ---------- kicks ---------- */
    release(p, vx, vy, vz, kind) {
      const b = this.ball;
      b.owner = -1; b.dead = false; b.inHands = false;
      b.vx = vx; b.vy = vy; b.vz = vz;
      const f = p.face;
      if (b.y < 0.5) { b.x = p.x + Math.cos(f) * 0.5; b.z = p.z + Math.sin(f) * 0.5; b.y = Math.max(BR, b.y); }
      b.lastTouch = p.team; b.lastKicker = p.i; b.shot = kind === 'shot';
      p.kickCd = 0.32;
      this.emit({ k: 'kick', p: p.i, power: hyp(vx, vy, vz), kind });
      if (this.phase === 'kickoff' || this.phase === 'restart') { this.phase = 'play'; this.restart = null; }
    }
    groundPassSpeed(d) { return clamp(Math.sqrt(5.5 ** 2 + 2 * 3.2 * d), 8, 30); }
    passTo(p, q, opts = {}) {
      const lead = opts.through ? 1 : 0.35;
      const d0 = hyp(q.x - p.x, q.z - p.z);
      const tEst = d0 / 15;
      let tx = q.x + q.vx * tEst * lead * 2, tz = q.z + q.vz * tEst * lead * 2;
      if (opts.through) { const dq = this.dir(q.team); tx += dq * 7; tx = clamp(tx, -HL + 2, HL - 2); tz = clamp(tz, -HW + 2, HW - 2); }
      const err = (1 - p.skill) * 0.08 + (this.settings.difficulty < 1 && !p.human ? .03 : 0);
      let dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz) || 1;
      const ang = Math.atan2(dz, dx) + rnd(-err, err);
      p.face = ang;
      this.stats.passes[p.team]++;
      this.pendingPass = { team: p.team, from: p.i };
      this.ball.intended = q.i;
      if (opts.lob || p.role === 'GK' && d > 30) {
        const T = 0.55 + d * 0.03;
        const vh = d / T * 1.06;
        this.release(p, Math.cos(ang) * vh, G * T / 2, Math.sin(ang) * vh, 'lob');
      } else {
        const v = this.groundPassSpeed(d) * (opts.through ? 1.05 : 1);
        this.release(p, Math.cos(ang) * v, 0, Math.sin(ang) * v, 'pass');
      }
    }
    lobToPoint(p, tx, tz) {
      const dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz) || 1;
      const T = 0.6 + d * 0.028, vh = d / T * 1.05, ang = Math.atan2(dz, dx) + rnd(-.04, .04);
      p.face = ang;
      this.stats.passes[p.team]++; this.pendingPass = { team: p.team, from: p.i };
      this.ball.intended = -1;
      this.release(p, Math.cos(ang) * vh, G * T / 2, Math.sin(ang) * vh, 'lob');
    }
    shoot(p, power, aim) {
      const d = this.dir(p.team), gx = d * HL;
      // aim: -1..1 lateral (in team's frame: +1 = left post from shooter view)
      let tz = aim == null ? (Math.random() < .5 ? -1 : 1) * rnd(1.6, 3.2) : clamp(aim, -1, 1) * 3.1;
      const dist = hyp(gx - p.x, tz - p.z);
      const pressure = this.pressureOn(p);
      const human = !!p.human;
      const skill = human ? 0.95 : (0.8 + this.settings.difficulty * 0.08) * p.skill;
      const spread = (0.05 + power * 0.09 + (pressure < 2 ? 0.07 : 0)) * (1.25 - skill) + dist * 0.0012;
      const ang = Math.atan2(tz - p.z, gx - p.x) + rnd(-spread, spread);
      const v = 15 + power * 16;
      const T = dist / v;
      const targetY = rnd(0.3, 1.6) + power * rnd(0, 1.4) - 0.3;
      const vy = clamp((targetY - BR + 0.5 * G * T * T) / Math.max(T, .12), 0.5, 14) + rnd(-.4, .8) * power;
      p.face = ang;
      this.stats.shots[p.team]++;
      this.ball.intended = -1;
      this.release(p, Math.cos(ang) * v, vy, Math.sin(ang) * v, 'shot');
      this.feed(`${p.name} бьёт по воротам!`);
      this.shotPending = { team: p.team, p: p.i, t: 0 };
    }
    pressureOn(p) {
      let m = 99;
      for (const q of this.players) if (q.team !== p.team) m = Math.min(m, hyp(q.x - p.x, q.z - p.z));
      return m;
    }
    passSafety(p, tx, tz, lob) {
      // positive = seconds of margin before the first opponent can reach the ball's path
      const dx = tx - p.x, dz = tz - p.z, dist = hyp(dx, dz) || 1;
      const v0 = lob ? dist / (0.55 + dist * 0.03) : this.groundPassSpeed(dist);
      let margin = 9;
      for (let k = 1; k <= 6; k++) {
        const f = k / 6, s = dist * f;
        if (lob && f < 0.8) continue;
        const tb = lob ? s / v0 : (v0 - Math.sqrt(Math.max(0.01, v0 * v0 - 2 * 3.2 * s))) / 3.2;
        const px = p.x + dx * f, pz = p.z + dz * f;
        for (const o of this.players) {
          if (o.team === p.team) continue;
          const to = Math.max(0, hyp(o.x - px, o.z - pz) - 1.1) / 7.5 + 0.15;
          margin = Math.min(margin, to - tb);
        }
      }
      return margin;
    }
    bestPassTarget(p, dirx, dirz, through) {
      let best = null, bs = -1e9;
      const d = this.dir(p.team);
      for (const q of this.players) {
        if (q.team !== p.team || q === p) continue;
        const dx = q.x - p.x, dz = q.z - p.z, dist = hyp(dx, dz);
        if (dist < 3 || dist > 55) continue;
        let s = 0;
        if (dirx != null) {
          const cos = (dx * dirx + dz * dirz) / dist;
          if (cos < 0.35) continue;
          s += cos * 30 - dist * 0.25;
        } else {
          s += (dx * d) * 0.55 - Math.max(0, dist - 22) * 0.4;
        }
        let tx = q.x, tz = q.z;
        if (through) { tx += d * 7; }
        const lob = dist > 30;
        const safe = this.passSafety(p, tx, tz, lob);
        if (dirx == null && safe < 0.05) continue;
        s += clamp(safe, -1, 1.2) * (dirx != null ? 6 : 14);
        if (q.role === 'GK') s -= dirx != null ? 6 : 25;
        if (through) s += (q.role === 'FW' ? 6 : 0) + q.vx * d;
        if (s > bs) { bs = s; best = q; }
      }
      return { q: best, score: bs };
    }

    /* ---------- update ---------- */
    step(dt) {
      if (this.paused || this.phase === 'pre' || this.phase === 'fulltime') return;
      this.phaseT += dt;
      const ph = this.phase;
      if (ph === 'goal') {
        this.updatePlayers(dt); this.updateBall(dt);
        if (this.phaseT > 3.4) this.setupKickoff(this.restart.team);
        return;
      }
      if (ph === 'halftime') { if (this.phaseT > 4) { this.half = 2; this.time = 0; this.setupKickoff(1); this.log('Начался второй тайм', true); } return; }
      if (ph === 'play' || ph === 'restart') {
        this.time += dt;
        if (this.time >= this.settings.halfLen && ph === 'play' && !(this.ball.shot && this.shotPending)) { this.endHalf(); return; }
        if (this.time >= this.settings.halfLen + 6) { this.endHalf(); return; }
      }
      if (this.ball.owner >= 0) { this.stats.poss[this.players[this.ball.owner].team] += dt; this.lastPoss = this.players[this.ball.owner].team; }
      this.handleHumans(dt);
      this.updateAI(dt);
      this.updatePlayers(dt);
      this.updateBall(dt);
      if (this.phase === 'kickoff' || this.phase === 'restart') this.updateRestart(dt);
    }

    handleHumans(dt) {
      const b = this.ball;
      for (const h of this.humans.values()) {
        const inp = h.input || {}, prev = h.prev;
        const pressed = k => inp[k] && !prev[k];
        h.prev = { ...inp };
        if (h.player < 0) continue;
        const p = this.players[h.player];
        const has = b.owner === p.i;
        const mv = hyp(inp.mx || 0, inp.mz || 0);
        const ax = mv > .15 ? inp.mx / Math.max(1, mv) : null, az = mv > .15 ? inp.mz / Math.max(1, mv) : null;
        const isTaker = (this.phase === 'kickoff' || this.phase === 'restart') && this.restart && this.restart.taker === p.i;
        if ((this.phase === 'kickoff' || this.phase === 'restart') && !isTaker) {
          if (pressed('pass') && this.restart && this.restart.team !== h.team) this.switchHuman(h);
        }
        if (isTaker) {
          if (ax != null) p.face = Math.atan2(az, ax);
          if (pressed('pass') || pressed('through')) this.takerAction(p, 'pass', ax, az, pressed('through'));
          else if (pressed('lob')) this.takerAction(p, 'lob', ax, az);
          else if (inp.shoot) { h.charging = true; h.charge = Math.min(1, h.charge + dt); }
          else if (h.charging) { h.charging = false; this.takerAction(p, this.restart.type === 'kickoff' ? 'pass' : 'long', ax, az, false, h.charge); h.charge = 0; }
          continue;
        }
        if (this.phase !== 'play') { h.charging = false; h.charge = 0; continue; }
        if (has && !b.inHands) {
          if (pressed('pass')) { this.humanPass(p, ax, az, false, false); continue; }
          if (pressed('through')) { this.humanPass(p, ax, az, true, false); continue; }
          if (pressed('lob')) { this.humanPass(p, ax, az, false, true); continue; }
          if (inp.shoot) { h.charging = true; h.charge = Math.min(1, h.charge + dt * 1.1); }
          else if (h.charging) {
            this.shoot(p, Math.max(.15, h.charge), az != null ? clamp(az * 1.3, -1, 1) : null);
            h.charging = false; h.charge = 0;
          }
        } else {
          if (h.charging && !inp.shoot) { h.charging = false; h.charge = 0; }
          if (pressed('pass')) this.switchHuman(h);
          if (pressed('shoot') && p.st === ST.N && !b.dead) {
            p.st = ST.SLIDE; p.stT = 0.55;
            const f = ax != null ? Math.atan2(az, ax) : p.face;
            p.face = f; p.vx = Math.cos(f) * 9; p.vz = Math.sin(f) * 9;
            this.emit({ k: 'slide', p: p.i });
          }
        }
      }
    }
    humanPass(p, ax, az, through, lob) {
      const dx = ax != null ? ax : Math.cos(p.face), dz = ax != null ? az : Math.sin(p.face);
      const { q } = this.bestPassTarget(p, dx, dz, through);
      if (q) this.passTo(p, q, { through, lob });
      else {
        // pass into space
        const d = lob ? 28 : 16;
        if (lob) this.lobToPoint(p, p.x + dx * d, p.z + dz * d);
        else { const v = this.groundPassSpeed(d); p.face = Math.atan2(dz, dx); this.stats.passes[p.team]++; this.pendingPass = { team: p.team, from: p.i }; this.ball.intended = -1; this.release(p, dx * v, 0, dz * v, 'pass'); }
      }
    }
    takerAction(p, kind, ax, az, through, power) {
      const r = this.restart; if (!r) return;
      const d = this.dir(p.team);
      if (r.type === 'corner' && kind !== 'pass') {
        const tx = d * (HL - rnd(7, 12)), tz = rnd(-5, 5) + (ax != null ? az * 4 : 0);
        this.lobToPoint(p, tx, tz); return;
      }
      if (r.type === 'throw') {
        const dx = ax != null ? ax : Math.cos(p.face), dz = ax != null ? az : Math.sin(p.face);
        const { q } = this.bestPassTarget(p, dx, dz, false);
        const tgt = q || { x: p.x + dx * 12, z: p.z + dz * 12, vx: 0, vz: 0, i: -1 };
        const dist = Math.min(22, hyp(tgt.x - p.x, tgt.z - p.z)), ang = Math.atan2(tgt.z - p.z, tgt.x - p.x);
        const T = 0.45 + dist * 0.035, vh = dist / T;
        this.ball.y = 2.0; this.ball.intended = q ? q.i : -1; p.face = ang;
        this.stats.passes[p.team]++; this.pendingPass = { team: p.team, from: p.i };
        this.release(p, Math.cos(ang) * vh, Math.max(1, (G * T / 2) - 2 / T), Math.sin(ang) * vh, 'throw');
        return;
      }
      if (r.type === 'goalkick' && kind !== 'pass') {
        const mates = this.players.filter(q => q.team === p.team && q.role !== 'GK');
        const tgt = mates.sort((a, b) => Math.abs((a.x * d) - (-5)) - Math.abs((b.x * d) - (-5)))[0];
        this.lobToPoint(p, tgt.x + d * 3, tgt.z); return;
      }
      if (kind === 'lob' || kind === 'long') {
        const dx = ax != null ? ax : Math.cos(p.face), dz = ax != null ? az : Math.sin(p.face);
        const { q } = this.bestPassTarget(p, dx, dz, false);
        if (q) this.passTo(p, q, { lob: true }); else this.lobToPoint(p, p.x + dx * 30, p.z + dz * 30);
        return;
      }
      this.humanPass(p, ax, az, !!through, false);
    }
    updateRestart(dt) {
      const r = this.restart; if (!r) return;
      const p = this.players[r.taker];
      // keep taker on the spot
      const b = this.ball;
      if (r.type === 'throw') { p.x = b.x; p.z = Math.sign(b.z) * (HW + 0.35); p.vx = p.vz = 0; b.y = 2.0; }
      else { p.vx = p.vz = 0; b.x = r.type === 'kickoff' ? 0 : r.x; b.z = r.type === 'kickoff' ? 0 : r.z; b.y = BR;
        p.x = b.x - Math.cos(p.face) * 0.6; p.z = b.z - Math.sin(p.face) * 0.6; }
      const human = p.human && this.humans.get(p.human);
      const wait = r.type === 'kickoff' ? 1.4 : r.type === 'goalkick' ? 2.0 : 1.6;
      if (human && this.phaseT < 4) return;
      if (this.phaseT < wait) return;
      this.aiRestart(p, r);
    }
    aiRestart(p, r) {
      const d = this.dir(p.team);
      if (r.type === 'kickoff') {
        const mates = this.players.filter(q => q.team === p.team && q !== p && q.role !== 'GK').sort((a, b) => this.dist2(a, p) - this.dist2(b, p));
        this.passTo(p, mates[0]); return;
      }
      if (r.type === 'corner') {
        if (Math.random() < .2) { const { q } = this.bestPassTarget(p, null, null); if (q && this.dist2(q, p) < 400) { this.passTo(p, q); return; } }
        this.lobToPoint(p, d * (HL - rnd(6, 12)), rnd(-6, 6)); return;
      }
      if (r.type === 'throw') { this.takerAction(p, 'pass', null, null); return; }
      if (r.type === 'goalkick') {
        if (Math.random() < .35) { const { q } = this.bestPassTarget(p, null, null); if (q && this.pressureOn(q) > 8 && this.dist2(q, p) < 900) { this.passTo(p, q); return; } }
        this.takerAction(p, 'long', null, null); return;
      }
    }

    /* ---------- AI ---------- */
    updateAI(dt) {
      const b = this.ball, P = this.players;
      const owner = b.owner >= 0 ? P[b.owner] : null;
      const possTeam = owner ? owner.team : this.lastPoss;
      const diff = this.settings.difficulty;
      const restartMode = this.phase !== 'play';
      // chasers
      const role = new Map();
      if (!restartMode) for (let t = 0; t < 2; t++) {
        const ms = P.filter(p => p.team === t && p.role !== 'GK' && p.st !== ST.DOWN);
        if (!owner || owner.team !== t) {
          let ranked = ms.map(p => ({ p, ic: this.interceptFor(p, 7.6 * p.pace) })).sort((a, b2) => a.ic.t - b2.ic.t);
          if (!owner) {
            const intended = b.intended >= 0 ? P[b.intended] : null;
            if (intended && intended.team === t) { role.set(intended.i, { k: 'chase', ic: this.interceptFor(intended, 8) }); ranked = ranked.filter(r => r.p !== intended); }
            else if (ranked[0]) role.set(ranked[0].p.i, { k: 'chase', ic: ranked[0].ic });
            if (ranked[1] && ranked[1].ic.t < 1.2 && !(intended && intended.team === t)) role.set(ranked[1].p.i, { k: 'chase', ic: ranked[1].ic });
          } else {
            const near = ms.sort((a, b2) => this.dist2(a, owner) - this.dist2(b2, owner));
            if (near[0]) role.set(near[0].i, { k: 'press' });
            if (near[1] && (diff >= 1 || this.dist2(near[1], owner) < 100)) role.set(near[1].i, { k: 'cover' });
          }
        } else {
          // support runner near carrier
          const near = ms.filter(p => p !== owner).sort((a, b2) => this.dist2(a, owner) - this.dist2(b2, owner));
          if (near[0]) role.set(near[0].i, { k: 'support' });
        }
      }
      // last defender line per team (in that team's attack frame)
      const lastLine = [0, 0];
      for (let t = 0; t < 2; t++) {
        const d = this.dir(t ^ 1);
        const xs = P.filter(p => p.team === t && p.role !== 'GK').map(p => p.x * d);
        lastLine[t] = Math.min(...xs);
      }
      for (const p of P) {
        const d = this.dir(p.team);
        p.decideT -= dt;
        p.sprint = false; p.speedMode = 0.7;
        if (p.st !== ST.N) continue;
        if (p.role === 'GK') { this.aiKeeper(p, dt); continue; }
        if (p.human) continue;
        if (owner === p && !restartMode) { this.aiCarrier(p, dt); continue; }
        const r = role.get(p.i);
        if (r && r.k === 'chase') { p.tx = r.ic.x; p.tz = r.ic.z; p.speedMode = 1; p.sprint = r.ic.t < 2.2; continue; }
        if (r && r.k === 'press') {
          const og = -d * HL;
          const toGoal = hyp(og - owner.x, owner.z) || 1;
          p.tx = owner.x + (og - owner.x) / toGoal * 0.9; p.tz = owner.z + (-owner.z) / toGoal * 0.9;
          p.speedMode = 1; p.sprint = this.dist2(p, owner) > 9 && diff > 0;
          if (this.dist2(p, owner) < 1.6 && !b.inHands && !b.dead && owner.immune <= 0) {
            const rate = 0.9 + diff * 0.7 + (this.humansOf(owner.team).length ? 0.4 : 0);
            if (Math.random() < rate * dt) this.tackle(p, owner, false);
          }
          continue;
        }
        if (r && r.k === 'cover') {
          const og = -d * HL;
          p.tx = owner.x + (og - owner.x) * 0.28; p.tz = owner.z * 0.7; p.speedMode = .9; continue;
        }
        // formation
        const bax = b.x * d / HL, baz = b.z * d / HW;
        const att = possTeam === p.team;
        const m = this.tactics[p.team].m - 1;
        let ax = p.bx * 0.72 + 0.12 + bax * 0.42 + m * 0.08 + (att ? 0.2 : -0.12);
        if (p.role === 'DF') ax = Math.min(ax, bax + (att ? 0.05 : -0.04));
        if (p.role === 'FW' && att) ax += 0.08;
        let az = p.bz * (att ? 1.05 : 0.72) + baz * (att ? 0.18 : 0.32);
        if (r && r.k === 'support' && owner) {
          const ox = owner.x * d / HL, oz = owner.z * d / HW;
          ax = ox + (p.bx > -.3 ? 0.18 : 0.06); az = oz + (p.bz >= oz * .8 ? 0.28 : -0.28);
        }
        // offside-ish cap for attackers
        const line = Math.max(lastLine[p.team ^ 1] / HL, bax);
        if (att) ax = Math.min(ax, line - 0.01);
        ax = clamp(ax, -0.9, 0.9); az = clamp(az, -0.93, 0.93);
        // corners: crowd the box
        if (restartMode && this.restart && this.restart.type === 'corner') {
          const atk = this.restart.team === p.team;
          if (atk && (p.role === 'FW' || p.role === 'DF' && p.k % 2 === 0 || p.k === 8)) { ax = (HL - rnd(5, 12)) / HL; az = (p.k * 0.13 % 0.6) - 0.3; }
          if (!atk && p.role !== 'FW') { ax = -(HL - 5 - (p.k % 3) * 3) / HL; az = ((p.k * 0.21) % 0.7) - 0.35; }
        }
        const wob = Math.sin(this.time * 0.6 + p.wander) * 1.2;
        p.tx = ax * HL * d + wob; p.tz = az * HW * d + Math.cos(this.time * .5 + p.wander) * 1.0;
        const far = hyp(p.tx - p.x, p.tz - p.z);
        p.speedMode = far > 10 ? 0.95 : far > 3 ? 0.7 : 0.45;
        if (restartMode && this.restart && this.restart.type === 'kickoff') { p.tx = p.kx; p.tz = p.kz; p.speedMode = .5; }
      }
    }
    aiCarrier(p, dt) {
      const b = this.ball, d = this.dir(p.team), gx = d * HL;
      const diff = this.settings.difficulty;
      const goalD = hyp(gx - p.x, p.z);
      const pressure = this.pressureOn(p);
      // default: dribble toward goal, avoid opponents
      let sx = gx - p.x, sz = (Math.abs(p.z) > 12 && goalD > 30 ? p.z * 0.9 : 0) - p.z;
      let n = hyp(sx, sz) || 1; sx /= n; sz /= n;
      for (const o of this.players) {
        if (o.team === p.team) continue;
        const dx = p.x - o.x, dz = p.z - o.z, dd = hyp(dx, dz);
        if (dd < 7 && dd > .01) {
          const ahead = (-dx * sx + -dz * sz) / dd;
          if (ahead > -0.2) { const w = (7 - dd) / 7 * 1.6; sx += dx / dd * w * 0.6; sz += dz / dd * w; }
        }
      }
      if (Math.abs(p.z) > HW - 4) sz -= Math.sign(p.z) * 1.2;
      n = hyp(sx, sz) || 1;
      p.tx = p.x + sx / n * 5; p.tz = p.z + sz / n * 5;
      p.speedMode = 0.95; p.sprint = pressure > 3 && p.stamina > .35;
      if (p.decideT > 0) return;
      p.decideT = [0.45, 0.3, 0.2][diff] + rnd(0, .15);
      if (p.immune > 0.2) return;
      // shoot?
      const angleOk = Math.abs(p.z) < 18 + Math.max(0, 20 - goalD);
      if (angleOk && (goalD < 13 || (goalD < 24 && (pressure > 3 || Math.random() < .35)) || (goalD < 30 && Math.random() < .07 * diff))) {
        const power = clamp(goalD / 26, .35, 1);
        const gk = this.players.find(q => q.team !== p.team && q.role === 'GK');
        const aim = gk ? -(Math.sign(gk.z) || (Math.random() < .5 ? 1 : -1)) * rnd(.55, .95) : null;
        this.shoot(p, power, aim);
        return;
      }
      // cross from wide areas near byline
      if ((p.x * d) > HL - 18 && Math.abs(p.z) > PEN_Z - 4 && Math.random() < .55) {
        const box = this.players.filter(q => q.team === p.team && q !== p && (q.x * d) > HL - 18 && Math.abs(q.z) < 12);
        if (box.length) { const q = box[Math.floor(Math.random() * box.length)]; this.lobToPoint(p, q.x + q.vx * .4, q.z); return; }
      }
      const { q, score } = this.bestPassTarget(p, null, null, Math.random() < .3);
      const progress = q ? (q.x - p.x) * d : 0;
      const wantPass = pressure < 2.2 ? 0.9 : pressure < 4.5 ? 0.45 : (progress > 12 ? 0.25 : 0.06);
      if (q && Math.random() < wantPass) {
        const dist = hyp(q.x - p.x, q.z - p.z);
        const lob = dist > 30 && Math.random() < .6;
        this.passTo(p, q, { through: q.role === 'FW' && Math.random() < .4, lob });
      }
    }
    aiKeeper(p, dt) {
      const b = this.ball, d = this.dir(p.team), gx = -d * HL;
      const diff = this.settings.difficulty;
      if (b.owner === p.i) {
        p.tx = p.x; p.tz = p.z;
        if (this.phase !== 'play') return;
        p.holdT = (p.holdT || 0) + dt;
        if (p.holdT > 1.2) {
          p.holdT = 0;
          const { q } = this.bestPassTarget(p, null, null);
          if (q && hyp(q.x - p.x, q.z - p.z) < 35 && this.pressureOn(q) > 6) this.passTo(p, q);
          else { const mates = this.players.filter(m => m.team === p.team && m.role !== 'GK').sort((a, c) => (c.x * d) - (a.x * d)); const t = mates[2 + Math.floor(Math.random() * 3)] || mates[0]; this.lobToPoint(p, t.x, t.z); }
        }
        return;
      }
      p.holdT = 0;
      // incoming shot?
      const towards = b.vx * -d > 4 && b.owner < 0;
      let tz = clamp(b.z * (1 - clamp(hyp(b.x - gx, b.z) / 60, 0, 1)) * 0.5, -GW + 0.5, GW - 0.5);
      let tx = gx + d * clamp(1 + hyp(b.x - gx, b.z) * 0.04, 1, 3.5);
      p.speedMode = 0.8;
      if (towards) {
        const t = (p.x - b.x) / b.vx;
        if (t > 0 && t < 2) {
          const zc = b.z + b.vz * t;
          const yc = b.y + b.vy * t - G * t * t / 2;
          if (Math.abs(zc) < GW + 1.5) {
            tz = clamp(zc, -GW - 0.5, GW + 0.5); tx = p.x; p.speedMode = 1.25;
            p.reactT = (p.reactT || 0) + dt;
            const react = [0.26, 0.17, 0.11][diff];
            if (p.reactT > react && Math.abs(zc - p.z) > 1.1 && t < 0.7 && p.st === ST.N) {
              p.st = ST.DIVE; p.stT = 0.9; p.diveDir = Math.sign(zc - p.z); p.diveH = clamp(yc, 0.2, 2.3);
              p.vz = p.diveDir * (4.2 + diff * 0.4); p.vx = 0;
              this.emit({ k: 'dive', p: p.i });
            }
          }
        }
      } else p.reactT = 0;
      // rush out for a loose ball in the box
      if (b.owner < 0 && !towards && Math.abs(b.x) > PEN_X && Math.sign(b.x) === -d && Math.abs(b.z) < PEN_Z && b.y < 1.5) {
        const mine = this.interceptFor(p, 7);
        let opp = 9;
        for (const o of this.players) if (o.team !== p.team) opp = Math.min(opp, this.interceptFor(o, 7.5).t);
        if (mine.t < opp + 0.2) { tx = mine.x; tz = mine.z; p.speedMode = 1.1; }
      }
      if (b.owner >= 0 && this.players[b.owner].team !== p.team) {
        const o = this.players[b.owner];
        const od = hyp(o.x - gx, o.z);
        if (od < 14 && Math.abs(o.z) < PEN_Z) { tx = gx + (o.x - gx) * 0.35; tz = o.z * 0.4; p.speedMode = 1; if (od < 9 && this.dist2(p, o) < 2.2 && Math.random() < dt * 2) this.tackle(p, o, false); }
      }
      p.tx = tx; p.tz = tz;
    }
    tackle(p, carrier, slide) {
      const b = this.ball;
      if (b.owner !== carrier.i || b.inHands) return;
      const fromBehind = Math.abs(angDiff(carrier.face, Math.atan2(carrier.z - p.z, carrier.x - p.x))) < 0.8;
      const skill = carrier.human ? 0.9 : carrier.skill;
      let chance = (slide ? 0.75 : 0.55) - skill * 0.15 - (fromBehind ? 0.2 : 0) + (carrier.sprint ? 0.1 : 0);
      if (Math.random() < chance) {
        this.stats.tackles[p.team]++;
        carrier.immune = 0; carrier.st = ST.DOWN; carrier.stT = slide ? 0.9 : 0.35;
        if (!slide && Math.random() < .55) { this.takePossession(p); this.feed(`${p.name} отбирает мяч`); }
        else {
          b.owner = -1; const a = p.face + rnd(-.6, .6), v = rnd(3, 7);
          b.vx = Math.cos(a) * v; b.vz = Math.sin(a) * v; b.vy = rnd(0, 1.5); b.lastTouch = p.team; b.intended = -1;
          this.emit({ k: 'tackle', p: p.i });
          this.feed(slide ? `Подкат! ${p.name} выбивает мяч` : `${p.name} выбивает мяч`);
        }
      } else if (slide) {
        // missed slide — small chance of a stumble only
      } else { p.st = ST.DOWN; p.stT = 0.25; }
    }
    takePossession(p) {
      const b = this.ball;
      const prevTeam = b.lastTouch, prevOwner = b.owner;
      if (this.pendingPass) {
        if (this.pendingPass.team === p.team && this.pendingPass.from !== p.i) this.stats.passOk[p.team]++;
        this.pendingPass = null;
      }
      b.owner = p.i; b.vx = b.vy = b.vz = 0; b.y = BR; b.lastTouch = p.team; b.intended = -1; b.shot = false;
      p.immune = 0.45;
      this.shotPending = null;
      if (p.role === 'GK' && Math.abs(p.x) > PEN_X - 0.5 && Math.abs(p.z) < PEN_Z && Math.sign(p.x) === -this.dir(p.team)) { b.inHands = true; p.holdT = 0; }
      else b.inHands = false;
      // human control follows the ball
      const hs = this.humansOf(p.team);
      if (hs.length && !p.human && p.role !== 'GK') {
        const kicker = this.players[b.lastKicker];
        let h = kicker && kicker.team === p.team && kicker.human ? this.humans.get(kicker.human) : null;
        if (!h) h = hs.sort((a, c) => this.dist2(this.players[a.player], p) - this.dist2(this.players[c.player], p))[0];
        this.control(h, p);
      }
      if (prevTeam !== p.team && prevOwner < 0) {
        for (const h of this.humansOf(p.team ^ 1)) {
          const mp = this.players[h.player];
          if (mp && this.dist2(mp, p) > 400) this.switchHuman(h);
        }
      }
    }

    /* ---------- physics ---------- */
    updatePlayers(dt) {
      const b = this.ball, P = this.players;
      const celebrating = this.phase === 'goal';
      for (const p of P) {
        p.kickCd = Math.max(0, p.kickCd - dt);
        p.immune = Math.max(0, p.immune - dt);
        if (p.st !== ST.N && p.st !== ST.CELEB) {
          p.stT -= dt;
          if (p.st === ST.SLIDE) {
            p.vx *= 1 - dt * 2.2; p.vz *= 1 - dt * 2.2;
            if (b.owner >= 0 && b.owner !== p.i && P[b.owner].team !== p.team && !b.inHands && !b.dead) {
              if (hyp(b.x - p.x - Math.cos(p.face) * .6, b.z - p.z - Math.sin(p.face) * .6) < 1.3) { this.tackle(p, P[b.owner], true); p.stT = Math.min(p.stT, .3); }
            } else if (b.owner < 0 && b.y < .6 && hyp(b.x - p.x, b.z - p.z) < 1.4 && p.kickCd <= 0) {
              const v = 6 + hyp(p.vx, p.vz) * .4; b.vx = Math.cos(p.face) * v; b.vz = Math.sin(p.face) * v; b.vy = .8; b.lastTouch = p.team; p.kickCd = .3; this.emit({ k: 'kick', p: p.i, power: v, kind: 'block' });
            }
            if (p.stT <= 0) { p.st = ST.DOWN; p.stT = 0.45; }
          } else if (p.st === ST.DIVE) {
            p.vz *= 1 - dt * 1.4;
            if (p.stT <= 0) { p.st = ST.DOWN; p.stT = 0.5; }
          } else if (p.stT <= 0) p.st = ST.N;
          if (p.st === ST.DOWN) { p.vx *= 1 - dt * 6; p.vz *= 1 - dt * 6; }
          p.x += p.vx * dt; p.z += p.vz * dt;
          continue;
        }
        let tvx = 0, tvz = 0;
        const has = b.owner === p.i;
        const top = (p.sprint ? 8.7 : 7.4) * p.pace * (0.72 + 0.28 * p.stamina) * (has ? 0.9 : 1);
        if (celebrating) {
          const scorerTeam = this.restart && this.restart.team ^ 1;
          if (p.team === scorerTeam && p.role !== 'GK') { const s = P[this.lastScorer] || p; p.tx = s.x + Math.cos(p.i) * 2; p.tz = s.z + Math.sin(p.i) * 2; p.speedMode = .6; }
          else { p.tx = p.x; p.tz = p.z; }
        }
        const h = p.human && this.humans.get(p.human);
        if (h && !celebrating) {
          const inp = h.input || {};
          const m = Math.min(1, hyp(inp.mx || 0, inp.mz || 0));
          const isTaker = this.restart && this.restart.taker === p.i && this.phase !== 'play';
          if (m > 0.1 && !isTaker) {
            p.sprint = !!inp.sprint && p.stamina > 0.05;
            const sp = (p.sprint ? 8.7 : 7.2) * p.pace * (0.72 + 0.28 * p.stamina) * (has ? 0.9 : 1) * m;
            const n = hyp(inp.mx, inp.mz); tvx = inp.mx / n * sp; tvz = inp.mz / n * sp;
          }
        } else {
          const dx = p.tx - p.x, dz = p.tz - p.z, d = hyp(dx, dz);
          if (d > 0.35) {
            const sp = Math.min(top * (p.speedMode || .7) * (p.sprint ? 1 : 1), d * 2.2 + 0.5);
            tvx = dx / d * sp; tvz = dz / d * sp;
          }
        }
        const acc = has ? 9 : 12;
        p.vx += clamp(tvx - p.vx, -acc * dt, acc * dt);
        p.vz += clamp(tvz - p.vz, -acc * dt, acc * dt);
        const sp = hyp(p.vx, p.vz);
        if (sp > 0.4) {
          const want = Math.atan2(p.vz, p.vx);
          const turn = (has ? 7 : 11) * dt;
          p.face += clamp(angDiff(p.face, want), -turn, turn);
        } else if (!has && !h && this.phase !== 'restart' && this.phase !== 'kickoff') {
          const want = Math.atan2(b.z - p.z, b.x - p.x);
          p.face += clamp(angDiff(p.face, want), -4 * dt, 4 * dt);
        }
        p.x += p.vx * dt; p.z += p.vz * dt;
        p.stamina = clamp(p.stamina + (p.sprint && sp > 6 ? -0.07 : sp > 5 ? 0.004 : 0.03) * dt, 0, 1);
      }
      // separation
      for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
        const a = P[i], c = P[j], dx = c.x - a.x, dz = c.z - a.z, d = hyp(dx, dz);
        if (d < 0.75 && d > 1e-4) { const push = (0.75 - d) / 2, nx = dx / d, nz = dz / d; a.x -= nx * push; a.z -= nz * push; c.x += nx * push; c.z += nz * push; }
      }
      for (const p of P) { p.x = clamp(p.x, -HL - 4, HL + 4); p.z = clamp(p.z, -HW - 3, HW + 3); }
    }
    updateBall(dt) {
      const b = this.ball, P = this.players;
      if (b.owner >= 0) {
        const p = P[b.owner];
        if (b.inHands || p.role === 'GK' && b.inHands) { b.x = p.x + Math.cos(p.face) * .35; b.z = p.z + Math.sin(p.face) * .35; b.y = 1.1; b.vx = p.vx; b.vz = p.vz; b.vy = 0; return; }
        if (b.dead) return;
        const sp = hyp(p.vx, p.vz);
        const reach = 0.55 + sp * (p.sprint ? 0.11 : 0.06);
        const tx = p.x + Math.cos(p.face) * reach, tz = p.z + Math.sin(p.face) * reach;
        const k = Math.min(1, dt * 14);
        const nx = b.x + (tx - b.x) * k, nz = b.z + (tz - b.z) * k;
        b.vx = (nx - b.x) / dt; b.vz = (nz - b.z) / dt;
        b.x = nx; b.z = nz; b.y = BR; b.vy = 0;
        b.spin += sp * dt / BR;
        this.checkOut();
        return;
      }
      // free ball
      const sub = 2, h = dt / sub;
      for (let s = 0; s < sub; s++) {
        const air = b.y > BR + 0.02 || b.vy > 0.1;
        if (air) {
          b.vy -= G * h;
          const drag = 0.012 * hyp(b.vx, b.vy, b.vz);
          b.vx *= 1 - drag * h; b.vz *= 1 - drag * h; b.vy *= 1 - drag * h * .5;
        } else {
          const sp = hyp(b.vx, b.vz);
          if (sp > 0) { const ns = Math.max(0, sp - (3.0 + 0.012 * sp * sp) * h); b.vx *= ns / sp; b.vz *= ns / sp; }
        }
        b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
        if (b.y < BR) { b.y = BR; if (b.vy < -1.2) { b.vy = -b.vy * 0.52; b.vx *= .86; b.vz *= .86; if (b.vy > 2) this.emit({ k: 'bounce' }); } else b.vy = 0; }
        this.goalFrame();
      }
      b.spin += hyp(b.vx, b.vz) * dt / BR;
      if (b.inNet) return;
      this.checkOut();
      if (this.phase !== 'play') return;
      // control / interception
      let best = null, bd = 1e9;
      for (const p of P) {
        if (p.kickCd > 0 || p.st === ST.DOWN || p.st === ST.SLIDE) continue;
        const isGK = p.role === 'GK';
        const inBox = Math.abs(p.x) > PEN_X - 0.5 && Math.abs(p.z) < PEN_Z && Math.sign(p.x) === -this.dir(p.team);
        const reachY = isGK && inBox ? (p.st === ST.DIVE ? 2.6 : 2.5) : 1.9;
        const reach = isGK && inBox ? (p.st === ST.DIVE ? 1.45 : 1.05) : 0.85;
        if (b.y > reachY) continue;
        const cy = isGK && p.st === ST.DIVE ? p.diveH || 1 : (b.y > 1 ? 1.5 : b.y);
        const d = hyp(b.x - p.x, b.z - p.z, (b.y - cy) * 0.6);
        if (d < reach && d < bd) { bd = d; best = p; }
      }
      if (!best) return;
      const sp = hyp(b.vx, b.vy, b.vz);
      const isGK = best.role === 'GK' && Math.abs(best.x) > PEN_X - .5 && Math.abs(best.z) < PEN_Z && Math.sign(best.x) === -this.dir(best.team);
      if (isGK && this.shotPending && this.shotPending.team !== best.team) {
        const diff = this.settings.difficulty;
        const catchP = clamp(1.25 - sp / 26 + diff * 0.06 - (best.st === ST.DIVE ? 0.25 : 0), 0.1, 0.95);
        this.stats.onTarget[this.shotPending.team]++;
        this.shotPending = null;
        if (Math.random() < catchP) { this.takePossession(best); this.feed(`${best.name} забирает мяч`); this.emit({ k: 'save', p: best.i, caught: true }); }
        else {
          const d = this.dir(best.team);
          b.vx = d * rnd(4, 9); b.vz = (Math.random() < .5 ? -1 : 1) * rnd(3, 9); b.vy = rnd(2, 6); b.lastTouch = best.team; best.kickCd = .5; b.shot = false;
          this.feed(`Сейв! ${best.name} отбивает`); this.emit({ k: 'save', p: best.i, caught: false });
        }
        return;
      }
      if (b.y > 1.1) {
        // header / chest: redirect
        const p = best;
        if (p.team !== b.lastTouch || true) {
          const d = this.dir(p.team), gx = d * HL;
          const nearGoal = hyp(gx - p.x, p.z) < 16 && Math.abs(p.z) < 14;
          const ang = nearGoal ? Math.atan2(rnd(-3, 3) - p.z, gx - p.x) : p.face + rnd(-.5, .5);
          const v = nearGoal ? rnd(11, 17) : rnd(6, 10);
          if (nearGoal) { this.stats.shots[p.team]++; this.shotPending = { team: p.team, p: p.i }; this.feed(`${p.name} — удар головой!`); }
          b.vx = Math.cos(ang) * v; b.vz = Math.sin(ang) * v; b.vy = nearGoal ? rnd(-1, 1.5) : rnd(1.5, 4);
          b.lastTouch = p.team; b.lastKicker = p.i; b.shot = nearGoal; b.intended = -1; p.kickCd = .35;
          this.emit({ k: 'header', p: p.i });
          if (this.pendingPass) { if (this.pendingPass.team === p.team) this.stats.passOk[p.team]++; this.pendingPass = null; }
        }
        return;
      }
      // first touch on fast balls may fail
      if (sp > 17 && !isGK && Math.random() < 0.5) {
        b.vx *= -0.3; b.vz = b.vz * .3 + rnd(-3, 3); b.vy = rnd(.5, 2.5); best.kickCd = .3; b.lastTouch = best.team; b.shot = false;
        this.emit({ k: 'kick', p: best.i, power: 6, kind: 'block' });
        if (this.shotPending && this.shotPending.team !== best.team) this.shotPending = null;
        return;
      }
      this.takePossession(best);
    }
    goalFrame() {
      const b = this.ball;
      for (const side of [-1, 1]) {
        const gx = side * HL;
        // posts
        for (const pz of [-GW, GW]) {
          const dx = b.x - gx, dz = b.z - pz, d = hyp(dx, dz);
          if (d < BR + 0.06 && b.y < GH + 0.06) {
            const nx = dx / d, nz = dz / d, vn = b.vx * nx + b.vz * nz;
            if (vn < 0) { b.vx -= 1.7 * vn * nx; b.vz -= 1.7 * vn * nz; this.emit({ k: 'post' }); this.feed('В штангу!'); }
          }
        }
        // crossbar
        if (Math.abs(b.z) < GW && Math.abs(b.x - gx) < BR + 0.06 && Math.abs(b.y - GH) < BR + 0.06) {
          const dy = b.y - GH, dx = b.x - gx, d = hyp(dx, dy) || 1;
          const vn = (b.vx * dx + b.vy * dy) / d;
          if (vn < 0) { b.vx -= 1.7 * vn * dx / d; b.vy -= 1.7 * vn * dy / d; this.emit({ k: 'post' }); this.feed('В перекладину!'); }
        }
        // net
        if (Math.sign(b.x) === side && Math.abs(b.x) > HL && Math.abs(b.z) < GW + 0.2 && b.y < GH) {
          if (Math.abs(b.x) > HL + 1.9) { b.x = side * (HL + 1.9); b.vx *= -0.15; b.vz *= .4; if (!b.netHit) { this.emit({ k: 'net' }); b.netHit = true; } }
          if (Math.abs(b.z) > GW - BR && Math.abs(b.x) > HL + 0.1) { b.z = Math.sign(b.z) * (GW - BR); b.vz *= -0.2; }
          if (b.y > GH - 0.3 && Math.abs(b.x) > HL + .1) { b.y = GH - 0.3; b.vy = -Math.abs(b.vy) * .2; }
        }
      }
    }
    checkOut() {
      const b = this.ball;
      if (this.phase !== 'play' || b.inNet) return;
      if (Math.abs(b.x) > HL + BR * 0.5) {
        const side = Math.sign(b.x);
        if (Math.abs(b.z) < GW - BR * 0.5 && b.y < GH) { this.goal(side); return; }
        if (b.owner >= 0) { b.owner = -1; }
        // which team defends this goal?
        const defTeam = this.dir(0) === side ? 1 : 0;
        if (this.shotPending) this.shotPending = null;
        if (b.lastTouch === defTeam) this.setRestart('corner', defTeam ^ 1, b.x, b.z);
        else this.setRestart('goalkick', defTeam, b.x, b.z);
        return;
      }
      if (Math.abs(b.z) > HW + BR * 0.5) {
        if (b.owner >= 0) b.owner = -1;
        this.setRestart('throw', b.lastTouch ^ 1, b.x, b.z);
      }
    }
    goal(side) {
      const b = this.ball;
      const scorerTeam = this.dir(0) === side ? 0 : 1;
      this.score[scorerTeam]++;
      const kicker = this.players[b.lastKicker];
      const own = kicker && kicker.team !== scorerTeam;
      if (this.shotPending && !own) this.stats.onTarget[scorerTeam]++;
      this.shotPending = null;
      b.inNet = true; b.netHit = false; b.owner = -1;
      this.lastScorer = kicker ? kicker.i : -1;
      this.phase = 'goal'; this.phaseT = 0;
      this.restart = { type: 'goal', team: scorerTeam ^ 1 };
      for (const p of this.players) if (p.team === scorerTeam && p.role !== 'GK') { p.st = ST.CELEB; p.stT = 3; }
      const who = kicker ? (own ? `${kicker.name} (автогол)` : kicker.name) : '';
      this.emit({ k: 'goal', team: scorerTeam, scorer: who, score: [...this.score] });
      this.emit({ k: 'banner', mini: `${ROSTERS[scorerTeam].name} · ${this.clockText()}`, title: 'ГОЛ!', sub: `${who}  ${this.score[0]} : ${this.score[1]}`, dur: 3 });
      this.log(`Гол! ${who} — ${this.score[0]}:${this.score[1]}`, true);
      // celebrations end
      for (const p of this.players) if (p.st === ST.CELEB) p.stT = 3;
    }

    /* ---------- network ---------- */
    snapshot() {
      const p = [];
      const r2 = v => Math.round(v * 100) / 100;
      for (const q of this.players) p.push(r2(q.x), r2(q.z), r2(q.face), r2(hyp(q.vx, q.vz)), q.st);
      const b = this.ball;
      const hs = [];
      for (const h of this.humans.values()) hs.push([h.id, h.player, h.team]);
      return {
        t: 's', p, b: [r2(b.x), r2(b.y), r2(b.z), r2(b.spin % 1000)], o: b.owner, ih: b.inHands ? 1 : 0,
        sc: this.score, tm: Math.round(this.time * 10) / 10, h: this.half, ph: this.phase, hl: this.settings.halfLen,
        hm: hs, rs: this.restart && this.restart.type, rt: this.restart && this.restart.taker,
        stam: this.players.map(q => Math.round(q.stamina * 100))
      };
    }
  }

  window.PS = window.PS || {};
  Object.assign(window.PS, { Match, ROSTERS, FORMATIONS, HUMAN_COLORS, ST, HL, HW, GW, GH, BR, clamp, hyp });
})();
