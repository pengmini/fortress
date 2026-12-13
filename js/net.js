// net.js — PeerJS(WebRTC) 기반 1:1 연결
// 방장 = 방 코드로 Peer ID를 등록, 참가자 = 그 ID로 직접 접속.
// PeerJS 공개 시그널링 서버를 쓰기 때문에 별도 백엔드가 필요 없습니다.

const PREFIX = 'tankduel-kr-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

export class Net {
  constructor() {
    this.peer = null;
    this.conn = null;
    this.handlers = {};
  }

  on(ev, fn) { this.handlers[ev] = fn; }
  emit(ev, ...a) { if (this.handlers[ev]) this.handlers[ev](...a); }

  host() {
    return new Promise((resolve, reject) => {
      const tryOpen = (attempt) => {
        const code = makeCode();
        const peer = new Peer(PREFIX + code, { debug: 0 });
        let opened = false;
        peer.on('open', () => {
          opened = true;
          this.peer = peer;
          resolve(code);
        });
        peer.on('connection', (conn) => {
          if (this.conn && this.conn.open) {
            conn.on('open', () => {
              conn.send({ k: 'full' });
              setTimeout(() => conn.close(), 500);
            });
            return;
          }
          this.setupConn(conn);
        });
        peer.on('disconnected', () => {
          // 시그널링 서버와만 끊긴 것 — 이미 연결된 상대와는 계속 통신 가능
          if (!peer.destroyed) try { peer.reconnect(); } catch (e) { /* ignore */ }
        });
        peer.on('error', (err) => {
          if (!opened) {
            peer.destroy();
            if (err.type === 'unavailable-id' && attempt < 5) tryOpen(attempt + 1);
            else reject(err);
          } else {
            this.emit('error', err);
          }
        });
      };
      tryOpen(0);
    });
  }

  join(code) {
    return new Promise((resolve, reject) => {
      const peer = new Peer({ debug: 0 });
      this.peer = peer;
      let done = false;
      const fail = (err) => {
        if (done) return;
        done = true;
        reject(err);
      };
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        this.setupConn(conn, () => {
          if (done) return;
          done = true;
          resolve();
        });
        setTimeout(() => fail(Object.assign(new Error('timeout'), { type: 'timeout' })), 15000);
      });
      peer.on('error', (err) => {
        if (!done) fail(err);
        else this.emit('error', err);
      });
    });
  }

  setupConn(conn, onOpen) {
    this.conn = conn;
    conn.on('open', () => {
      this.emit('open');
      if (onOpen) onOpen();
    });
    conn.on('data', (d) => this.emit('data', d));
    const closed = () => {
      if (this.conn === conn) {
        this.conn = null;
        this.emit('close');
      }
    };
    conn.on('close', closed);
    conn.on('error', closed);
  }

  get connected() {
    return !!(this.conn && this.conn.open);
  }

  send(msg) {
    if (this.conn && this.conn.open) {
      try { this.conn.send(msg); } catch (e) { /* ignore */ }
    }
  }

  destroy() {
    this.handlers = {};
    try { if (this.conn) this.conn.close(); } catch (e) { /* ignore */ }
    try { if (this.peer) this.peer.destroy(); } catch (e) { /* ignore */ }
    this.conn = null;
    this.peer = null;
  }
}
