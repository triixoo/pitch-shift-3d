/* Online play over WebRTC data channels (PeerJS for signalling).
   Host is authoritative: it runs the Match and streams snapshots; guests send inputs. */
(() => {
  'use strict';
  const PEER_SRC = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
  const PREFIX = 'pitchshift3d-v1-';
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let loading = null;
  function loadPeer() {
    if (window.Peer) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((ok, fail) => {
      const s = document.createElement('script'); s.src = PEER_SRC; s.async = true;
      s.onload = () => ok(); s.onerror = () => { loading = null; fail(new Error('Не удалось загрузить сетевую библиотеку. Проверьте интернет.')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  const code = () => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');

  class Net extends EventTarget {
    constructor() { super(); this.role = 'off'; this.peer = null; this.conns = new Map(); this.host = null; this.code = ''; this.myId = 'local'; }
    fire(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
    async hostRoom() {
      await loadPeer();
      for (let attempt = 0; attempt < 4; attempt++) {
        const c = code();
        try { await this.openPeer(PREFIX + c); this.code = c; break; }
        catch (e) { if (attempt === 3 || !/unavailable|taken/i.test(String(e.type || e.message))) throw e; }
      }
      this.role = 'host'; this.myId = 'host';
      this.peer.on('connection', conn => this.acceptGuest(conn));
      this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch (e) { } });
      this.fire('status', { text: 'Комната открыта. Ждём игроков…' });
      return this.code;
    }
    openPeer(id) {
      return new Promise((ok, fail) => {
        const p = id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 });
        const t = setTimeout(() => { fail(new Error('Сервер связи не отвечает')); try { p.destroy(); } catch (e) { } }, 12000);
        p.on('open', () => { clearTimeout(t); this.peer = p; ok(p); });
        p.on('error', e => { clearTimeout(t); if (!this.peer) { try { p.destroy(); } catch (x) { } fail(e); } else this.fire('error', { text: this.describe(e) }); });
      });
    }
    describe(e) {
      const m = { 'peer-unavailable': 'Комната не найдена. Проверьте код.', 'network': 'Нет связи с сервером.', 'server-error': 'Ошибка сервера связи.', 'unavailable-id': 'Код занят, попробуйте ещё раз.' };
      return m[e && e.type] || (e && e.message) || 'Ошибка сети';
    }
    acceptGuest(conn) {
      if (this.conns.size >= 7) { conn.on('open', () => { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); }); return; }
      conn.on('open', () => { this.conns.set(conn.peer, conn); });
      conn.on('data', msg => { if (msg && typeof msg === 'object') this.fire('guest-msg', { id: conn.peer, msg }); });
      conn.on('close', () => { this.conns.delete(conn.peer); this.fire('guest-left', { id: conn.peer }); });
      conn.on('error', () => { });
    }
    async joinRoom(c, name) {
      await loadPeer();
      c = c.trim().toUpperCase();
      await this.openPeer(null);
      this.myId = this.peer.id;
      return new Promise((ok, fail) => {
        const conn = this.peer.connect(PREFIX + c, { reliable: true, serialization: 'json' });
        const t = setTimeout(() => fail(new Error('Хост не отвечает. Проверьте код комнаты.')), 15000);
        this.peer.on('error', e => { clearTimeout(t); fail(new Error(this.describe(e))); });
        conn.on('open', () => {
          clearTimeout(t); this.host = conn; this.role = 'guest'; this.code = c;
          conn.send({ t: 'hello', name });
          ok();
        });
        conn.on('data', msg => { if (msg && typeof msg === 'object') this.fire('host-msg', msg); });
        conn.on('close', () => { this.fire('host-left', {}); });
      });
    }
    broadcast(msg) { for (const c of this.conns.values()) if (c.open) { try { c.send(msg); } catch (e) { } } }
    sendTo(id, msg) { const c = this.conns.get(id); if (c && c.open) try { c.send(msg); } catch (e) { } }
    send(msg) { if (this.host && this.host.open) try { this.host.send(msg); } catch (e) { } }
    leave() {
      try { for (const c of this.conns.values()) c.close(); if (this.host) this.host.close(); if (this.peer) this.peer.destroy(); } catch (e) { }
      this.conns.clear(); this.host = null; this.peer = null; this.role = 'off'; this.code = ''; this.myId = 'local';
    }
  }
  window.PS.Net = Net;
})();
