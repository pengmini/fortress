// sim.js — 순수 게임 로직 (DOM 없음)
// 방장(또는 로컬 모드)에서만 실행되고, 참가자는 스냅샷만 받아 화면을 그립니다.

export const W = 1280;
export const H = 640;
export const GRAVITY = 400;
export const DT = 1 / 60;
export const TURN_TIME = 25;
export const SPEED_PER_POWER = 7.6;
export const WIND_ACCEL = 9;
const MOVE_SPEED = 45;
const TANK_HIT_R = 15;

export const WEAPONS = {
  normal: { label: '기본 포탄', radius: 30, dmg: 250 },
  heavy: { label: '헤비 포탄', radius: 52, dmg: 400 },
  triple: { label: '삼연 포탄', radius: 24, dmg: 160, spread: 5 },
  bounce: { label: '바운스탄', radius: 34, dmg: 320, bounces: 2 },
};

export const TANK_TYPES = {
  thunder: { name: '썬더', desc: '균형형 · 지형을 크게 날리는 헤비 포탄', hp: 1000, fuel: 100, special: 'heavy', uses: 2, accent: '#facc15' },
  trident: { name: '트라이던트', desc: '세 갈래로 퍼지는 삼연 포탄', hp: 950, fuel: 100, special: 'triple', uses: 3, accent: '#22d3ee' },
  hopper: { name: '호퍼', desc: '기동형 · 지형에 튕기는 바운스탄', hp: 880, fuel: 170, special: 'bounce', uses: 3, accent: '#4ade80' },
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateHeights(seed) {
  const rnd = mulberry32(seed);
  const base = H * (0.55 + rnd() * 0.1);
  const waves = [];
  for (let i = 0; i < 6; i++) {
    waves.push({
      amp: (70 / (i + 1)) * (0.5 + rnd()),
      freq: ((i + 1) * (0.6 + rnd() * 0.8) * Math.PI * 2) / W,
      ph: rnd() * Math.PI * 2,
    });
  }
  const bump = 40 + rnd() * 90; // 가운데 언덕
  const heights = new Array(W);
  for (let x = 0; x < W; x++) {
    let h = base;
    for (const w of waves) h += w.amp * Math.sin(w.freq * x + w.ph);
    h -= bump * Math.exp(-(((x - W / 2) / 170) ** 2));
    heights[x] = Math.round(Math.max(H * 0.28, Math.min(H - 50, h)));
  }
  return heights;
}

export class Terrain {
  constructor(heights) {
    this.mask = new Uint8Array(W * H);
    for (let x = 0; x < W; x++) {
      for (let y = heights[x]; y < H; y++) this.mask[y * W + x] = 1;
    }
  }
  solid(x, y) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || x >= W || y < 0 || y >= H) return false;
    return this.mask[y * W + x] === 1;
  }
  carve(cx, cy, r) {
    const r2 = r * r;
    for (let dy = -r; dy <= r; dy++) {
      const y = cy + dy;
      if (y < 0 || y >= H) continue;
      const span = Math.floor(Math.sqrt(r2 - dy * dy));
      const x0 = Math.max(0, cx - span);
      const x1 = Math.min(W - 1, cx + span);
      for (let x = x0; x <= x1; x++) this.mask[y * W + x] = 0;
    }
  }
  groundBelow(x, fromY) {
    for (let y = Math.max(0, fromY); y < H; y++) if (this.solid(x, y)) return y;
    return H + 100;
  }
}

export class Sim {
  constructor({ seed, players }) {
    this.seed = seed;
    this.rnd = mulberry32(seed ^ 0x9e3779b9);
    this.heights = generateHeights(seed);
    this.terrain = new Terrain(this.heights);
    this.tanks = players.map((p, i) => {
      const type = TANK_TYPES[p.tank] ? p.tank : 'thunder';
      const T = TANK_TYPES[type];
      const x = Math.round(i === 0 ? 110 + this.rnd() * 160 : W - 110 - this.rnd() * 160);
      return {
        name: p.name, type, x, y: this.terrain.groundBelow(x, 0), vy: 0,
        face: i === 0 ? 1 : -1, elev: 45,
        hp: T.hp, maxHp: T.hp, fuel: T.fuel, maxFuel: T.fuel, uses: T.uses,
        weapon: 0, dead: false, fell: false, falling: false, tilt: 0,
      };
    });
    this.active = this.rnd() < 0.5 ? 0 : 1;
    this.phase = 'aim'; // aim | flying | settle | over
    this.timer = TURN_TIME;
    this.power = 0;
    this.charging = false;
    this.fireLock = true; // 발사 키를 한 번 뗐다가 다시 눌러야 충전 시작
    this.lastPower = [-1, -1];
    this.projectiles = [];
    this.events = [];
    this.inputs = [{}, {}];
    this.settle = 0;
    this.winner = null;
    this.turn = 1;
    this.newWind();
    for (const t of this.tanks) this.updateTilt(t);
  }

  info() {
    return {
      players: this.tanks.map((t) => ({ name: t.name, type: t.type, maxHp: t.maxHp, maxFuel: t.maxFuel })),
    };
  }

  newWind() {
    const r = this.rnd() * 2 - 1;
    this.wind = Math.round(r * Math.abs(r) * 10); // 약한 바람이 더 자주
  }

  setInput(p, inp) {
    this.inputs[p] = inp ? { ...inp } : {};
  }

  selectWeapon(p, slot) {
    if (p !== this.active || this.phase !== 'aim' || this.charging) return;
    const t = this.tanks[p];
    if (slot === 1 && t.uses <= 0) return;
    t.weapon = slot === 1 ? 1 : 0;
  }

  step() {
    if (this.phase === 'over') return;
    for (let i = 0; i < this.tanks.length; i++) this.physics(this.tanks[i], i);

    if (this.phase === 'aim') {
      const t = this.tanks[this.active];
      const inp = this.inputs[this.active] || {};
      const fire = !!inp.fire;
      this.timer -= DT;
      if (this.charging) {
        this.power = Math.min(100, this.power + 58 * DT);
        if (!fire || this.power >= 100 || this.timer <= 0) this.fire();
      } else {
        if (this.fireLock) {
          if (!fire) this.fireLock = false;
        } else if (fire && !t.falling) {
          this.charging = true;
          this.power = 0;
        }
        if (!this.charging) {
          if (inp.left && !inp.right) this.move(t, -1);
          else if (inp.right && !inp.left) this.move(t, 1);
          if (inp.up) t.elev = Math.min(90, t.elev + 30 * DT);
          if (inp.down) t.elev = Math.max(0, t.elev - 30 * DT);
        }
        if (this.timer <= 0 && !this.charging) {
          this.events.push({ type: 'timeout', p: this.active });
          this.endTurn();
        }
      }
    } else if (this.phase === 'flying') {
      this.updateProjectiles();
      if (this.projectiles.length === 0) {
        this.phase = 'settle';
        this.settle = 0.9;
      }
    } else if (this.phase === 'settle') {
      this.settle -= DT;
      if (this.settle <= 0 && this.tanks.every((t) => t.dead || !t.falling)) {
        if (!this.checkWinner()) this.endTurn();
      }
    }
  }

  supported(t) {
    const tr = this.terrain;
    return tr.solid(t.x, t.y) || tr.solid(t.x - 6, t.y) || tr.solid(t.x + 6, t.y);
  }

  physics(t, idx) {
    if (t.fell) return;
    const tr = this.terrain;
    let lift = 0;
    while (tr.solid(t.x, t.y - 1) && lift < 6) { t.y--; lift++; }
    if (this.supported(t)) {
      t.vy = 0;
      t.falling = false;
    } else {
      t.falling = true;
      t.vy = Math.min(t.vy + GRAVITY * DT, 600);
      const steps = Math.max(1, Math.round(t.vy * DT));
      for (let k = 0; k < steps; k++) {
        t.y++;
        if (this.supported(t)) { t.vy = 0; t.falling = false; break; }
      }
      if (t.y > H + 40) {
        t.fell = true;
        t.falling = false;
        if (!t.dead) {
          t.dead = true;
          t.hp = 0;
          this.events.push({ type: 'fall', p: idx, x: t.x });
        }
      }
    }
    this.updateTilt(t);
  }

  surfaceNear(x, y) {
    for (let yy = y - 14; yy <= y + 14; yy++) if (this.terrain.solid(x, yy)) return yy;
    return y + 14;
  }

  updateTilt(t) {
    const gl = this.surfaceNear(t.x - 10, t.y);
    const gr = this.surfaceNear(t.x + 10, t.y);
    t.tilt = Math.max(-0.6, Math.min(0.6, Math.atan2(gr - gl, 20)));
  }

  move(t, dir) {
    t.face = dir;
    if (t.fuel <= 0 || t.falling) return;
    const tr = this.terrain;
    const nx = Math.max(10, Math.min(W - 10, t.x + dir * MOVE_SPEED * DT));
    if (nx === t.x) return;
    let ny = t.y;
    while (tr.solid(nx, ny - 1) && t.y - ny < 6) ny--;
    if (tr.solid(nx, ny - 1)) return; // 너무 가파름
    let down = 0;
    while (!tr.solid(nx, ny) && down < 4) { ny++; down++; }
    if (!tr.solid(nx, ny)) ny -= down; // 절벽: 중력이 처리
    t.fuel = Math.max(0, t.fuel - Math.abs(nx - t.x));
    t.x = nx;
    t.y = ny;
  }

  fire() {
    const i = this.active;
    const t = this.tanks[i];
    const key = t.weapon === 1 && t.uses > 0 ? TANK_TYPES[t.type].special : 'normal';
    if (key !== 'normal') t.uses--;
    const w = WEAPONS[key];
    const power = this.power;
    this.lastPower[i] = Math.round(power * 10) / 10;
    const speed = power * SPEED_PER_POWER;
    const base = t.face > 0 ? t.elev : 180 - t.elev;
    const r0 = (base * Math.PI) / 180;
    const ox = t.x + Math.cos(r0) * 24;
    const oy = t.y - 16 - Math.sin(r0) * 24;
    const offsets = key === 'triple' ? [-w.spread, 0, w.spread] : [0];
    for (const o of offsets) {
      const r = ((base + o) * Math.PI) / 180;
      this.projectiles.push({
        x: ox, y: oy, vx: Math.cos(r) * speed, vy: -Math.sin(r) * speed,
        key, owner: i, age: 0, bounces: w.bounces || 0,
      });
    }
    this.events.push({ type: 'fire', x: Math.round(ox), y: Math.round(oy), p: i, key });
    this.charging = false;
    this.phase = 'flying';
    t.weapon = 0;
  }

  updateProjectiles() {
    const n = 4;
    const h = DT / n;
    const wa = this.wind * WIND_ACCEL;
    const tr = this.terrain;
    const keep = [];
    for (const p of this.projectiles) {
      let alive = true;
      for (let s = 0; s < n && alive; s++) {
        p.vx += wa * h;
        p.vy += GRAVITY * h;
        p.x += p.vx * h;
        p.y += p.vy * h;
        p.age += h;
        // 탱크 직격
        for (let ti = 0; ti < this.tanks.length; ti++) {
          const t = this.tanks[ti];
          if (t.fell) continue;
          if (ti === p.owner && p.age < 0.3) continue;
          const dx = p.x - t.x;
          const dy = p.y - (t.y - 9);
          if (dx * dx + dy * dy < TANK_HIT_R * TANK_HIT_R) {
            this.explode(p.x, p.y, p.key);
            alive = false;
            break;
          }
        }
        if (!alive) break;
        if (tr.solid(p.x, p.y)) {
          if (p.bounces > 0) {
            p.x -= p.vx * h;
            p.y -= p.vy * h;
            const hitX = tr.solid(p.x + p.vx * h, p.y);
            const hitY = tr.solid(p.x, p.y + p.vy * h);
            if (hitX) p.vx = -p.vx * 0.6;
            if (hitY) p.vy = -p.vy * 0.55;
            if (!hitX && !hitY) { p.vx = -p.vx * 0.6; p.vy = -p.vy * 0.55; }
            p.vx *= 0.85;
            p.bounces--;
            this.events.push({ type: 'bounce', x: Math.round(p.x), y: Math.round(p.y) });
          } else {
            this.explode(p.x, p.y, p.key);
            alive = false;
          }
        } else if (p.y > H + 60 || p.x < -600 || p.x > W + 600) {
          alive = false;
        }
      }
      if (alive) keep.push(p);
    }
    this.projectiles = keep;
  }

  explode(x, y, key) {
    const w = WEAPONS[key];
    const cx = Math.round(x);
    const cy = Math.round(y);
    this.terrain.carve(cx, cy, w.radius);
    this.events.push({ type: 'boom', x: cx, y: cy, r: w.radius });
    this.tanks.forEach((t, i) => {
      if (t.dead) return;
      const d = Math.hypot(t.x - x, t.y - 9 - y);
      const reach = w.radius + 14;
      if (d >= reach) return;
      const dmg = Math.round(w.dmg * (1 - 0.7 * Math.max(0, d - 6) / reach));
      t.hp = Math.max(0, t.hp - dmg);
      this.events.push({ type: 'dmg', p: i, x: Math.round(t.x), y: t.y - 40, v: dmg });
      if (t.hp <= 0) t.dead = true;
    });
  }

  checkWinner() {
    const a0 = !this.tanks[0].dead;
    const a1 = !this.tanks[1].dead;
    if (a0 && a1) return false;
    this.winner = a0 ? 0 : a1 ? 1 : -1;
    this.phase = 'over';
    this.events.push({ type: 'over', winner: this.winner });
    return true;
  }

  endTurn() {
    this.active = 1 - this.active;
    const t = this.tanks[this.active];
    t.fuel = t.maxFuel;
    t.weapon = 0;
    this.timer = TURN_TIME;
    this.power = 0;
    this.charging = false;
    this.fireLock = true;
    this.phase = 'aim';
    this.turn++;
    this.newWind();
    this.events.push({ type: 'turn', p: this.active });
  }

  // 네트워크로 보내고 화면을 그릴 때 쓰는 가벼운 상태
  snapshot() {
    const r1 = (v) => Math.round(v * 10) / 10;
    return {
      t: this.tanks.map((t) => [r1(t.x), t.y, t.face, r1(t.elev), t.hp, Math.round(t.fuel), Math.round(t.tilt * 100) / 100, t.dead ? 1 : 0, t.weapon, t.uses]),
      p: this.projectiles.map((p) => [r1(p.x), r1(p.y)]),
      a: this.active,
      ph: this.phase,
      tm: r1(Math.max(0, this.timer)),
      w: this.wind,
      pw: r1(this.power),
      ch: this.charging ? 1 : 0,
      lp: this.lastPower,
      win: this.winner,
    };
  }
}
