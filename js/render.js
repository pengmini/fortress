// render.js — 캔버스 렌더링 (배경, 지형, 탱크, 포탄, 파티클)
import { W, H, mulberry32, TANK_TYPES, ITEMS } from './sim.js';
import { sfx } from './audio.js';

export const COLORS = [
  { main: '#3b82f6', dark: '#1e3a8a', light: '#93c5fd' },
  { main: '#ef4444', dark: '#7f1d1d', light: '#fca5a5' },
];

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// 탱크 모양 (위치/기울기/포신 각도 반영). 미리보기에서도 재사용.
export function drawTankShape(c, x, y, tilt, face, elev, col, type, dead) {
  const accent = (TANK_TYPES[type] || TANK_TYPES.thunder).accent;
  // 포신 (월드 기준 절대 각도)
  const a = ((face > 0 ? elev : 180 - elev) * Math.PI) / 180;
  c.strokeStyle = dead ? '#222' : '#1f2937';
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(x, y - 16);
  c.lineTo(x + Math.cos(a) * 24, y - 16 - Math.sin(a) * 24);
  c.stroke();
  if (type === 'trident' && !dead) {
    const tx = x + Math.cos(a) * 24, ty = y - 16 - Math.sin(a) * 24;
    c.fillStyle = accent;
    c.beginPath();
    c.arc(tx, ty, 3, 0, Math.PI * 2);
    c.fill();
  }

  c.save();
  c.translate(x, y);
  c.rotate(tilt);
  // 궤도
  c.fillStyle = '#262626';
  roundRect(c, -17, -9, 34, 9, 4.5);
  c.fill();
  c.fillStyle = '#6b7280';
  const wheelR = type === 'hopper' ? 3.6 : 3;
  for (const k of [-12, -4, 4, 12]) {
    c.beginPath();
    c.arc(k, -4.5, wheelR, 0, Math.PI * 2);
    c.fill();
  }
  // 차체
  c.fillStyle = dead ? '#3f3f46' : col.main;
  c.beginPath();
  if (type === 'hopper') {
    c.moveTo(-14, -9); c.lineTo(15, -9); c.lineTo(9, -16); c.lineTo(-12, -16);
  } else {
    c.moveTo(-15, -9); c.lineTo(15, -9); c.lineTo(11, -17); c.lineTo(-11, -17);
  }
  c.closePath();
  c.fill();
  c.strokeStyle = dead ? '#18181b' : col.dark;
  c.lineWidth = 1.5;
  c.stroke();
  // 포인트 줄무늬
  if (!dead) {
    c.fillStyle = accent;
    c.fillRect(-9, -13.5, 18, 2.2);
  }
  // 포탑
  c.fillStyle = dead ? '#27272a' : col.dark;
  c.beginPath();
  c.arc(0, -16, 7, Math.PI, 0);
  c.fill();
  if (type === 'hopper' && !dead) {
    c.strokeStyle = '#111';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(-5, -20); c.lineTo(-9, -30);
    c.stroke();
    c.fillStyle = accent;
    c.beginPath();
    c.arc(-9, -30, 2, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export class Renderer {
  constructor(canvas) {
    this.cv = canvas;
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d');
    this.bg = document.createElement('canvas');
    this.bg.width = W;
    this.bg.height = H;
    this.tc = document.createElement('canvas');
    this.tc.width = W;
    this.tc.height = H;
    this.tctx = this.tc.getContext('2d');
    this.particles = [];
    this.texts = [];
    this.shake = 0;
    this.time = 0;
    this.clouds = [];
    this.players = null;
  }

  reset(heights, players, seed) {
    this.players = players;
    this.particles = [];
    this.texts = [];
    this.shake = 0;
    const rnd = mulberry32((seed + 12345) >>> 0);
    this.drawBackground(rnd);
    this.drawTerrain(heights, rnd);
    this.clouds = Array.from({ length: 7 }, () => ({ x: rnd() * W, y: 30 + rnd() * 160, s: 0.6 + rnd() * 0.9 }));
  }

  drawBackground(rnd) {
    const c = this.bg.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#3a8fd6');
    g.addColorStop(0.55, '#a9d8f2');
    g.addColorStop(1, '#fbe3c0');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // 해
    const sx = W * (0.15 + rnd() * 0.7), sy = 80 + rnd() * 40;
    const sg = c.createRadialGradient(sx, sy, 10, sx, sy, 120);
    sg.addColorStop(0, 'rgba(255,250,220,1)');
    sg.addColorStop(0.25, 'rgba(255,240,180,0.7)');
    sg.addColorStop(1, 'rgba(255,240,180,0)');
    c.fillStyle = sg;
    c.fillRect(0, 0, W, H);
    // 먼 산 두 겹
    const layers = [
      { col: '#a7c4d8', base: H * 0.48, amp: 70 },
      { col: '#86a9c0', base: H * 0.58, amp: 55 },
    ];
    for (const L of layers) {
      const ws = Array.from({ length: 4 }, (_, i) => ({ f: ((i + 1) * (1 + rnd()) * Math.PI * 2) / W, p: rnd() * 7, a: L.amp / (i + 1) }));
      c.fillStyle = L.col;
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W; x += 4) {
        let y = L.base;
        for (const w of ws) y += w.a * Math.sin(w.f * x + w.p);
        c.lineTo(x, y);
      }
      c.lineTo(W, H);
      c.closePath();
      c.fill();
    }
  }

  drawTerrain(heights, rnd) {
    const c = this.tctx;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, W, H);
    const g = c.createLinearGradient(0, H * 0.25, 0, H);
    g.addColorStop(0, '#a87442');
    g.addColorStop(0.5, '#7a4f2a');
    g.addColorStop(1, '#3e2614');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, H);
    for (let x = 0; x < W; x++) c.lineTo(x, heights[x]);
    c.lineTo(W, H);
    c.closePath();
    c.fill();
    c.globalCompositeOperation = 'source-atop';
    // 흙 질감
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.13)' : 'rgba(255,230,190,0.10)';
      const s = 1 + rnd() * 3;
      c.fillRect(rnd() * W, H * 0.25 + rnd() * H * 0.75, s, s);
    }
    // 돌멩이
    for (let i = 0; i < 70; i++) {
      c.fillStyle = 'rgba(60,40,25,0.5)';
      c.beginPath();
      c.ellipse(rnd() * W, H * 0.4 + rnd() * H * 0.6, 3 + rnd() * 6, 2 + rnd() * 4, rnd() * 3, 0, Math.PI * 2);
      c.fill();
    }
    // 잔디
    c.lineJoin = 'round';
    const grass = (w, col) => {
      c.strokeStyle = col;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(0, heights[0]);
      for (let x = 1; x < W; x++) c.lineTo(x, heights[x]);
      c.stroke();
    };
    grass(18, '#3f8f3a');
    grass(8, '#5cb848');
    grass(3, '#8ee070');
    c.globalCompositeOperation = 'source-over';
  }

  carve(x, y, r) {
    const c = this.tctx;
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = 'rgba(35,18,8,0.6)';
    c.beginPath();
    c.arc(x, y, r + 5, 0, Math.PI * 2);
    c.fill();
    c.globalCompositeOperation = 'destination-out';
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
    c.globalCompositeOperation = 'source-over';
  }

  handleEvent(e) {
    switch (e.type) {
      case 'boom':
        this.carve(e.x, e.y, e.r);
        this.explosion(e.x, e.y, e.r);
        this.shake = Math.min(16, 4 + e.r * 0.22);
        sfx.boom(e.r);
        break;
      case 'fire':
        for (let i = 0; i < 8; i++) this.particles.push({ type: 'smoke', x: e.x, y: e.y, vx: (Math.random() - 0.5) * 40, vy: -10 - Math.random() * 30, g: 0, life: 0.7, max: 0.7, size: 4 + Math.random() * 4 });
        this.particles.push({ type: 'flash', x: e.x, y: e.y, r: 12, life: 0.1, max: 0.1 });
        sfx.fire();
        break;
      case 'bounce':
        for (let i = 0; i < 8; i++) this.particles.push({ type: 'dot', x: e.x, y: e.y, vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 120, g: 400, life: 0.5, max: 0.5, size: 2.5, color: '#8b5a2b' });
        sfx.bounce();
        break;
      case 'dmg':
        this.texts.push({ x: e.x, y: e.y, text: `-${e.v}`, color: e.amp ? '#f0abfc' : '#fff36b', life: 1.6, max: 1.6, big: e.v >= 250 || e.amp });
        break;
      case 'amped':
        this.particles.push({ type: 'ring', x: e.x, y: e.y, r0: 6, r1: 46, life: 0.45, max: 0.45, color: '232,121,249' });
        this.sparkle(e.x, e.y, 14);
        this.texts.push({ x: e.x, y: e.y - 18, text: '증폭!', color: '#f0abfc', life: 1.1, max: 1.1, big: false });
        sfx.amp();
        break;
      case 'tower':
        this.sparkle(e.x, e.y - 60, 30);
        this.particles.push({ type: 'ring', x: e.x, y: e.y - 60, r0: 10, r1: 90, life: 0.8, max: 0.8, color: '232,121,249' });
        this.texts.push({ x: e.x, y: e.y - 110, text: '증폭 타워 등장!', color: '#f0abfc', life: 2.2, max: 2.2, big: true });
        sfx.tower();
        break;
      case 'towerBreak':
        this.sparkle(e.x, e.y - 40, 26);
        for (let i = 0; i < 14; i++) this.particles.push({ type: 'dot', x: e.x, y: e.y - 30, vx: (Math.random() - 0.5) * 260, vy: -Math.random() * 260, g: 600, life: 1, max: 1, size: 3 + Math.random() * 3, color: Math.random() < 0.5 ? '#6b7280' : '#c084fc' });
        this.texts.push({ x: e.x, y: e.y - 90, text: '타워 파괴', color: '#e5e7eb', life: 1.4, max: 1.4, big: false });
        break;
      case 'itemUsed': {
        const colors = { double: '#7dd3fc', amp: '#f0abfc', teleport: '#5eead4', heal: '#86efac' };
        this.texts.push({ x: e.x, y: e.y - 14, text: `${ITEMS[e.key] ? ITEMS[e.key].label : ''}!`, color: colors[e.key] || '#fff', life: 1.3, max: 1.3, big: true });
        break;
      }
      case 'teleport':
        this.sparkle(e.fx, e.fy - 10, 24, ['#5eead4', '#99f6e4']);
        this.sparkle(e.x, e.y - 10, 30, ['#5eead4', '#99f6e4']);
        this.particles.push({ type: 'ring', x: e.x, y: e.y - 10, r0: 4, r1: 60, life: 0.5, max: 0.5, color: '94,234,212' });
        this.texts.push({ x: e.x, y: e.y - 60, text: '순간이동!', color: '#5eead4', life: 1.5, max: 1.5, big: true });
        sfx.teleport();
        break;
      case 'teleFail':
        this.texts.push({ x: W / 2, y: H / 2, text: '순간이동 실패 (맵 밖)', color: '#e5e7eb', life: 1.6, max: 1.6, big: false });
        break;
      case 'heal':
        this.sparkle(e.x, e.y + 20, 26, ['#86efac', '#4ade80', '#bbf7d0']);
        this.texts.push({ x: e.x, y: e.y, text: `+${e.v}`, color: '#86efac', life: 1.6, max: 1.6, big: true });
        sfx.heal();
        break;
      case 'fall':
        this.texts.push({ x: Math.max(60, Math.min(W - 60, e.x)), y: H - 60, text: '추락!', color: '#ff6b6b', life: 2, max: 2, big: true });
        break;
      default:
        break;
    }
  }

  sparkle(x, y, n, palette = ['#f0abfc', '#c084fc']) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 40 + Math.random() * 160;
      this.particles.push({ type: 'dot', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 60, life: 0.5 + Math.random() * 0.5, max: 1, size: 2 + Math.random() * 3, color: palette[Math.floor(Math.random() * palette.length)] });
    }
  }

  drawTower(c, tw) {
    const [x, y, left] = tw;
    const oy = y - 60;
    const pulse = Math.sin(this.time * 4) * 0.5 + 0.5;
    // 증폭 필드
    c.save();
    c.fillStyle = `rgba(217,70,239,${0.12 + pulse * 0.08})`;
    c.beginPath();
    c.arc(x, oy, 32, 0, Math.PI * 2);
    c.fill();
    c.setLineDash([5, 5]);
    c.lineDashOffset = -this.time * 20;
    c.strokeStyle = 'rgba(240,171,252,0.85)';
    c.lineWidth = 2;
    c.stroke();
    c.restore();
    // 기둥
    c.fillStyle = '#4b5563';
    c.beginPath();
    c.moveTo(x - 10, y + 2); c.lineTo(x + 10, y + 2); c.lineTo(x + 5, oy + 10); c.lineTo(x - 5, oy + 10);
    c.closePath();
    c.fill();
    c.fillStyle = '#374151';
    c.fillRect(x - 13, y - 4, 26, 7);
    c.fillStyle = '#a855f7';
    c.fillRect(x - 2, oy + 14, 4, y - oy - 20);
    // 구체
    const g = c.createRadialGradient(x, oy, 2, x, oy, 18);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.35, '#f0abfc');
    g.addColorStop(1, 'rgba(192,38,211,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, oy, 16 + pulse * 3, 0, Math.PI * 2);
    c.fill();
    // 남은 턴
    c.font = '700 12px "Noto Sans KR", system-ui, sans-serif';
    c.textAlign = 'center';
    c.lineWidth = 3;
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    const label = `증폭 ×1.5 · ${left}턴`;
    c.strokeText(label, x, oy - 40);
    c.fillStyle = '#f5d0fe';
    c.fillText(label, x, oy - 40);
  }

  explosion(x, y, r) {
    const P = this.particles;
    P.push({ type: 'flash', x, y, r: r * 1.4, life: 0.18, max: 0.18 });
    P.push({ type: 'ring', x, y, r0: r * 0.5, r1: r * 1.8, life: 0.4, max: 0.4 });
    const n = Math.round(r * 0.6);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 60 + Math.random() * r * 5;
      P.push({ type: 'dot', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: -40, life: 0.25 + Math.random() * 0.35, max: 0.6, size: 4 + Math.random() * 6, color: Math.random() < 0.5 ? '#ffb020' : '#ff5a1f' });
    }
    for (let i = 0; i < n; i++) {
      const a = -Math.PI * (0.1 + Math.random() * 0.8), s = 120 + Math.random() * 260;
      P.push({ type: 'dot', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, g: 600, life: 0.8 + Math.random() * 0.7, max: 1.5, size: 2 + Math.random() * 3, color: Math.random() < 0.6 ? '#6b4423' : '#3f8f3a' });
    }
    for (let i = 0; i < 10; i++) {
      P.push({ type: 'smoke', x: x + (Math.random() - 0.5) * r, y: y + (Math.random() - 0.5) * r * 0.6, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 40, g: 0, life: 1.2 + Math.random(), max: 2.2, size: r * 0.3 + Math.random() * r * 0.3 });
    }
  }

  draw(snap, dt, opts = {}) {
    this.time += dt;
    const c = this.ctx;
    c.save();
    if (this.shake > 0.3) {
      c.translate((Math.random() - 0.5) * this.shake * 2, (Math.random() - 0.5) * this.shake * 2);
      this.shake = Math.max(0, this.shake - dt * 35);
    }
    c.drawImage(this.bg, 0, 0);

    // 구름 (바람 방향으로 흐름)
    for (const cl of this.clouds) {
      cl.x += ((snap ? snap.w : 0) * 4 + 3) * cl.s * dt;
      if (cl.x > W + 120) cl.x = -120;
      if (cl.x < -120) cl.x = W + 120;
      c.fillStyle = 'rgba(255,255,255,0.8)';
      c.beginPath();
      c.ellipse(cl.x, cl.y, 46 * cl.s, 16 * cl.s, 0, 0, Math.PI * 2);
      c.ellipse(cl.x + 26 * cl.s, cl.y - 9 * cl.s, 28 * cl.s, 15 * cl.s, 0, 0, Math.PI * 2);
      c.ellipse(cl.x - 24 * cl.s, cl.y - 5 * cl.s, 24 * cl.s, 12 * cl.s, 0, 0, Math.PI * 2);
      c.fill();
    }

    c.drawImage(this.tc, 0, 0);
    if (!snap) { c.restore(); return; }

    // 증폭 타워
    for (const tw of snap.tw || []) this.drawTower(c, tw);

    // 탱크
    snap.t.forEach((t, i) => this.drawTank(c, t, i, snap, opts));

    // 포탄 꼬리
    for (const p of snap.p) {
      this.particles.push({ type: 'trail', x: p[0], y: p[1], vx: 0, vy: 0, g: 0, life: 0.45, max: 0.45, size: p[2] ? 5 : 3.5, amp: p[2] });
    }

    this.updateParticles(c, dt);

    // 포탄
    for (const p of snap.p) {
      if (p[2]) {
        const g = c.createRadialGradient(p[0], p[1], 2, p[0], p[1], 14);
        g.addColorStop(0, p[2] === 2 ? 'rgba(153,246,228,0.95)' : 'rgba(240,171,252,0.9)');
        g.addColorStop(1, p[2] === 2 ? 'rgba(20,184,166,0)' : 'rgba(192,38,211,0)');
        c.fillStyle = g;
        c.beginPath();
        c.arc(p[0], p[1], 14, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = '#111827';
      c.beginPath();
      c.arc(p[0], p[1], 5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.7)';
      c.beginPath();
      c.arc(p[0] - 1.5, p[1] - 1.5, 1.7, 0, Math.PI * 2);
      c.fill();
      if (p[1] < 0) {
        // 화면 위로 나간 포탄 표시
        c.fillStyle = '#fde047';
        c.beginPath();
        c.moveTo(p[0], 4); c.lineTo(p[0] - 7, 16); c.lineTo(p[0] + 7, 16);
        c.closePath();
        c.fill();
      }
    }

    // 떠오르는 텍스트
    for (const tx of this.texts) {
      tx.life -= dt;
      tx.y -= 28 * dt;
      const a = Math.max(0, Math.min(1, tx.life / 0.5));
      c.globalAlpha = a;
      c.font = `900 ${tx.big ? 30 : 22}px "Noto Sans KR", system-ui, sans-serif`;
      c.textAlign = 'center';
      c.lineWidth = 5;
      c.strokeStyle = 'rgba(0,0,0,0.75)';
      c.strokeText(tx.text, tx.x, tx.y);
      c.fillStyle = tx.color;
      c.fillText(tx.text, tx.x, tx.y);
      c.globalAlpha = 1;
    }
    this.texts = this.texts.filter((t) => t.life > 0);
    c.restore();
  }

  drawTank(c, t, i, snap, opts) {
    const [x, y, face, elev, hp, , tilt, dead] = t;
    if (y > H + 30) return;
    const col = COLORS[i];
    const pl = this.players ? this.players[i] : { name: '', type: 'thunder', maxHp: 1000 };
    const isActive = snap.a === i && snap.ph === 'aim';

    // 조준 가이드
    if (isActive && !dead) {
      const a = ((face > 0 ? elev : 180 - elev) * Math.PI) / 180;
      c.save();
      c.setLineDash([4, 6]);
      c.strokeStyle = 'rgba(255,255,255,0.75)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x + Math.cos(a) * 28, y - 16 - Math.sin(a) * 28);
      c.lineTo(x + Math.cos(a) * 80, y - 16 - Math.sin(a) * 80);
      c.stroke();
      c.restore();
    }

    drawTankShape(c, x, y, tilt, face, elev, col, pl.type, dead);

    if (dead && Math.random() < 0.15) {
      this.particles.push({ type: 'smoke', x: x + (Math.random() - 0.5) * 10, y: y - 14, vx: (Math.random() - 0.5) * 10, vy: -25, g: 0, life: 1.4, max: 1.4, size: 5 });
    }

    // 이름 + 체력바
    const label = opts.myIdx === i ? `${pl.name} (나)` : pl.name;
    c.font = '700 13px "Noto Sans KR", system-ui, sans-serif';
    c.textAlign = 'center';
    c.lineWidth = 4;
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.strokeText(label, x, y - 50);
    c.fillStyle = '#fff';
    c.fillText(label, x, y - 50);
    const bw = 44;
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.fillRect(x - bw / 2 - 1, y - 44, bw + 2, 7);
    const ratio = Math.max(0, hp / pl.maxHp);
    c.fillStyle = ratio > 0.5 ? '#4ade80' : ratio > 0.25 ? '#facc15' : '#f87171';
    c.fillRect(x - bw / 2, y - 43, bw * ratio, 5);

    // 차례 표시 화살표
    if (isActive) {
      const by = y - 72 + Math.sin(this.time * 6) * 4;
      c.fillStyle = '#fde047';
      c.strokeStyle = '#78350f';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x, by + 10); c.lineTo(x - 8, by); c.lineTo(x + 8, by);
      c.closePath();
      c.fill();
      c.stroke();
    }
  }

  updateParticles(c, dt) {
    const keep = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      keep.push(p);
      const k = p.life / p.max;
      if (p.vx !== undefined) {
        p.vy += (p.g || 0) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      switch (p.type) {
        case 'flash':
          c.fillStyle = `rgba(255,250,210,${k})`;
          c.beginPath();
          c.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          c.fill();
          break;
        case 'ring':
          c.strokeStyle = `rgba(${p.color || '255,220,150'},${k * 0.9})`;
          c.lineWidth = 4 * k + 1;
          c.beginPath();
          c.arc(p.x, p.y, p.r1 - (p.r1 - p.r0) * k, 0, Math.PI * 2);
          c.stroke();
          break;
        case 'smoke':
          c.fillStyle = `rgba(90,90,95,${k * 0.45})`;
          c.beginPath();
          c.arc(p.x, p.y, p.size * (1.8 - k), 0, Math.PI * 2);
          c.fill();
          break;
        case 'trail':
          c.fillStyle = p.amp === 2 ? `rgba(94,234,212,${k * 0.7})` : p.amp ? `rgba(240,171,252,${k * 0.7})` : `rgba(255,255,255,${k * 0.6})`;
          c.beginPath();
          c.arc(p.x, p.y, p.size * k, 0, Math.PI * 2);
          c.fill();
          break;
        default:
          c.globalAlpha = Math.min(1, k * 1.5);
          c.fillStyle = p.color;
          c.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
          c.globalAlpha = 1;
      }
    }
    this.particles = keep.length > 1500 ? keep.slice(-1500) : keep;
  }
}
