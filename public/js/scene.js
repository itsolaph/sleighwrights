// The cut-paper town at blue hour, drawn procedurally. World units have y up;
// the ground is y = 0. Three paper layers (far, mid, near) with seeded jagged
// edges and one drop-shadow system, two depths of snow, lamplit windows,
// a lacquer-red sleigh and its reindeer.

const C = {
  skyTop: "#1F3B73", skyLow: "#E7A6A1",
  far: "#3D5584", mid: "#2C3F66", near: "#1C2A47",
  snow: "#F4F6FA", window: "#FFCF70", sleigh: "#C8102E",
  shadow: "rgba(0,0,0,0.18)", darkWindow: "#26365A",
};
const DISPLAY = "'Bricolage Grotesque', 'Atkinson Hyperlegible', sans-serif";
const BODY = "'Atkinson Hyperlegible', sans-serif";

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutBack = (t) => {
  const c = 1.4;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

/** Build a path along points, subdividing long edges and nudging them so the cut looks hand-made. */
function jaggedPath(points, rand, step = 10, amp = 0.9, closed = true) {
  const p = new Path2D();
  const pts = [];
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.round(len / step));
    const nx = -(by - ay) / (len || 1);
    const ny = (bx - ax) / (len || 1);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const j = k === 0 ? 0 : (rand() * 2 - 1) * amp;
      pts.push([ax + (bx - ax) * t + nx * j, ay + (by - ay) * t + ny * j]);
    }
  }
  if (!closed) pts.push(points[points.length - 1]);
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  if (closed) p.closePath();
  return p;
}

export class Scene {
  constructor(canvas, { reducedMotion = false } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.reduced = reducedMotion;
    this.dpr = 1;
    this.W = 0;
    this.H = 0;
    this.sc = 1;
    this.camX = 0;
    this.camY = 0;
    this.view = "start";
    this.world = null;
    this.houses = [];
    this.layers = [];
    this.particles = [];
    this.words = [];
    this.flakes = [];
    this.stars = [];
    this.t0 = performance.now();
    this.introAt = performance.now();
    this.lastT = performance.now();
    this.gallop = 0;
    this.idleDir = 1;
    this.lastCamX = 0;
    this.smokeClock = 0;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.makeSnow();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!r.width || !r.height) return;
    this.dpr = dpr;
    this.W = r.width;
    this.H = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.sc = Math.min(this.H / 680, this.W / 620);
    if (this.view === "start") this.sc = Math.min(this.H / 860, this.W / 560);
    const g = this.ctx.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, C.skyTop);
    g.addColorStop(0.55, "#5F6E9E");
    g.addColorStop(0.9, C.skyLow);
    this.skyGrad = g;
    const rand = rng(99);
    this.stars = Array.from({ length: 60 }, () => ({ x: rand(), y: rand() * 0.5, r: 0.6 + rand() * 1.1, p: rand() * 6 }));
  }

  setView(view) {
    this.view = view;
    this.resize();
  }

  makeSnow() {
    const rand = rng(7);
    this.flakes = [];
    for (let i = 0; i < 90; i++) this.flakes.push({ x: rand(), y: rand(), r: 0.9 + rand() * 0.9, v: 16 + rand() * 16, s: rand() * 6, depth: 0 });
    for (let i = 0; i < 36; i++) this.flakes.push({ x: rand(), y: rand(), r: 2 + rand() * 1.6, v: 38 + rand() * 30, s: rand() * 6, depth: 1 });
  }

  replayIntro() {
    this.introAt = performance.now();
  }

  // ---------- world building ----------

  setWorld(world) {
    this.world = world;
    const rand = rng(world.seed ^ 0xa11ce);
    this.houses = world.houses.map((h) => this.buildHouse(h, rng(world.seed + h.i * 7919)));
    this.ground = jaggedPath(this.groundPoints(world, rand), rand, 16, 1.2);
    this.layers = [
      this.buildBackLayer(world, rand, 0.25, C.far, 0),
      this.buildBackLayer(world, rand, 0.55, C.mid, 1),
    ];
  }

  groundPoints(world, rand) {
    const pts = [[-1200, -300]];
    for (let x = -1200; x <= world.width + 1200; x += 60) pts.push([x, 4 + Math.sin(x / 170) * 5 + rand() * 4]);
    pts.push([world.width + 1200, -300]);
    return pts;
  }

  buildBackLayer(world, rand, f, color, depth) {
    const span = world.width * f + 3400;
    const shapes = new Path2D();
    const windows = [];
    const start = -1400;
    if (depth === 0) {
      // hills with pines and a spire or two
      const pts = [[start, -300]];
      const ph = rand() * 10;
      for (let x = start; x <= span; x += 40) {
        pts.push([x, 150 + Math.sin(x / 310 + ph) * 46 + Math.sin(x / 97) * 14]);
      }
      pts.push([span, -300]);
      shapes.addPath(jaggedPath(pts, rand, 14, 1.4));
      for (let x = start + rand() * 80; x < span; x += 40 + rand() * 120) {
        const base = 150 + Math.sin(x / 310 + ph) * 46 + Math.sin(x / 97) * 14 - 4;
        const kind = rand();
        if (kind < 0.07) {
          // church with a spire
          const w = 46;
          shapes.addPath(jaggedPath([[x, base], [x, base + 50], [x + w / 2, base + 76], [x + w, base + 50], [x + w, base]], rand, 8, 0.8));
          shapes.addPath(jaggedPath([[x + w - 16, base + 40], [x + w - 16, base + 98], [x + w - 8, base + 140], [x + w, base + 98], [x + w, base + 40]], rand, 8, 0.6));
          windows.push({ x: x + 12, y: base + 22, w: 7, h: 12, on: 2 + rand() * 6 });
        } else if (kind < 0.55) {
          const h = 30 + rand() * 34;
          shapes.addPath(jaggedPath([[x - h * 0.28, base], [x, base + h], [x + h * 0.28, base]], rand, 6, 0.7));
        } else if (kind < 0.75) {
          const w = 28 + rand() * 26;
          const hh = 22 + rand() * 18;
          shapes.addPath(jaggedPath([[x, base], [x, base + hh], [x + w / 2, base + hh + 18], [x + w, base + hh], [x + w, base]], rand, 8, 0.7));
          if (rand() < 0.6) windows.push({ x: x + w / 2 - 3, y: base + hh * 0.4, w: 6, h: 8, on: 1 + rand() * 9 });
        }
      }
    } else {
      // a row of roofs and pines
      const pts = [[start, -300], [start, 40]];
      let x = start;
      while (x < span) {
        const kind = rand();
        const w = 70 + rand() * 90;
        const h = 90 + rand() * 90;
        if (kind < 0.25) {
          const hh = 60 + rand() * 60;
          pts.push([x, 40], [x + 18, 40], [x + 18 + 22, 40 + hh], [x + 18 + 44, 40], [x + 70, 40]);
          x += 70;
          continue;
        }
        if (kind < 0.6) pts.push([x, h], [x + w / 2, h + 36 + rand() * 30], [x + w, h]);
        else if (kind < 0.8) pts.push([x, h], [x + w, h]);
        else pts.push([x, h], [x + w * 0.2, h + 26], [x + w * 0.8, h + 26], [x + w, h]);
        const cols = Math.floor(w / 34);
        for (let c = 0; c < cols; c++) {
          for (let ry = 40; ry < h - 30; ry += 40) {
            if (rand() < 0.45) windows.push({ x: x + 14 + c * 34, y: ry, w: 10, h: 14, on: 1 + rand() * 12 });
          }
        }
        x += w;
        pts.push([x, 40 + rand() * 20]);
        x += 10 + rand() * 30;
      }
      pts.push([span, 40], [span, -300]);
      shapes.addPath(jaggedPath(pts, rand, 12, 1.1));
    }
    return { f, color, path: shapes, windows, depth };
  }

  buildHouse(h, rand) {
    const body = [[h.x0, -12], ...h.roof, [h.x1, -12]];
    if (h.roof[h.roof.length - 1][1] !== h.wall) body.splice(body.length - 1, 0, [h.x1, h.wall]);
    const path = jaggedPath(body, rand, 10, 0.8);
    const snow = [];
    for (let i = 0; i < h.roof.length - 1; i++) {
      const [ax, ay] = h.roof[i];
      const [bx, by] = h.roof[i + 1];
      if (Math.abs(bx - ax) < 2) continue;
      if (Math.abs((by - ay) / (bx - ax)) > 1.7) continue;
      snow.push([ax, ay, bx, by]);
    }
    let chimney = null;
    if (h.chimney) {
      const c = h.chimney;
      const base = Math.min(roofAt(h.roof, c.x0), roofAt(h.roof, c.x1)) - 4;
      chimney = jaggedPath([[c.x0, base], [c.x0, c.top], [c.x0 - 3, c.top], [c.x0 - 3, c.top + 7], [c.x1 + 3, c.top + 7], [c.x1 + 3, c.top], [c.x1, c.top], [c.x1, base]], rand, 8, 0.4);
    }
    // windows on a loose grid; some never light
    const windows = [];
    const w = h.x1 - h.x0;
    const cols = Math.max(1, Math.floor((w - 30) / 46));
    const gap = (w - cols * 18) / (cols + 1);
    for (let row = 0, y = 30; y + 26 < h.wall - 12; row++, y += 50) {
      for (let c = 0; c < cols; c++) {
        if (row === 0 && c === Math.floor(cols / 2) && !h.delivery) continue;
        const lit = h.delivery || rand() < 0.75;
        windows.push({ x: h.x0 + gap + c * (18 + gap), y, w: 18, h: 24, on: lit ? 0.4 + rand() * rand() * 7 : Infinity, flick: rand() * 100 });
      }
    }
    const doorX = h.x0 + w / 2 - 11;
    return { h, path, snow, chimney, windows, door: { x: doorX, w: 22, h: 34 } };
  }

  // ---------- events from the server ----------

  event(e, sleigh) {
    if (!sleigh) return;
    const x = sleigh.x;
    const y = sleigh.y;
    if (e.e === "land") {
      this.word(e.q === "clean" ? "Clean landing" : "Bumpy, but delivered", x, y + 70, true);
      this.puff(x, y, e.q === "clean" ? 18 : 34);
    } else if (e.e === "bounce") {
      this.word(e.what === "chimney" ? "Chimney!" : "Bounce", x, y + 60, false);
      this.puff(x, y, 14);
    } else if (e.e === "ground") {
      this.word("Up out of the snow", x, y + 70, false);
      this.puff(x, y, 30);
    } else if (e.e === "turn") {
      this.word("Reindeer swing round", x, y + 70, false);
    }
  }

  word(text, x, y, big) {
    this.words.push({ text, x, y, t: performance.now(), big });
    if (this.words.length > 4) this.words.shift();
  }

  puff(x, y, n) {
    const rand = Math.random;
    for (let i = 0; i < n; i++) {
      this.particles.push({ kind: "puff", x: x + (rand() - 0.5) * 50, y: y + rand() * 6, vx: (rand() - 0.5) * 120, vy: 30 + rand() * 90, life: 0.7 + rand() * 0.5, age: 0, r: 2 + rand() * 4 });
    }
  }

  // ---------- frame ----------

  frame(now, snap, local = {}) {
    const dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    const ctx = this.ctx;
    const { W, H, dpr } = this;
    if (!W || !this.world) return;
    const t = (now - this.t0) / 1000;
    const intro = this.reduced ? 10 : (now - this.introAt) / 1000;

    // camera
    const visW = W / this.sc;
    const visH = H / this.sc;
    if (snap && this.view === "flight") {
      const lead = snap.d > 0 ? 0.36 : 0.64;
      const target = snap.x - visW * lead;
      this.camX += (target - this.camX) * Math.min(1, dt * 2.6);
      // keep the sleigh clear of the HUD across the top (measured in screen pixels)
      const topRoom = (W < 760 ? 230 : 170) / this.sc;
      const wantY = Math.max(0, snap.y + topRoom - (visH - 30));
      this.camY += (wantY - this.camY) * Math.min(1, dt * 3);
    } else if (!this.reduced) {
      this.camX += this.idleDir * 14 * dt;
      if (this.camX > this.world.width - visW - 200) this.idleDir = -1;
      if (this.camX < 200) this.idleDir = 1;
      this.camY = 0;
    }
    this.camX = clamp(this.camX, -300, Math.max(-300, this.world.width - visW + 300));
    const camDX = this.camX - this.lastCamX;
    this.lastCamX = this.camX;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.skyGrad;
    ctx.fillRect(0, 0, W, H);

    // stars
    for (const s of this.stars) {
      const a = this.reduced ? 0.55 : 0.35 + 0.3 * Math.sin(t * 1.3 + s.p);
      ctx.fillStyle = `rgba(244,246,250,${a.toFixed(2)})`;
      ctx.fillRect(s.x * W, s.y * H, s.r, s.r);
    }

    // moon
    const narrow = W < 760;
    const moonR = clamp(40 * this.sc, 26, 64);
    const drift = this.reduced || this.view === "start" ? 0 : (this.camX * 0.03 * this.sc) % (W * 0.3);
    const [mfx, mfy] = this.view === "start" ? (narrow ? [0.72, 0.27] : [0.8, 0.17]) : narrow ? [0.7, 0.42] : [0.7, 0.32];
    const mx = W * mfx - drift;
    const my = H * mfy;
    const moonIn = this.reduced ? 1 : clamp((intro - 0.2) / 0.8, 0, 1);
    ctx.globalAlpha = moonIn;
    ctx.fillStyle = C.shadow;
    ctx.beginPath();
    ctx.arc(mx, my + 4, moonR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.snow;
    ctx.beginPath();
    ctx.arc(mx, my, moonR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(61,85,132,0.10)";
    for (const [dx, dy, rr] of [[-0.3, -0.2, 0.22], [0.25, 0.15, 0.16], [0.05, 0.42, 0.1]]) {
      ctx.beginPath();
      ctx.arc(mx + dx * moonR, my + dy * moonR, rr * moonR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // the opening move: a sleigh crosses the moon
    if (this.view === "start") {
      const cycle = this.reduced ? -1 : (intro - 1.6) % 18;
      if (cycle >= 0 && cycle < 3.2) {
        const u = cycle / 3.2;
        const sx = mx - moonR * 3 + u * moonR * 6;
        const sy = my + moonR * 0.25 - Math.sin(u * Math.PI) * moonR * 0.5;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(moonR / 95, -moonR / 95);
        this.drawTeam(ctx, { r: 0.2, b: 0, speed: 1, silhouette: true, phase: t * 9 });
        ctx.restore();
      }
    }

    const ground = H - (30 - this.camY) * this.sc;
    const popup = (i) => {
      if (this.reduced) return 1;
      const u = clamp((intro - i * 0.28) / 0.9, 0, 1);
      return u === 0 ? 0 : easeOutBack(u);
    };

    if (!this.reduced) this.drawSnow(dt, 0, camDX);

    // far + mid paper layers
    for (let i = 0; i < this.layers.length; i++) {
      const L = this.layers[i];
      const p = popup(i);
      if (p <= 0) continue;
      const f = this.reduced ? 0 : L.f;
      this.worldTransform(f, L.f * 0.5, p, ground, i === 0 ? 40 : 0);
      ctx.fillStyle = C.shadow;
      ctx.save();
      ctx.translate(0, 4 / this.sc);
      ctx.fill(L.path);
      ctx.restore();
      ctx.fillStyle = L.color;
      ctx.fill(L.path);
      for (const w of L.windows) {
        const a = this.windowLight(w, t, i === 0 ? 0.45 : 0.55);
        if (a <= 0) continue;
        ctx.fillStyle = `rgba(255,207,112,${a.toFixed(2)})`;
        ctx.fillRect(w.x, w.y, w.w, w.h);
      }
    }

    // near layer: snow ground and houses
    const pNear = popup(2);
    if (pNear > 0) {
      this.worldTransform(1, 1, pNear, ground, 0);
      ctx.fillStyle = C.shadow;
      ctx.save();
      ctx.translate(0, 4 / this.sc);
      ctx.fill(this.ground);
      ctx.restore();
      ctx.fillStyle = C.snow;
      ctx.fill(this.ground);
      const x0 = this.camX - 80;
      const x1 = this.camX + visW + 80;
      for (const hb of this.houses) {
        if (hb.h.x1 < x0 || hb.h.x0 > x1) continue;
        this.drawHouse(ctx, hb, t, snap);
      }
    }

    // gift tags over delivery houses sit behind the sleigh (screen space)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (pNear > 0.9) this.drawTags(ctx, t, snap, ground);

    // smoke and particles, then the sleigh (world space)
    this.worldTransform(1, 1, 1, ground, 0);
    this.updateParticles(dt, t, snap);
    if (snap && this.view === "flight") this.drawSleigh(ctx, snap, local, dt);

    // words and the edge pointer on top (screen space)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawWords(ctx, now, ground);
    if (snap && this.view === "flight") this.drawPointer(ctx, snap, ground);

    if (!this.reduced) this.drawSnow(dt, 1, camDX);
  }

  /** Paper layers use a y-up world transform with optional pop-up hinge at the ground line. */
  worldTransform(fx, fy, pop, ground, lift) {
    const { dpr, sc, ctx } = this;
    const s = sc * dpr;
    // pop scales y about the ground line: the layer folds up like a pop-up book page
    ctx.setTransform(s, 0, 0, -s * pop, -this.camX * fx * s, (this.H - (30 - this.camY * fy) * sc) * dpr);
    if (lift) ctx.translate(0, lift);
    void ground;
  }

  windowLight(w, t, max) {
    if (t < w.on) return 0;
    const since = t - w.on;
    if (since < 0.9) {
      // flicker on, like a lamp warming up
      const f = Math.sin(since * 40 + w.on * 13) > 0.2 ? 1 : 0.35;
      return max * (since / 0.9) * f;
    }
    return max;
  }

  drawHouse(ctx, hb, t, snap) {
    const { h } = hb;
    const sc = this.sc;
    const target = snap ? nextTarget(this.world, snap) : this.world.deliveries[0];
    const delivered = snap ? deliveryState(this.world, snap, h.i) : null;
    // body with paper drop shadow
    ctx.fillStyle = C.shadow;
    ctx.save();
    ctx.translate(0, 4 / sc);
    ctx.fill(hb.path);
    if (hb.chimney) ctx.fill(hb.chimney);
    ctx.restore();
    ctx.fillStyle = C.near;
    ctx.fill(hb.path);
    if (hb.chimney) ctx.fill(hb.chimney);

    // windows
    for (const w of hb.windows) {
      const a = this.windowLight(w, t, 1);
      ctx.fillStyle = a > 0 ? `rgba(255,207,112,${a.toFixed(2)})` : C.darkWindow;
      if (a > 0 && a < 1) {
        ctx.fillStyle = C.darkWindow;
        ctx.fillRect(w.x, w.y, w.w, w.h);
        ctx.fillStyle = `rgba(255,207,112,${a.toFixed(2)})`;
      }
      ctx.fillRect(w.x, w.y, w.w, w.h);
      ctx.fillStyle = C.near;
      ctx.fillRect(w.x + w.w / 2 - 1, w.y, 2, w.h);
      ctx.fillRect(w.x, w.y + w.h / 2 - 1, w.w, 2);
    }
    ctx.fillStyle = C.mid;
    ctx.fillRect(hb.door.x, -6, hb.door.w, hb.door.h);

    // snow on the roof
    ctx.strokeStyle = C.snow;
    ctx.lineCap = "round";
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (const [ax, ay, bx, by] of hb.snow) {
      ctx.moveTo(ax + 2, ay + 2.5);
      ctx.lineTo(bx - 2, by + 2.5);
    }
    ctx.stroke();
    if (h.chimney) {
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(h.chimney.x0 - 1, h.chimney.top + 8);
      ctx.lineTo(h.chimney.x1 + 1, h.chimney.top + 8);
      ctx.stroke();
    }
    // icicles at the eaves
    ctx.fillStyle = C.snow;
    for (const ex of [h.x0 + 4, h.x1 - 12]) {
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(ex + k * 4, h.wall);
        ctx.lineTo(ex + k * 4 + 2, h.wall - 5 - ((k * 7 + h.i) % 5));
        ctx.lineTo(ex + k * 4 + 4, h.wall);
        ctx.fill();
      }
    }

    if (h.delivery && h.patch) {
      const p = h.patch;
      const isTarget = target === h.i;
      // lanterns marking the landing patch
      for (const lx of [p.x0 + 4, p.x1 - 4]) {
        ctx.fillStyle = C.near;
        ctx.fillRect(lx - 1.5, p.y, 3, 14);
        const a = delivered ? 0.35 : isTarget ? 0.75 + 0.25 * Math.sin(t * 4) : 0.6;
        ctx.fillStyle = `rgba(255,207,112,${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(lx, p.y + 17, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      // glowing chimney until the gift is in
      if (!delivered && h.chimney) {
        const c = h.chimney;
        const cx = (c.x0 + c.x1) / 2;
        const pulse = 0.55 + 0.2 * Math.sin(t * 2.4 + h.i);
        const g = ctx.createRadialGradient(cx, c.top + 6, 2, cx, c.top + 6, 60);
        g.addColorStop(0, `rgba(255,207,112,${pulse.toFixed(2)})`);
        g.addColorStop(1, "rgba(255,207,112,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - 60, c.top - 54, 120, 120);
        ctx.fillStyle = C.window;
        ctx.fillRect(c.x0 + 2, c.top + 4, c.x1 - c.x0 - 4, 3);
      }
    }
  }

  updateParticles(dt, t, snap) {
    const ctx = this.ctx;
    // chimney smoke from glowing chimneys
    this.smokeClock += dt;
    if (this.smokeClock > 0.22 && !this.reduced) {
      this.smokeClock = 0;
      for (const i of this.world.deliveries) {
        const h = this.world.houses[i];
        if (!h.chimney) continue;
        if (snap && deliveryState(this.world, snap, i)) continue;
        const c = h.chimney;
        this.particles.push({ kind: "smoke", x: (c.x0 + c.x1) / 2, y: c.top + 8, vx: 6 + Math.random() * 6, vy: 22 + Math.random() * 10, life: 3.2, age: 0, r: 4 });
      }
    }
    const keep = [];
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) continue;
      keep.push(p);
      const u = p.age / p.life;
      if (p.kind === "smoke") {
        p.x += p.vx * dt + Math.sin(t * 1.5 + p.y * 0.05) * 0.3;
        p.y += p.vy * dt;
        ctx.fillStyle = `rgba(244,246,250,${(0.32 * (1 - u)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + u * 12, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "puff") {
        p.vy -= 260 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.fillStyle = `rgba(244,246,250,${(1 - u).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "spark") {
        p.vy -= 320 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.strokeStyle = `rgba(255,207,112,${(1 - u).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      }
    }
    this.particles = keep.length > 500 ? keep.slice(-500) : keep;
  }

  drawSleigh(ctx, s, local, dt) {
    const flying = s.ph === "flying";
    const speed = Math.min(1, Math.abs(s.vx) / 175);
    if (flying || s.ph === "countdown") this.gallop += dt * (5 + speed * 9);
    const r = local.r ?? s.r;
    const b = local.b ?? s.b;
    // sparks from the runners when the brake is on
    if (flying && b > 0.2 && !this.reduced) {
      const n = Math.random() < b ? 2 : 1;
      for (let i = 0; i < n; i++) {
        this.particles.push({ kind: "spark", x: s.x - s.d * 30, y: s.y + 1, vx: -s.d * (60 + Math.random() * 120) + s.vx * 0.4, vy: 20 + Math.random() * 70, life: 0.3 + Math.random() * 0.3, age: 0 });
      }
    }
    const pitch = flying ? clamp(Math.atan2(s.vy, Math.max(80, Math.abs(s.vx))) * 0.6, -0.3, 0.3) : 0;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.scale(s.d, 1);
    ctx.rotate(pitch * s.d);
    this.drawTeam(ctx, { r, b, speed: flying ? speed : 0, phase: this.gallop, standing: s.ph === "unloading" || s.ph === "ended" });
    ctx.restore();
  }

  /** Sleigh at origin facing +x, y up; reindeer ahead. */
  drawTeam(ctx, { r = 0, b = 0, speed = 1, phase = 0, silhouette = false, standing = false }) {
    const ink = silhouette ? C.near : C.near;
    const edge = silhouette ? null : C.snow;
    const deer = [62, 104];
    const lift = r * 3;

    // traces from sleigh to the reindeer
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const traces = () => {
      ctx.beginPath();
      ctx.moveTo(30, 16);
      ctx.lineTo(deer[0] - 14, 24 + lift * 0.3);
      ctx.moveTo(deer[0] + 12, 24 + lift * 0.3);
      ctx.lineTo(deer[1] - 14, 24 + lift * 0.6);
      ctx.stroke();
    };
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 4;
      traces();
    }
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    traces();

    // reindeer
    deer.forEach((dx, i) => this.drawDeer(ctx, dx, 4 + lift * (0.4 + i * 0.3), standing ? 0 : phase + i * 1.7, speed, ink, edge, r));

    // reins from the driver's hands to the lead reindeer's head: they tighten when pulled
    const hx = 8;
    const hy = 34;
    const tx = deer[1] + 20;
    const ty = 44 + lift;
    const sag = 14 * (1 - Math.min(1, Math.abs(r))) + 1.5;
    const reins = () => {
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.quadraticCurveTo((hx + tx) / 2, (hy + ty) / 2 - sag, tx, ty);
      ctx.stroke();
    };
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 3;
      reins();
    }
    ctx.strokeStyle = silhouette ? ink : r !== 0 ? C.window : "#E9D7B0";
    ctx.lineWidth = Math.abs(r) > 0.3 ? 1.8 : 1.3;
    reins();

    // sack of gifts
    const sack = new Path2D();
    sack.ellipse(-18, 34, 13, 13, 0, 0, Math.PI * 2);
    // runner
    const runner = new Path2D();
    runner.moveTo(-36, 6);
    runner.quadraticCurveTo(-36, 0, -28, 0);
    runner.lineTo(26, 0);
    runner.quadraticCurveTo(38, 0, 37, 11);
    runner.quadraticCurveTo(36, 16, 31, 14);
    // body
    const body = new Path2D();
    body.moveTo(-30, 7);
    body.lineTo(-31, 30);
    body.quadraticCurveTo(-31, 40, -22, 38);
    body.quadraticCurveTo(-18, 36, -16, 28);
    body.lineTo(14, 24);
    body.quadraticCurveTo(28, 23, 31, 13);
    body.lineTo(26, 7);
    body.closePath();
    // driver
    const coat = new Path2D();
    coat.ellipse(1, 31, 9, 10, 0, 0, Math.PI * 2);
    const hat = new Path2D();
    hat.moveTo(-5, 46);
    hat.quadraticCurveTo(0, 60, 8, 54);
    hat.lineTo(6, 46);
    hat.closePath();

    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 4;
      ctx.stroke(sack);
      ctx.stroke(body);
      ctx.stroke(coat);
      ctx.stroke(hat);
      ctx.lineWidth = 6;
      ctx.stroke(runner);
    }
    ctx.fillStyle = silhouette ? ink : C.mid;
    ctx.fill(sack);
    if (!silhouette) {
      ctx.fillStyle = C.window;
      ctx.fillRect(-26, 40, 8, 8);
      ctx.fillStyle = C.snow;
      ctx.fillRect(-16, 42, 7, 9);
    }
    ctx.fillStyle = silhouette ? ink : C.sleigh;
    ctx.fill(coat);
    ctx.fill(hat);
    if (!silhouette) {
      // beard, face and hat trim
      ctx.fillStyle = C.snow;
      ctx.beginPath();
      ctx.ellipse(3, 40, 6, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-6, 44.5, 13, 3);
      ctx.beginPath();
      ctx.arc(8.5, 54, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#E9B9A4";
      ctx.fillRect(1, 42, 6, 3);
    }
    ctx.fillStyle = silhouette ? ink : C.sleigh;
    ctx.fill(body);
    if (!silhouette) {
      ctx.strokeStyle = C.window;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-26, 12);
      ctx.lineTo(22, 12);
      ctx.stroke();
    }
    ctx.strokeStyle = silhouette ? ink : C.window;
    ctx.lineWidth = 2.6;
    ctx.stroke(runner);
    ctx.beginPath();
    ctx.moveTo(-18, 0);
    ctx.lineTo(-18, 7);
    ctx.moveTo(16, 0);
    ctx.lineTo(16, 7);
    ctx.stroke();
    void b;
  }

  drawDeer(ctx, x, y, phase, speed, ink, edge, r) {
    const swing = Math.sin(phase) * 0.7 * Math.max(0.25, speed);
    const legs = [
      [x - 10, swing], [x - 6, -swing * 0.8], [x + 8, -swing], [x + 12, swing * 0.8],
    ];
    const headUp = r * 0.15;
    const shape = new Path2D();
    shape.ellipse(x, y + 20, 15, 7.5, -0.05, 0, Math.PI * 2);
    // neck and head
    shape.moveTo(x + 9, y + 23);
    shape.lineTo(x + 15, y + 36 + headUp * 10);
    shape.lineTo(x + 22, y + 39 + headUp * 10);
    shape.quadraticCurveTo(x + 28, y + 38 + headUp * 10, x + 27, y + 35 + headUp * 10);
    shape.lineTo(x + 19, y + 31 + headUp * 10);
    shape.lineTo(x + 14, y + 19);
    shape.closePath();
    // tail
    shape.moveTo(x - 14, y + 23);
    shape.lineTo(x - 19, y + 27);
    shape.lineTo(x - 15, y + 20);
    shape.closePath();
    const legPath = new Path2D();
    for (const [lx, a] of legs) {
      legPath.moveTo(lx, y + 16);
      const kx = lx + Math.sin(a) * 8;
      const ky = y + 16 - Math.cos(a) * 8;
      legPath.lineTo(kx, ky);
      legPath.lineTo(kx + Math.sin(a * 1.6 + 0.3) * 8, ky - 8);
    }
    const antlers = new Path2D();
    const ax = x + 17;
    const ay = y + 38 + headUp * 10;
    antlers.moveTo(ax, ay);
    antlers.lineTo(ax - 4, ay + 11);
    antlers.lineTo(ax - 9, ay + 15);
    antlers.moveTo(ax - 4, ay + 11);
    antlers.lineTo(ax - 2, ay + 17);
    antlers.moveTo(ax - 2, ay + 5);
    antlers.lineTo(ax - 8, ay + 7);
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 3.5;
      ctx.stroke(shape);
      ctx.lineWidth = 5.5;
      ctx.stroke(legPath);
      ctx.lineWidth = 4.5;
      ctx.stroke(antlers);
    }
    ctx.fillStyle = ink;
    ctx.fill(shape);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.6;
    ctx.stroke(legPath);
    ctx.lineWidth = 1.8;
    ctx.stroke(antlers);
    if (edge) {
      ctx.fillStyle = edge;
      ctx.beginPath();
      ctx.arc(x + 21, y + 36 + headUp * 10, 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  toScreen(x, y, ground) {
    return [(x - this.camX) * this.sc, this.H - (y + 30 - this.camY) * this.sc];
  }

  drawTags(ctx, t, snap, ground) {
    const target = snap ? nextTarget(this.world, snap) : this.world.deliveries[0];
    const k = clamp(this.sc, 0.7, 1.15);
    for (const i of this.world.deliveries) {
      const h = this.world.houses[i];
      const p = h.patch;
      const state = snap ? deliveryState(this.world, snap, i) : null;
      const bob = this.reduced ? 0 : Math.sin(t * 1.6 + i) * 4;
      const [sx, sy0] = this.toScreen((p.x0 + p.x1) / 2, p.y + 120, ground);
      const sy = sy0 + bob;
      if (sx < -150 || sx > this.W + 150) continue;
      const [, roofY] = this.toScreen(0, p.y + 22, ground);
      const isTarget = i === target;
      const label = h.name.split(" ").slice(0, 2).join(" ");
      const sub = state === "clean" ? "Delivered, clean" : state === "bumpy" ? "Delivered, bumpy" : state === "missed" ? "Missed" : isTarget ? "Next stop" : "Waiting";
      ctx.font = `700 ${Math.round(15 * k)}px ${BODY}`;
      const labelW = ctx.measureText(label).width;
      ctx.font = `400 ${Math.round(12 * k)}px ${BODY}`;
      const w = Math.max(labelW, ctx.measureText(sub).width) + 34 * k;
      const hgt = 40 * k;
      // string down to the roof
      ctx.strokeStyle = "rgba(244,246,250,0.7)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, sy + hgt / 2);
      ctx.lineTo(sx, roofY);
      ctx.stroke();
      ctx.setLineDash([]);
      const x0 = sx - w / 2;
      const y0 = sy - hgt / 2;
      const tag = new Path2D();
      tag.moveTo(x0 + 12 * k, y0);
      tag.lineTo(x0 + w, y0);
      tag.lineTo(x0 + w, y0 + hgt);
      tag.lineTo(x0 + 12 * k, y0 + hgt);
      tag.lineTo(x0, y0 + hgt / 2);
      tag.closePath();
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate((i - 1) * 0.04);
      ctx.translate(-sx, -sy);
      ctx.fillStyle = C.shadow;
      ctx.save();
      ctx.translate(0, 4);
      ctx.fill(tag);
      ctx.restore();
      ctx.fillStyle = isTarget && !state ? C.window : C.snow;
      ctx.globalAlpha = state ? 0.6 : 1;
      ctx.fill(tag);
      ctx.fillStyle = C.mid;
      ctx.beginPath();
      ctx.arc(x0 + 12 * k, y0 + hgt / 2, 3 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = C.near;
      ctx.textBaseline = "alphabetic";
      ctx.font = `700 ${Math.round(15 * k)}px ${BODY}`;
      ctx.fillText(label, x0 + 22 * k, y0 + 17 * k);
      ctx.font = `400 ${Math.round(12 * k)}px ${BODY}`;
      ctx.fillText(sub, x0 + 22 * k, y0 + 32 * k);
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  drawWords(ctx, now, ground) {
    const keep = [];
    for (const w of this.words) {
      const age = (now - w.t) / 1000;
      if (age > 1.8) continue;
      keep.push(w);
      const [sx, sy] = this.toScreen(w.x, w.y, ground);
      const a = age < 0.15 ? age / 0.15 : age > 1.3 ? (1.8 - age) / 0.5 : 1;
      const rise = this.reduced ? 0 : age * 26;
      const size = Math.round((w.big ? 34 : 24) * clamp(this.sc, 0.75, 1.2));
      ctx.font = `800 ${size}px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.fillStyle = C.shadow;
      ctx.fillText(w.text, sx, sy - rise + 4);
      ctx.fillStyle = C.snow;
      ctx.fillText(w.text, sx, sy - rise);
      ctx.globalAlpha = 1;
      ctx.textAlign = "start";
    }
    this.words = keep;
  }

  drawPointer(ctx, snap, ground) {
    const i = nextTarget(this.world, snap);
    if (i == null) return;
    const h = this.world.houses[i];
    const cx = (h.patch.x0 + h.patch.x1) / 2;
    const [sx] = this.toScreen(cx, 0, ground);
    if (sx > 0 && sx < this.W) return;
    const right = sx >= this.W;
    const y = this.H * (this.W < 760 ? 0.6 : 0.52);
    const x = right ? this.W - 16 : 16;
    const label = h.name.split(" ").slice(0, 2).join(" ");
    ctx.font = `700 14px ${BODY}`;
    const w = ctx.measureText(label).width + 40;
    const bx = right ? x - w : x;
    ctx.fillStyle = C.shadow;
    roundRect(ctx, bx, y + 4, w, 32, 16);
    ctx.fill();
    ctx.fillStyle = C.window;
    roundRect(ctx, bx, y, w, 32, 16);
    ctx.fill();
    ctx.fillStyle = C.near;
    ctx.beginPath();
    if (right) {
      ctx.moveTo(bx + w - 12, y + 16);
      ctx.lineTo(bx + w - 22, y + 9);
      ctx.lineTo(bx + w - 22, y + 23);
    } else {
      ctx.moveTo(bx + 12, y + 16);
      ctx.lineTo(bx + 22, y + 9);
      ctx.lineTo(bx + 22, y + 23);
    }
    ctx.fill();
    ctx.fillText(label, right ? bx + 12 : bx + 28, y + 21);
  }

  drawSnow(dt, depth, camDX) {
    const ctx = this.ctx;
    const { W, H } = this;
    ctx.fillStyle = depth ? "rgba(244,246,250,0.9)" : "rgba(244,246,250,0.55)";
    const shift = (camDX * this.sc * (depth ? 1.2 : 0.4)) / W;
    for (const f of this.flakes) {
      if (f.depth !== depth) continue;
      f.y += (f.v * dt) / H;
      f.s += dt;
      f.x -= shift;
      f.x += (Math.sin(f.s) * 6 * dt) / W;
      if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
      if (f.x < -0.02) f.x += 1.04;
      if (f.x > 1.02) f.x -= 1.04;
      ctx.beginPath();
      ctx.arc(f.x * W, f.y * H, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function roofAt(roof, x) {
  let best = -Infinity;
  for (let k = 0; k < roof.length - 1; k++) {
    const [ax, ay] = roof[k];
    const [bx, by] = roof[k + 1];
    if (ax === bx) continue;
    const lo = Math.min(ax, bx);
    const hi = Math.max(ax, bx);
    if (x >= lo && x <= hi) best = Math.max(best, ay + ((by - ay) * (x - ax)) / (bx - ax));
  }
  return best === -Infinity ? 0 : best;
}

export function nextTarget(world, snap) {
  if (!snap || !snap.dl) return world.deliveries[0];
  const k = snap.dl.findIndex((d) => d == null);
  return k < 0 ? null : world.deliveries[k];
}

function deliveryState(world, snap, houseIndex) {
  const k = world.deliveries.indexOf(houseIndex);
  return k < 0 || !snap.dl ? null : snap.dl[k];
}
