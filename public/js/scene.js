import { drawSpeedDial, landingGauge } from "./dial.js";

// The cut-paper town at blue hour, drawn procedurally. World units have y up;
// the ground is y = 0. Three paper layers (far, mid, near) with seeded jagged
// edges and one hard paper shadow, two depths of snow, lamplit windows, a
// street of shops to deliver to, a lacquer-red sleigh and its reindeer.

const C = {
  skyTop: "#1F3B73", skyLow: "#E7A6A1",
  far: "#3D5584", mid: "#2C3F66", near: "#1C2A47",
  snow: "#F4F6FA", window: "#FFCF70", sleigh: "#C8102E",
  shadow: "rgba(6,12,28,0.42)", darkWindow: "#26365A",
  wood: "#7A4A26", brass: "#D9A93E", fast: "#E2483A", feather: "#E8F4E4",
};
const DISPLAY = "'Bricolage Grotesque', 'Atkinson Hyperlegible', sans-serif";
const BODY = "'Atkinson Hyperlegible', sans-serif";
const CONFETTI = ["#C8102E", "#FFCF70", "#F4F6FA", "#E7A6A1", "#6FB7A8", "#3D5584"];

// Shops for the three delivery houses. Each has its own paper, sign and front.
const SHOPS = {
  toys: { sign: "Toys", paper: "#22355E", awning: ["#C8102E", "#F4F6FA"], display: "toys", upper: "round", hang: true },
  bakery: { sign: "Bakery", paper: "#2B2F58", awning: ["#B8743A", "#F3E1BF"], display: "loaves", upper: "arch", hang: true },
  post: { sign: "Post Office", paper: "#1E3550", awning: null, display: "parcels", upper: "grid", clock: true, postbox: true },
  clocks: { sign: "Clockmaker", paper: "#2A2C52", awning: ["#2C3F66", "#FFCF70"], display: "clocks", upper: "tall", bigClock: true },
  books: { sign: "Books", paper: "#21384F", awning: null, display: "books", upper: "grid", bay: true },
  sweets: { sign: "Sweets", paper: "#2E2E5A", awning: ["#E7A6A1", "#F4F6FA"], display: "jars", upper: "round", hang: true },
};
const SHOP_KEYS = Object.keys(SHOPS);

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

function circlePoints(cx, cy, r, n, rand, wob) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r + (rand() * 2 - 1) * wob;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

/** A tile of paper tooth: light and dark specks with a few fibres. */
function makeGrain() {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d");
  const rand = rng(31337);
  for (let i = 0; i < 900; i++) {
    const dark = rand() < 0.55;
    g.fillStyle = dark ? `rgba(0,0,0,${(0.05 + rand() * 0.07).toFixed(3)})` : `rgba(255,255,255,${(0.04 + rand() * 0.06).toFixed(3)})`;
    g.fillRect(rand() * 96, rand() * 96, 1 + rand() * 1.2, 1 + rand() * 1.2);
  }
  g.strokeStyle = "rgba(255,255,255,0.05)";
  g.lineWidth = 0.7;
  for (let i = 0; i < 14; i++) {
    const x = rand() * 96;
    const y = rand() * 96;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + rand() * 10 - 5, y + rand() * 10 - 5, x + rand() * 16 - 8, y + rand() * 16 - 8);
    g.stroke();
  }
  return c;
}

function flakePath() {
  // a small cut-paper snowflake: six blunt arms
  const p = new Path2D();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const b = a + Math.PI / 6;
    p.lineTo(Math.cos(a) * 1, Math.sin(a) * 1);
    p.lineTo(Math.cos(b) * 0.42, Math.sin(b) * 0.42);
  }
  p.closePath();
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
    this.confetti = [];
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
    this.crew = { reins: null, brake: null, ap: true, me: null };
    this.hint = null;
    this.hintAt = null; // where the hint note last hung, so it can fall away
    this.falling = null;
    this.stamps = [];
    this.clear = [];
    this.avoid = []; // screen rects with text on them: no stars or snow there
    this.fx = { hit: 0, frozen: null, shake: 0, squash: 0, sx: 0, sy: 0 };
    this.grainTile = makeGrain();
    this.grain = this.ctx.createPattern(this.grainTile, "repeat");
    this.flake = flakePath();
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
    this.moonKey = "";
  }

  setView(view) {
    this.view = view;
    this.resize();
  }

  setCrew(crew) {
    this.crew = crew;
  }

  makeSnow() {
    const rand = rng(7);
    this.flakes = [];
    for (let i = 0; i < 90; i++) this.flakes.push({ x: rand(), y: rand(), r: 0.9 + rand() * 0.9, v: 16 + rand() * 16, s: rand() * 6, depth: 0, rot: rand() * 6 });
    for (let i = 0; i < 36; i++) this.flakes.push({ x: rand(), y: rand(), r: 2.6 + rand() * 2, v: 38 + rand() * 30, s: rand() * 6, depth: 1, rot: rand() * 6 });
  }

  replayIntro() {
    this.introAt = performance.now();
  }

  // ---------- world building ----------

  setWorld(world) {
    this.world = world;
    this.particles = [];
    this.confetti = [];
    this.words = [];
    this.stamps = [];
    const rand = rng(world.seed ^ 0xa11ce);
    // three different shops, picked by the seed
    const order = [...SHOP_KEYS];
    const r2 = rng(world.seed ^ 0x5409);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(r2() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.shopOf = new Map(world.deliveries.map((h, k) => [h, order[k]]));
    this.houses = world.houses.map((h) => this.buildHouse(h, rng(world.seed + h.i * 7919)));
    this.ground = jaggedPath(this.groundPoints(world, rand), rand, 16, 1.2);
    this.layers = [
      this.buildBackLayer(world, rand, 0.25, C.far, 0),
      this.buildBackLayer(world, rand, 0.55, C.mid, 1),
    ];
  }

  /** "Bakery", "Toys"... for a delivery house index, or null. */
  shopName(houseIndex) {
    const k = this.shopOf?.get(houseIndex);
    return k ? SHOPS[k].sign : null;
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
    const shopKey = this.shopOf.get(h.i) ?? null;
    const shop = shopKey ? SHOPS[shopKey] : null;
    const body = [[h.x0, -12], ...h.roof, [h.x1, -12]];
    if (h.roof[h.roof.length - 1][1] !== h.wall) body.splice(body.length - 1, 0, [h.x1, h.wall]);
    const path = jaggedPath(body, rand, 9, 1.15);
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
      chimney = jaggedPath([[c.x0, base], [c.x0, c.top], [c.x0 - 3, c.top], [c.x0 - 3, c.top + 7], [c.x1 + 3, c.top + 7], [c.x1 + 3, c.top], [c.x1, c.top], [c.x1, base]], rand, 8, 0.5);
    }
    const w = h.x1 - h.x0;
    const windows = [];
    const style = shop ? shop.upper : ["grid", "arch", "round", "tall", "shutter", "grid", "arch"][Math.floor(rand() * 7)];
    const startY = shop ? 92 : 30;
    const cols = Math.max(1, Math.floor((w - 30) / (style === "tall" ? 40 : 46)));
    const ww = style === "tall" ? 14 : style === "round" ? 20 : 18;
    const wh = style === "tall" ? 34 : style === "round" ? 20 : 24;
    const gap = (w - cols * ww) / (cols + 1);
    for (let row = 0, y = startY; y + wh + 2 < h.wall - 12; row++, y += 50) {
      for (let c = 0; c < cols; c++) {
        if (!shop && row === 0 && c === Math.floor(cols / 2)) continue;
        if (shop?.bigClock && row === 0 && Math.abs(c - (cols - 1) / 2) < 1) continue;
        if (shop?.bay && row === 0 && Math.abs(c - (cols - 1) / 2) < 1) continue;
        const lit = shop || rand() < 0.72;
        windows.push({ x: h.x0 + gap + c * (ww + gap), y, w: ww, h: wh, style, on: lit ? 0.4 + rand() * rand() * 7 : Infinity });
      }
    }
    const doorX = h.x0 + w / 2 - 11;
    // shop dressing: props that change the outline (awnings and signs stick out)
    let deco = null;
    if (shop) {
      const props = [];
      const r3 = rng(h.i * 131 + 7);
      for (let i = 0; i < 9; i++) props.push(r3());
      deco = { key: shopKey, shop, props };
    }
    return { h, path, snow, chimney, windows, door: { x: doorX, w: 22, h: 34 }, deco };
  }

  // ---------- events from the server ----------

  event(e, sleigh) {
    if (!sleigh) return;
    const x = sleigh.x;
    const y = sleigh.y;
    const motion = !this.reduced;
    if (e.e === "land") {
      const touch = e.touch ?? (e.q === "clean" ? "firm" : "thud");
      // the touchdown readout, in the receipt's voice: rubber stamps by the roof
      const base = { feather: 300, firm: 200, thud: 80 }[touch] ?? 0;
      const lines = [{ text: `${touch.toUpperCase()} +${base}`, tone: touch }];
      if (e.chimney) lines.push({ text: "CHIMNEY +150", tone: "chimney" });
      const extra = (e.pts ?? 0) - base - (e.chimney ? 150 : 0);
      if (e.streak > 1 && extra > 0) lines.push({ text: `STREAK x${e.streak} +${extra}`, tone: "feather" });
      const h0 = this.world.houses[e.h];
      const px = h0?.patch ? (h0.patch.x0 + h0.patch.x1) / 2 : x;
      const py = h0?.patch ? h0.patch.y : y;
      lines.forEach((l, k) => this.stamps.push({ ...l, x: px + (k % 2 ? 26 : -10), y: py + 150 + k * 34, t: performance.now() + k * 170, rot: (k % 2 ? 0.07 : -0.09) }));
      const n = touch === "thud" ? 46 : touch === "firm" ? 26 : 16;
      this.puff(x, y, motion ? n : 8, touch === "thud" ? 1.5 : 1);
      if (motion) {
        const impact = e.impact ?? (touch === "thud" ? 120 : 50);
        this.fx.hit = touch === "thud" ? 0.12 : 0.07;
        this.fx.frozen = sleigh;
        this.fx.shake = clamp(impact / 14, 1.5, touch === "thud" ? 12 : 6);
        this.fx.squash = touch === "feather" ? 0.5 : 1;
      }
      // the elves lob the gift into the chimney
      const h = this.world.houses[e.h];
      if (h?.chimney) {
        const c = h.chimney;
        this.particles.push({ kind: "gift", x0: x - 14, y0: y + 30, x1: (c.x0 + c.x1) / 2, y1: c.top + 6, age: 0, life: 0.65, x: x, y: y });
      }
    } else if (e.e === "bounce") {
      this.word(e.what === "chimney" ? "Chimney!" : "Bump", x, y + 104, "small");
      this.puff(x, y, motion ? 14 : 5);
      if (motion) this.fx.shake = Math.max(this.fx.shake, 4);
    } else if (e.e === "ground") {
      this.word("Snowbank!", x, y + 104, "small");
      this.puff(x, y, motion ? 30 : 8, 1.3);
      if (motion) this.fx.shake = Math.max(this.fx.shake, 5);
    } else if (e.e === "turn") {
      this.word("Reindeer swing round", x, y + 104, "small");
    } else if (e.e === "takeoff") {
      this.puff(x, y, motion ? 14 : 4, 0.8);
    } else if (e.e === "gust" && e.on) {
      this.word("Tailwind", x, y + 104, "small");
    } else if (e.e === "updraft" && e.on) {
      this.word("Chimney updraft", x, y + 104, "small");
    }
  }

  word(text, x, y, kind = "small") {
    this.words.push({ text, x, y, t: performance.now(), kind });
    if (this.words.length > 6) this.words.shift();
  }

  puff(x, y, n, power = 1) {
    const rand = Math.random;
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (0.1 + rand() * 0.8);
      const sp = (60 + rand() * 120) * power;
      this.particles.push({ kind: "puff", x: x + (rand() - 0.5) * 50, y: y + rand() * 6, vx: Math.cos(a) * sp * (rand() < 0.5 ? -1 : 1), vy: Math.sin(a) * sp * 0.8, life: 0.6 + rand() * 0.6, age: 0, r: 2 + rand() * 4.5 });
    }
  }

  /** The ending: paper confetti bursts over the town. Calls onBurst for each pop. */
  celebrate(onBurst) {
    const bursts = this.reduced ? 1 : 6;
    for (let b = 0; b < bursts; b++) {
      setTimeout(() => {
        const x = this.W * (0.16 + Math.random() * 0.68);
        const y = this.H * (0.14 + Math.random() * 0.3);
        const n = this.reduced ? 26 : 70;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = this.reduced ? 0 : 140 + Math.random() * 260;
          this.confetti.push({
            x: this.reduced ? Math.random() * this.W : x, y: this.reduced ? -10 - Math.random() * this.H * 0.3 : y,
            vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
            rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14,
            w: 8 + Math.random() * 8, h: 4 + Math.random() * 5,
            color: CONFETTI[Math.floor(Math.random() * CONFETTI.length)],
            age: 0, life: 2.6 + Math.random() * 1.4, ph: Math.random() * 6,
          });
        }
        onBurst?.(b);
      }, b * 320);
    }
  }

  // ---------- frame ----------

  frame(now, snapIn, local = {}) {
    let dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    const ctx = this.ctx;
    const { W, H, dpr } = this;
    if (!W || !this.world) return;
    const t = (now - this.t0) / 1000;
    const intro = this.reduced ? 10 : (now - this.introAt) / 1000;

    // hit-stop: hold the sleigh and the particles for a beat on touchdown
    let snap = snapIn;
    let simDt = dt;
    if (this.fx.hit > 0) {
      this.fx.hit -= dt;
      snap = this.fx.frozen ?? snapIn;
      simDt = 0;
    }
    if (this.fx.shake > 0.1) {
      this.fx.sx = (Math.random() * 2 - 1) * this.fx.shake;
      this.fx.sy = (Math.random() * 2 - 1) * this.fx.shake;
      this.fx.shake *= Math.exp(-dt * 11);
    } else {
      this.fx.sx = this.fx.sy = this.fx.shake = 0;
    }
    this.fx.squash *= Math.exp(-dt * 9);

    // camera
    const visW = W / this.sc;
    const visH = H / this.sc;
    if (snap && this.view === "flight") {
      const lead = snap.d > 0 ? 0.36 : 0.64;
      const target = snap.x - visW * lead;
      this.camX += (target - this.camX) * Math.min(1, dt * 2.6);
      const topRoom = (W < 760 ? 220 : 170) / this.sc;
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

    this.screen();
    ctx.fillStyle = this.skyGrad;
    ctx.fillRect(-20, -20, W + 40, H + 40);

    for (const s of this.stars) {
      if (this.covered(s.x * W, s.y * H)) continue;
      const a = this.reduced ? 0.55 : 0.35 + 0.3 * Math.sin(t * 1.3 + s.p);
      ctx.fillStyle = `rgba(244,246,250,${a.toFixed(2)})`;
      ctx.fillRect(s.x * W, s.y * H, s.r, s.r);
    }

    const moon = this.drawMoon(ctx, intro);

    // the opening move: the same sleigh crosses the moon
    if (this.view === "start") {
      const cycle = this.reduced ? -1 : (intro - 1.6) % 18;
      if (cycle >= 0 && cycle < 3.4) {
        const u = cycle / 3.4;
        const sx = moon.x - moon.r * 3.4 + u * moon.r * 6.8;
        const sy = moon.y + moon.r * 0.2 - Math.sin(u * Math.PI) * moon.r * 0.55;
        ctx.save();
        ctx.translate(sx, sy);
        const k = moon.r / 80;
        ctx.scale(k, -k);
        ctx.rotate(-Math.cos(u * Math.PI) * 0.18);
        this.drawTeam(ctx, { r: 0.4, b: 0, speed: 1, phase: t * 9 });
        ctx.restore();
      }
    }

    const popup = (i) => {
      if (this.reduced) return 1;
      const u = clamp((intro - i * 0.28) / 0.9, 0, 1);
      return u === 0 ? 0 : easeOutBack(u);
    };

    if (!this.reduced) this.drawSnow(dt, 0, camDX);

    for (let i = 0; i < this.layers.length; i++) {
      const L = this.layers[i];
      const p = popup(i);
      if (p <= 0) continue;
      const f = this.reduced ? 0 : L.f;
      this.worldTransform(f, L.f * 0.5, p, i === 0 ? 40 : 0);
      ctx.fillStyle = C.shadow;
      ctx.save();
      ctx.translate(2 / this.sc, -4 / this.sc);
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

    const target = snap ? nextTarget(this.world, snap) : this.world.deliveries[0];
    const pNear = popup(2);
    if (pNear > 0) {
      this.worldTransform(1, 1, pNear, 0);
      ctx.fillStyle = C.shadow;
      ctx.save();
      ctx.translate(2 / this.sc, -4 / this.sc);
      ctx.fill(this.ground);
      ctx.restore();
      ctx.fillStyle = C.snow;
      ctx.fill(this.ground);
      ctx.fillStyle = this.grain;
      ctx.fill(this.ground);
      const x0 = this.camX - 120;
      const x1 = this.camX + visW + 120;
      if (this.view === "flight") this.drawWind(ctx, t, snap, x0, x1);
      for (const hb of this.houses) {
        if (hb.h.x1 + 60 < x0 || hb.h.x0 - 60 > x1) continue;
        this.drawHouse(ctx, hb, t, snap, target);
      }
      if (pNear > 0.95) {
        for (const hb of this.houses) {
          if (!hb.h.delivery || hb.h.x1 < x0 || hb.h.x0 > x1) continue;
          this.drawLandingStrip(ctx, hb.h, t, snap, target);
        }
      }
    }

    this.worldTransform(1, 1, 1, 0);
    if (snap && this.view === "flight") this.drawShadow(ctx, snap);
    this.updateParticles(simDt, t, snap);
    if (snap && this.view === "flight") this.drawSleigh(ctx, snap, local, simDt);

    // screen-space overlays
    this.screen();
    this.clear = []; // canvas labels drawn this frame: the near snow skips them
    if (snap && this.view === "flight" && !this.quiet) {
      this.drawCrewTags(ctx, snap, local);
      if (snap.ph === "flying" && this.crew.me !== "brake") this.drawDial(ctx, snap, target);
      if (this.hint) this.drawHint(ctx, snap, t);
    }
    if (!this.hint && this.hintAt) {
      this.falling = { ...this.hintAt, t0: now };
      this.hintAt = null;
    }
    if (this.falling) this.drawFalling(ctx, now);
    this.drawStamps(ctx, now);
    this.drawWords(ctx, now);
    if (snap && this.view === "flight" && !this.quiet) this.drawPointer(ctx, snap, target, t);
    this.drawConfetti(ctx, dt);
    if (!this.reduced) this.drawSnow(dt, 1, camDX);
  }

  screen() {
    const { dpr, ctx } = this;
    ctx.setTransform(dpr, 0, 0, dpr, this.fx.sx * dpr, this.fx.sy * dpr);
  }

  /** Paper layers use a y-up world transform with optional pop-up hinge at the ground line. */
  worldTransform(fx, fy, pop, lift) {
    const { dpr, sc, ctx } = this;
    const s = sc * dpr;
    ctx.setTransform(s, 0, 0, -s * pop, (-this.camX * fx * sc + this.fx.sx) * dpr, (this.H - (30 - this.camY * fy) * sc + this.fx.sy) * dpr);
    if (lift) ctx.translate(0, lift);
  }

  toScreen(x, y) {
    return [(x - this.camX) * this.sc + this.fx.sx, this.H - (y + 30 - this.camY) * this.sc + this.fx.sy];
  }

  windowLight(w, t, max) {
    if (t < w.on) return 0;
    const since = t - w.on;
    if (since < 0.9) {
      const f = Math.sin(since * 40 + w.on * 13) > 0.2 ? 1 : 0.35;
      return max * (since / 0.9) * f;
    }
    return max;
  }

  drawMoon(ctx, intro) {
    const { W, H } = this;
    const narrow = W < 760;
    const r = clamp(40 * this.sc, 26, 64);
    const drift = this.reduced || this.view === "start" ? 0 : (this.camX * 0.03 * this.sc) % (W * 0.3);
    const [fx, fy] = this.view === "start" ? (narrow ? [0.74, 0.6] : [0.88, 0.11]) : narrow ? [0.72, 0.42] : [0.7, 0.32];
    const x = W * fx - drift;
    const y = H * fy;
    const key = `${Math.round(r)}`;
    if (this.moonKey !== key) {
      const rand = rng(404);
      this.moonKey = key;
      this.moonPath = jaggedPath(circlePoints(0, 0, r, 44, rand, r * 0.018), rand, 4, 0.4);
      this.craters = [[-0.32, -0.18, 0.24], [0.26, 0.2, 0.17], [0.04, 0.46, 0.11], [-0.05, -0.52, 0.08]].map(([dx, dy, rr]) =>
        ({ p: jaggedPath(circlePoints(dx * r, dy * r, rr * r, 16, rand, rr * r * 0.06), rand, 3, 0.3) }));
    }
    const a = this.reduced ? 1 : clamp((intro - 0.2) / 0.8, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(x, y);
    ctx.fillStyle = C.shadow;
    ctx.save();
    ctx.translate(2, 4);
    ctx.fill(this.moonPath);
    ctx.restore();
    ctx.fillStyle = "#F1EEE4";
    ctx.fill(this.moonPath);
    // craters are smaller paper discs laid on top, each with its own shadow
    for (const c of this.craters) {
      ctx.fillStyle = "rgba(61,85,132,0.16)";
      ctx.save();
      ctx.translate(1, 1.5);
      ctx.fill(c.p);
      ctx.restore();
      ctx.fillStyle = "#E4E0D3";
      ctx.fill(c.p);
    }
    ctx.fillStyle = this.grain;
    ctx.fill(this.moonPath);
    ctx.restore();
    return { x, y, r };
  }

  drawHouse(ctx, hb, t, snap, target) {
    const { h } = hb;
    const sc = this.sc;
    const deco = hb.deco;
    const delivered = snap ? deliveryState(this.world, snap, h.i) : null;
    // body with paper drop shadow
    ctx.fillStyle = C.shadow;
    ctx.save();
    ctx.translate(2 / sc, -4 / sc);
    ctx.fill(hb.path);
    if (hb.chimney) ctx.fill(hb.chimney);
    ctx.restore();
    ctx.fillStyle = deco ? deco.shop.paper : C.near;
    ctx.fill(hb.path);
    if (hb.chimney) {
      ctx.fillStyle = C.near;
      ctx.fill(hb.chimney);
    }
    ctx.fillStyle = this.grain;
    ctx.fill(hb.path);

    for (const w of hb.windows) this.drawWindow(ctx, w, t, deco ? deco.shop.paper : C.near);
    if (deco) this.drawShop(ctx, hb, t, h.i === target && !delivered);
    else {
      ctx.fillStyle = C.mid;
      ctx.fillRect(hb.door.x, -6, hb.door.w, hb.door.h);
    }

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

    // glowing chimney until the gift is in
    if (h.delivery && !delivered && h.chimney) {
      const c = h.chimney;
      const cx = (c.x0 + c.x1) / 2;
      const pulse = 0.5 + 0.2 * Math.sin(t * 2.4 + h.i);
      const g = ctx.createRadialGradient(cx, c.top + 6, 2, cx, c.top + 6, 60);
      g.addColorStop(0, `rgba(255,207,112,${pulse.toFixed(2)})`);
      g.addColorStop(1, "rgba(255,207,112,0)");
      ctx.fillStyle = g;
      ctx.fillRect(cx - 60, c.top - 54, 120, 120);
      ctx.fillStyle = C.window;
      ctx.fillRect(c.x0 + 2, c.top + 4, c.x1 - c.x0 - 4, 3);
    }
  }

  drawWindow(ctx, w, t, wall) {
    const a = this.windowLight(w, t, 1);
    const lit = a > 0 ? `rgba(255,207,112,${a.toFixed(2)})` : C.darkWindow;
    const shape = () => {
      ctx.beginPath();
      if (w.style === "round") ctx.arc(w.x + w.w / 2, w.y + w.h / 2, w.w / 2, 0, Math.PI * 2);
      else if (w.style === "arch") {
        ctx.moveTo(w.x, w.y);
        ctx.lineTo(w.x, w.y + w.h - w.w / 2);
        ctx.arc(w.x + w.w / 2, w.y + w.h - w.w / 2, w.w / 2, Math.PI, 0, true);
        ctx.lineTo(w.x + w.w, w.y);
        ctx.closePath();
      } else ctx.rect(w.x, w.y, w.w, w.h);
    };
    if (a > 0 && a < 1) {
      ctx.fillStyle = C.darkWindow;
      shape();
      ctx.fill();
    }
    ctx.fillStyle = lit;
    shape();
    ctx.fill();
    ctx.fillStyle = wall;
    if (w.style === "round") {
      ctx.fillRect(w.x + w.w / 2 - 1, w.y, 2, w.h);
      ctx.fillRect(w.x, w.y + w.h / 2 - 1, w.w, 2);
    } else if (w.style === "tall") {
      ctx.fillRect(w.x + w.w / 2 - 1, w.y, 2, w.h);
      ctx.fillRect(w.x, w.y + w.h * 0.33, w.w, 2);
      ctx.fillRect(w.x, w.y + w.h * 0.66, w.w, 2);
    } else if (w.style === "shutter") {
      ctx.fillRect(w.x + w.w / 2 - 1, w.y, 2, w.h);
      ctx.fillStyle = C.mid;
      ctx.fillRect(w.x - 6, w.y - 1, 5, w.h + 2);
      ctx.fillRect(w.x + w.w + 1, w.y - 1, 5, w.h + 2);
    } else {
      ctx.fillRect(w.x + w.w / 2 - 1, w.y, 2, w.h);
      if (w.style === "grid") ctx.fillRect(w.x, w.y + w.h / 2 - 1, w.w, 2);
    }
    // sill
    ctx.fillStyle = C.snow;
    ctx.fillRect(w.x - 2, w.y - 3, w.w + 4, 2.5);
  }

  drawShop(ctx, hb, t, isTarget) {
    const { h, deco } = hb;
    const { shop, props } = deco;
    const w = h.x1 - h.x0;
    const cx = h.x0 + w / 2;
    const lit = isTarget ? 1 : 0.85;
    // shop windows either side of the door
    const sw = Math.max(40, w / 2 - 34);
    const wins = [[h.x0 + 12, sw], [h.x1 - 12 - sw, sw]];
    for (const [wx, ww] of wins) {
      ctx.fillStyle = `rgba(255,207,112,${lit})`;
      ctx.fillRect(wx, 8, ww, 40);
      this.drawDisplay(ctx, shop.display, wx, 8, ww, props);
      ctx.fillStyle = shop.paper;
      ctx.fillRect(wx + ww / 2 - 1, 8, 2, 40);
      ctx.fillStyle = C.snow;
      ctx.fillRect(wx - 3, 5, ww + 6, 3);
    }
    // door with a little lit fanlight
    ctx.fillStyle = C.mid;
    ctx.fillRect(cx - 12, -6, 24, 46);
    ctx.fillStyle = C.window;
    ctx.beginPath();
    ctx.arc(cx, 40, 9, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = C.brass;
    ctx.fillRect(cx + 6, 18, 3, 3);

    // awning: scalloped stripes that overhang both walls
    if (shop.awning) {
      const ax0 = h.x0 - 9;
      const ax1 = h.x1 + 9;
      const top = 70;
      const bot = 56;
      const n = Math.max(8, Math.round((ax1 - ax0) / 16));
      const sw2 = (ax1 - ax0) / n;
      ctx.fillStyle = C.shadow;
      ctx.fillRect(ax0 + 2, bot - 6, ax1 - ax0, top - bot);
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = shop.awning[i % 2];
        const x = ax0 + i * sw2;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x + sw2, top);
        ctx.lineTo(x + sw2, bot);
        ctx.arc(x + sw2 / 2, bot, sw2 / 2, 0, Math.PI, true);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      // a fascia board instead
      ctx.fillStyle = C.shadow;
      ctx.fillRect(h.x0 + 8, 52, w - 12, 20);
      ctx.fillStyle = "#14203A";
      ctx.fillRect(h.x0 + 6, 56, w - 12, 20);
      this.signText(ctx, shop.sign.toUpperCase(), cx, 61, 12, C.window);
    }

    // hanging sign on a bracket, sticking out past the wall
    if (shop.hang) {
      const bx = h.x1;
      const by = 112;
      ctx.strokeStyle = C.near;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + 42, by);
      ctx.moveTo(bx, by - 14);
      ctx.lineTo(bx + 16, by);
      ctx.stroke();
      const swing = this.reduced ? 0 : Math.sin(t * 1.4 + h.i) * 0.05;
      ctx.save();
      ctx.translate(bx + 30, by);
      ctx.rotate(swing);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-10, 0);
      ctx.lineTo(-10, -6);
      ctx.moveTo(10, 0);
      ctx.lineTo(10, -6);
      ctx.stroke();
      ctx.fillStyle = C.shadow;
      ctx.fillRect(-19, -33, 40, 28);
      ctx.fillStyle = C.wood;
      ctx.fillRect(-21, -30, 40, 26);
      ctx.fillStyle = C.brass;
      ctx.fillRect(-21, -30, 40, 2);
      this.signText(ctx, shop.sign, -1, -22, shop.sign.length > 5 ? 8.5 : 10, "#F3E1BF");
      ctx.restore();
    }
    if (shop.clock || shop.bigClock) {
      const r = shop.bigClock ? 22 : 13;
      const y = Math.min(h.wall - r - 14, shop.bigClock ? 120 : 132);
      ctx.fillStyle = C.shadow;
      ctx.beginPath();
      ctx.arc(cx + 2, y - 3, r + 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = C.brass;
      ctx.beginPath();
      ctx.arc(cx, y, r + 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#F3E9D2";
      ctx.beginPath();
      ctx.arc(cx, y, r, 0, Math.PI * 2);
      ctx.fill();
      // it is always five to midnight on Christmas Eve
      ctx.strokeStyle = C.near;
      ctx.lineCap = "round";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.lineTo(cx, y + r * 0.7);
      ctx.moveTo(cx, y);
      const a = Math.PI / 2 + (Math.PI * 2 * 55) / 60;
      ctx.lineTo(cx + Math.cos(a) * r * 0.85, y + Math.sin(a) * r * 0.85);
      ctx.stroke();
    }
    if (shop.postbox) {
      const px = h.x0 - 16;
      ctx.fillStyle = C.shadow;
      ctx.fillRect(px + 2, -4, 14, 36);
      ctx.fillStyle = C.sleigh;
      ctx.fillRect(px, -2, 14, 34);
      ctx.beginPath();
      ctx.arc(px + 7, 32, 7, 0, Math.PI);
      ctx.fill();
      ctx.fillStyle = "#14203A";
      ctx.fillRect(px + 3, 22, 8, 2);
      ctx.fillStyle = C.snow;
      ctx.beginPath();
      ctx.ellipse(px + 7, 39, 8, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (shop.bay) {
      const bw = 46;
      const y0 = 96;
      ctx.fillStyle = C.shadow;
      ctx.beginPath();
      ctx.moveTo(cx - bw / 2 + 2, y0 - 4);
      ctx.lineTo(cx - bw / 2 - 6 + 2, y0 + 8 - 4);
      ctx.lineTo(cx - bw / 2 - 6 + 2, y0 + 40 - 4);
      ctx.lineTo(cx + bw / 2 + 6 + 2, y0 + 40 - 4);
      ctx.lineTo(cx + bw / 2 + 6 + 2, y0 + 8 - 4);
      ctx.lineTo(cx + bw / 2 + 2, y0 - 4);
      ctx.fill();
      ctx.fillStyle = C.wood;
      ctx.beginPath();
      ctx.moveTo(cx - bw / 2, y0);
      ctx.lineTo(cx - bw / 2 - 6, y0 + 8);
      ctx.lineTo(cx - bw / 2 - 6, y0 + 40);
      ctx.lineTo(cx + bw / 2 + 6, y0 + 40);
      ctx.lineTo(cx + bw / 2 + 6, y0 + 8);
      ctx.lineTo(cx + bw / 2, y0);
      ctx.fill();
      ctx.fillStyle = C.window;
      ctx.fillRect(cx - bw / 2, y0 + 8, bw, 26);
      this.drawDisplay(ctx, "books", cx - bw / 2, y0 + 8, bw, props);
      ctx.fillStyle = C.wood;
      ctx.fillRect(cx - 1, y0 + 8, 2, 26);
    }
  }

  drawDisplay(ctx, kind, x, y, w, props) {
    // tiny window displays: silhouettes against the lamplight
    ctx.fillStyle = "rgba(28,42,71,0.55)";
    const n = Math.max(2, Math.floor(w / 16));
    for (let i = 0; i < n; i++) {
      const px = x + 6 + (i * (w - 12)) / n + 3;
      const p = props[i % props.length];
      ctx.beginPath();
      if (kind === "loaves") ctx.ellipse(px + 3, y + 7, 6, 4 + p * 2, 0, 0, Math.PI * 2);
      else if (kind === "toys") {
        if (p < 0.5) ctx.arc(px + 3, y + 7, 5, 0, Math.PI * 2);
        else ctx.rect(px - 1, y + 2, 9, 9 + p * 6);
      } else if (kind === "jars") {
        ctx.rect(px - 1, y + 2, 8, 12 + p * 4);
        ctx.rect(px, y + 14 + p * 4, 6, 3);
      } else if (kind === "books") ctx.rect(px - 1, y + 2, 4 + p * 3, 10 + p * 10);
      else if (kind === "clocks") ctx.arc(px + 3, y + 10 + p * 6, 4 + p * 2, 0, Math.PI * 2);
      else ctx.rect(px - 2, y + 2, 10, 7 + p * 8);
      ctx.fill();
    }
  }

  signText(ctx, text, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, -1);
    ctx.font = `800 ${size}px ${DISPLAY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  /** Lantern lights along the landing roof, red ones by the chimney, and a bobbing arrow. */
  drawLandingStrip(ctx, h, t, snap, target) {
    const p = h.patch;
    if (!p) return;
    const state = snap ? deliveryState(this.world, snap, h.i) : null;
    const isTarget = h.i === target && !state;
    const zone = p.zone ?? p.x1 - 50;
    if (isTarget) {
      // the touchdown zone, lit on the roof itself: gold to land on, red by the chimney
      const pulse = this.reduced ? 0.9 : 0.72 + 0.2 * Math.sin(t * 4);
      const glow = ctx.createLinearGradient(0, p.y, 0, p.y + 46);
      glow.addColorStop(0, `rgba(255,207,112,${(0.42 * pulse).toFixed(2)})`);
      glow.addColorStop(1, "rgba(255,207,112,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(p.x0, p.y, p.x1 - p.x0, 46);
      ctx.fillStyle = C.shadow;
      ctx.fillRect(p.x0 + 2, p.y - 3, p.x1 - p.x0, 6);
      ctx.fillStyle = `rgba(255,207,112,${pulse.toFixed(2)})`;
      ctx.fillRect(p.x0, p.y - 1, zone - p.x0, 6);
      ctx.fillStyle = `rgba(240,90,70,${pulse.toFixed(2)})`;
      ctx.fillRect(zone, p.y - 1, p.x1 - zone, 6);
      ctx.fillStyle = this.grain;
      ctx.fillRect(p.x0, p.y - 1, p.x1 - p.x0, 6);
    }
    // string of lights
    const y = p.y + 9;
    ctx.strokeStyle = "rgba(28,42,71,0.9)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    const n = Math.max(6, Math.round((p.x1 - p.x0) / 22));
    for (let i = 0; i <= n; i++) {
      const x = p.x0 + ((p.x1 - p.x0) * i) / n;
      const sag = Math.sin((i / n) * Math.PI * 4) * 1.5;
      if (i) ctx.lineTo(x, y - 3 + sag);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
    for (let i = 0; i <= n; i++) {
      const x = p.x0 + ((p.x1 - p.x0) * i) / n;
      const inZone = x >= zone - 2;
      let a = state ? 0.3 : isTarget ? 0.75 + 0.25 * Math.sin(t * 5 - i * 0.6) : 0.5;
      if (this.reduced && isTarget) a = 0.95;
      const col = inZone ? `rgba(240,90,70,${a.toFixed(2)})` : `rgba(255,207,112,${a.toFixed(2)})`;
      if (isTarget) {
        const g = ctx.createRadialGradient(x, y - 4, 0, x, y - 4, 13);
        g.addColorStop(0, inZone ? "rgba(240,90,70,0.45)" : "rgba(255,207,112,0.45)");
        g.addColorStop(1, "rgba(255,207,112,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x - 13, y - 17, 26, 26);
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(x, y - 5, 2.6, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!isTarget) return;
    // the bonus zone gets a small paper label
    const zx = (zone + p.x1) / 2;
    this.signLabel(ctx, "+150", zx, p.y + 34);
    // the bobbing arrow is only a backup now: it fades out as the sleigh gets close
    const far = snap ? Math.abs((p.x0 + p.x1) / 2 - snap.x) : 1000;
    const arrowA = clamp((far - 240) / 200, 0, 1);
    if (arrowA <= 0) return;
    const bob = this.reduced ? 0 : Math.sin(t * 3.2) * 8;
    const ax = (p.x0 + zone) / 2;
    const ay = p.y + 92 + bob;
    ctx.save();
    ctx.globalAlpha = arrowA;
    ctx.translate(ax, ay);
    ctx.scale(0.8, 0.8);
    ctx.translate(-ax, -ay);
    const arrow = new Path2D();
    arrow.moveTo(ax - 9, ay + 28);
    arrow.lineTo(ax + 9, ay + 28);
    arrow.lineTo(ax + 9, ay + 10);
    arrow.lineTo(ax + 20, ay + 10);
    arrow.lineTo(ax, ay - 10);
    arrow.lineTo(ax - 20, ay + 10);
    arrow.lineTo(ax - 9, ay + 10);
    arrow.closePath();
    ctx.fillStyle = C.shadow;
    ctx.save();
    ctx.translate(2, -3);
    ctx.fill(arrow);
    ctx.restore();
    ctx.fillStyle = C.window;
    ctx.fill(arrow);
    ctx.fillStyle = this.grain;
    ctx.fill(arrow);
    ctx.restore();
  }

  signLabel(ctx, text, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, -1);
    ctx.font = `800 11px ${DISPLAY}`;
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = C.shadow;
    ctx.fillRect(-w / 2 + 1.5, -8 + 2.5, w, 15);
    ctx.fillStyle = "#F0E6D2";
    ctx.fillRect(-w / 2, -8, w, 15);
    ctx.fillStyle = "#B3122E";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  /** Updraft columns over later chimneys, and the tailwind band. */
  drawWind(ctx, t, snap, x0, x1) {
    const w = this.world;
    if (this.reduced) return;
    for (const u of w.updrafts ?? []) {
      if (u.x1 < x0 || u.x0 > x1) continue;
      if (snap && deliveryState(w, snap, u.house)) continue;
      const h = w.houses[u.house];
      const base = h.chimney ? h.chimney.top : h.wall;
      ctx.strokeStyle = "rgba(244,246,250,0.22)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (let k = 0; k < 5; k++) {
        const x = u.x0 + ((u.x1 - u.x0) * (k + 0.5)) / 5;
        const span = u.top - base;
        const off = ((t * 70 + k * 41) % span);
        ctx.beginPath();
        for (let s = 0; s < 4; s++) {
          const yy = base + ((off + s * 14) % span);
          const xx = x + Math.sin(yy * 0.05 + k) * 4;
          if (s) ctx.lineTo(xx, yy);
          else ctx.moveTo(xx, yy);
        }
        ctx.stroke();
      }
    }
    for (const g of w.gusts ?? []) {
      if (g.x1 < x0 || g.x0 > x1) continue;
      ctx.strokeStyle = "rgba(244,246,250,0.2)";
      ctx.lineWidth = 1.6;
      for (let k = 0; k < 9; k++) {
        const y = g.y0 + ((g.y1 - g.y0) * (k + 0.5)) / 9;
        const len = 40 + (k % 3) * 16;
        const x = g.x0 + ((t * (110 + k * 7) + k * 97) % (g.x1 - g.x0 + len)) - len;
        ctx.beginPath();
        ctx.moveTo(Math.max(g.x0, x), y);
        ctx.quadraticCurveTo(x + len * 0.5, y + 3, Math.min(g.x1, x + len), y);
        ctx.stroke();
      }
    }
  }

  surfaceAt(x) {
    let y = 6;
    for (const h of this.world.houses) {
      if (x < h.x0 || x > h.x1) continue;
      y = Math.max(y, roofAt(h.roof, x));
      if (h.chimney && x >= h.chimney.x0 && x <= h.chimney.x1) y = Math.max(y, h.chimney.top);
    }
    return y;
  }

  drawShadow(ctx, s) {
    const surf = this.surfaceAt(s.x);
    const alt = Math.max(0, s.y - surf);
    const a = clamp(0.5 - alt / 700, 0.1, 0.5);
    const rx = 30 + Math.min(alt, 500) * 0.05;
    ctx.fillStyle = `rgba(6,12,28,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(s.x + s.d * 22, surf + 2, rx + 22, 4 + Math.min(alt, 400) * 0.006, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  updateParticles(dt, t, snap) {
    const ctx = this.ctx;
    this.smokeClock += dt;
    if (this.smokeClock > 0.22 && !this.reduced) {
      this.smokeClock = 0;
      for (const i of this.world.deliveries) {
        const h = this.world.houses[i];
        if (!h.chimney) continue;
        if (snap && deliveryState(this.world, snap, i)) continue;
        const c = h.chimney;
        const up = (this.world.updrafts ?? []).find((u) => u.house === i);
        this.particles.push({ kind: "smoke", x: (c.x0 + c.x1) / 2, y: c.top + 8, vx: 6 + Math.random() * 6, vy: (up ? 46 : 22) + Math.random() * 10, life: up ? 3.6 : 3.2, age: 0, r: 4 });
      }
    }
    const keep = [];
    for (const p of this.particles) {
      p.age += dt;
      if (p.age >= p.life) {
        if (p.kind === "gift") this.puff(p.x1, p.y1, this.reduced ? 3 : 10, 0.5);
        continue;
      }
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
        p.vx *= 1 - dt * 1.5;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.fillStyle = `rgba(244,246,250,${(1 - u).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (1 + u * 0.6), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "spark") {
        p.vy -= 320 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        ctx.strokeStyle = p.snow ? `rgba(244,246,250,${(1 - u).toFixed(3)})` : `rgba(255,${Math.round(180 + 40 * (1 - u))},90,${(1 - u).toFixed(3)})`;
        ctx.lineWidth = p.snow ? 2.6 : 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      } else if (p.kind === "gift") {
        const e = u;
        p.x = lerp(p.x0, p.x1, e);
        p.y = lerp(p.y0, p.y1, e) + Math.sin(e * Math.PI) * 70;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(e * 5);
        ctx.fillStyle = C.shadow;
        ctx.fillRect(-5, -7, 12, 12);
        ctx.fillStyle = C.sleigh;
        ctx.fillRect(-6, -6, 12, 12);
        ctx.fillStyle = C.window;
        ctx.fillRect(-1, -6, 2, 12);
        ctx.fillRect(-6, -1, 12, 2);
        ctx.restore();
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
    // sparks and snow spray from the runners while the brake is on
    if (flying && b > 0.15 && dt > 0) {
      const n = this.reduced ? (Math.random() < 0.3 ? 1 : 0) : Math.random() < b ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const snow = Math.random() < 0.4;
        this.particles.push({ kind: "spark", snow, x: s.x - s.d * (24 + Math.random() * 10), y: s.y + 1, vx: -s.d * (60 + Math.random() * 140) + s.vx * 0.3, vy: 20 + Math.random() * 80, life: 0.25 + Math.random() * 0.35, age: 0 });
      }
    }
    const pitch = flying ? clamp(Math.atan2(s.vy, Math.max(80, Math.abs(s.vx))) * 0.6, -0.3, 0.3) : 0;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.scale(s.d, 1);
    ctx.rotate(pitch * s.d);
    const q = this.fx.squash;
    if (q > 0.01) ctx.scale(1 + 0.16 * q, 1 - 0.22 * q);
    // brake glow under the runners
    if (b > 0.1) {
      const g = ctx.createRadialGradient(-6, 0, 2, -6, 0, 46);
      g.addColorStop(0, `rgba(255,190,90,${(0.55 * b).toFixed(2)})`);
      g.addColorStop(1, "rgba(255,190,90,0)");
      ctx.fillStyle = g;
      ctx.fillRect(-52, -46, 92, 92);
    }
    this.drawTeam(ctx, { r, b, speed: flying ? speed : 0, phase: this.gallop, standing: s.ph === "unloading" || s.ph === "ended" });
    ctx.restore();
  }

  /** Sleigh at origin facing +x, y up; reindeer ahead. */
  drawTeam(ctx, { r = 0, b = 0, speed = 1, phase = 0, standing = false }) {
    const ink = C.near;
    const edge = C.snow;
    const deer = [62, 104];
    const lift = r * 3;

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
    ctx.strokeStyle = edge;
    ctx.lineWidth = 4;
    traces();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    traces();

    deer.forEach((dx, i) => this.drawDeer(ctx, dx, 4 + lift * (0.4 + i * 0.3), standing ? 0 : phase + i * 1.7, speed, ink, edge, r));

    // reins from the driver's hands to the lead reindeer: taut and lit when climbing
    const hx = 8;
    const hy = 34 - Math.max(0, r) * 3;
    const tx = deer[1] + 20;
    const ty = 44 + lift;
    const sag = r > 0.3 ? 0.5 : 14 * (1 - Math.min(1, Math.abs(r))) + 1.5;
    const reins = () => {
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.quadraticCurveTo((hx + tx) / 2, (hy + ty) / 2 - sag, tx, ty);
      ctx.stroke();
    };
    ctx.strokeStyle = edge;
    ctx.lineWidth = r > 0.3 ? 4 : 3;
    reins();
    ctx.strokeStyle = r > 0.3 ? C.window : r < -0.3 ? "#C9B48E" : "#E9D7B0";
    ctx.lineWidth = r > 0.3 ? 2.4 : 1.3;
    reins();

    // sack of gifts
    const sack = new Path2D();
    sack.ellipse(-18, 34, 13, 13, 0, 0, Math.PI * 2);
    const runner = new Path2D();
    runner.moveTo(-36, 6);
    runner.quadraticCurveTo(-36, 0, -28, 0);
    runner.lineTo(26, 0);
    runner.quadraticCurveTo(38, 0, 37, 11);
    runner.quadraticCurveTo(36, 16, 31, 14);
    const body = new Path2D();
    body.moveTo(-30, 7);
    body.lineTo(-31, 30);
    body.quadraticCurveTo(-31, 40, -22, 38);
    body.quadraticCurveTo(-18, 36, -16, 28);
    body.lineTo(14, 24);
    body.quadraticCurveTo(28, 23, 31, 13);
    body.lineTo(26, 7);
    body.closePath();
    const coat = new Path2D();
    coat.ellipse(1, 31, 9, 10, 0, 0, Math.PI * 2);
    const hat = new Path2D();
    hat.moveTo(-5, 46);
    hat.quadraticCurveTo(0, 60, 8, 54);
    hat.lineTo(6, 46);
    hat.closePath();
    // the sleigh's own brake lever at the back: it swings when the brake is held
    const la = -0.25 - b * 0.75;
    const lx = -30;
    const ly = 14;
    const lever = () => {
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + Math.sin(la) * 26, ly + Math.cos(la) * 26);
      ctx.stroke();
    };

    ctx.strokeStyle = edge;
    ctx.lineWidth = 4;
    ctx.stroke(sack);
    ctx.stroke(body);
    ctx.stroke(coat);
    ctx.stroke(hat);
    ctx.lineWidth = 5.5;
    lever();
    ctx.lineWidth = 6;
    ctx.stroke(runner);
    ctx.strokeStyle = b > 0.2 ? C.window : C.wood;
    ctx.lineWidth = 2.6;
    lever();
    ctx.fillStyle = b > 0.2 ? C.window : C.brass;
    ctx.beginPath();
    ctx.arc(lx + Math.sin(la) * 26, ly + Math.cos(la) * 26, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.mid;
    ctx.fill(sack);
    ctx.fillStyle = C.window;
    ctx.fillRect(-26, 40, 8, 8);
    ctx.fillStyle = C.snow;
    ctx.fillRect(-16, 42, 7, 9);
    ctx.fillStyle = C.sleigh;
    ctx.fill(coat);
    ctx.fill(hat);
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
    ctx.fillStyle = C.sleigh;
    ctx.fill(body);
    ctx.strokeStyle = C.window;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-26, 12);
    ctx.lineTo(22, 12);
    ctx.stroke();
    ctx.strokeStyle = b > 0.2 ? "#FFE3A6" : C.window;
    ctx.lineWidth = 2.6;
    ctx.stroke(runner);
    ctx.beginPath();
    ctx.moveTo(-18, 0);
    ctx.lineTo(-18, 7);
    ctx.moveTo(16, 0);
    ctx.lineTo(16, 7);
    ctx.stroke();
  }

  drawDeer(ctx, x, y, phase, speed, ink, edge, r) {
    const swing = Math.sin(phase) * 0.7 * Math.max(0.25, speed);
    const legs = [
      [x - 10, swing], [x - 6, -swing * 0.8], [x + 8, -swing], [x + 12, swing * 0.8],
    ];
    const headUp = r * 0.15;
    const shape = new Path2D();
    shape.ellipse(x, y + 20, 15, 7.5, -0.05, 0, Math.PI * 2);
    shape.moveTo(x + 9, y + 23);
    shape.lineTo(x + 15, y + 36 + headUp * 10);
    shape.lineTo(x + 22, y + 39 + headUp * 10);
    shape.quadraticCurveTo(x + 28, y + 38 + headUp * 10, x + 27, y + 35 + headUp * 10);
    shape.lineTo(x + 19, y + 31 + headUp * 10);
    shape.lineTo(x + 14, y + 19);
    shape.closePath();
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
    ctx.strokeStyle = edge;
    ctx.lineWidth = 3.5;
    ctx.stroke(shape);
    ctx.lineWidth = 5.5;
    ctx.stroke(legPath);
    ctx.lineWidth = 4.5;
    ctx.stroke(antlers);
    ctx.fillStyle = ink;
    ctx.fill(shape);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.6;
    ctx.stroke(legPath);
    ctx.lineWidth = 1.8;
    ctx.stroke(antlers);
    ctx.fillStyle = edge;
    ctx.beginPath();
    ctx.arc(x + 21, y + 36 + headUp * 10, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Two tiny paper tags on strings: who is on the reins, who is on the brake. */
  drawCrewTags(ctx, s, local) {
    const [sx, sy] = this.toScreen(s.x, s.y);
    const k = clamp(this.sc, 0.75, 1.1);
    const b = local.b ?? s.b;
    const r = local.r ?? s.r;
    const tags = [
      { name: this.crew.reins, off: 4, up: 76, dx: 10, on: Math.abs(r) > 0.3, seat: "reins" },
      { name: this.crew.brake ?? "Autopilot", off: -36, up: 22, dx: -40, on: b > 0.2, seat: "brake" },
    ];
    // partner presence: the brake tag says so, out loud, while the brake is on
    ctx.font = `700 ${Math.round(11 * k)}px ${BODY}`;
    ctx.textBaseline = "middle";
    for (const tg of tags) {
      if (!tg.name) continue;
      const short = tg.name.length > 11 ? `${tg.name.slice(0, 10)}.` : tg.name;
      const label = tg.seat === "brake" && tg.on && this.crew.me !== "brake" ? `${short} braking` : short;
      const ax = sx + tg.off * s.d * this.sc;
      const ay = sy - (tg.seat === "brake" ? 30 : 46) * this.sc;
      const tx = sx + (tg.off + tg.dx) * s.d * this.sc;
      const ty = sy - tg.up * this.sc;
      const w = ctx.measureText(label).width + 12 * k;
      const hgt = 17 * k;
      this.keepClear(tx - w / 2 - 4, ty - hgt / 2 - 4, tx + w / 2 + 4, ty + hgt / 2 + 6);
      ctx.strokeStyle = "rgba(244,246,250,0.6)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(tx, ty + hgt / 2);
      ctx.stroke();
      if (tg.on && tg.seat === "brake") {
        const g = ctx.createRadialGradient(tx, ty, 2, tx, ty, w * 0.8);
        g.addColorStop(0, "rgba(255,190,90,0.55)");
        g.addColorStop(1, "rgba(255,190,90,0)");
        ctx.fillStyle = g;
        ctx.fillRect(tx - w, ty - w, w * 2, w * 2);
      }
      ctx.fillStyle = C.shadow;
      ctx.fillRect(tx - w / 2 + 1.5, ty - hgt / 2 + 2.5, w, hgt);
      ctx.fillStyle = tg.on ? C.window : tg.name === "Autopilot" ? "#B9C0D3" : "#EFE6D4";
      ctx.fillRect(tx - w / 2, ty - hgt / 2, w, hgt);
      ctx.fillStyle = C.near;
      ctx.textAlign = "center";
      ctx.fillText(label, tx, ty + 0.5);
      ctx.textAlign = "start";
    }
    ctx.textBaseline = "alphabetic";
  }

  /** The landing-speed dial near the sleigh while approaching a roof. Same instrument as the brake deck. */
  drawDial(ctx, s, target) {
    if (target == null) return;
    const h = this.world.houses[target];
    const p = h.patch;
    const ahead = ((p.x0 + p.x1) / 2 - s.x) * s.d;
    if (ahead > 750 || ahead < -220 || s.y - p.y > 420) return;
    const fade = clamp((750 - ahead) / 150, 0, 1);
    const g = landingGauge(s.vx, s.vy);
    const k = clamp(this.sc, 0.85, 1.15);
    const R = 42 * k;
    let [x, y] = this.toScreen(s.x - s.d * 100, s.y + 100);
    x = clamp(x, R + 8, this.W - R - 8);
    y = clamp(y, R + 8, this.H - R);
    drawSpeedDial(ctx, x, y, { R, u: g.u, zone: g.zone, grain: this.grain, alpha: fade });
    this.keepClear(x - R - 6, y - R - 6, x + R + 6, y + R * 0.9);
  }

  drawHint(ctx, s, t) {
    const [sx, sy] = this.toScreen(s.x + s.d * 40, s.y - 22);
    const text = this.hint;
    ctx.font = `700 13px ${BODY}`;
    const w = ctx.measureText(text).width + 18;
    const x = clamp(sx - w / 2, 8, this.W - w - 8);
    const y = Math.max(8, sy) + (this.reduced ? 0 : Math.sin(t * 2) * 2);
    ctx.save();
    ctx.translate(x + w / 2, y + 12);
    ctx.rotate(-0.025);
    ctx.fillStyle = C.shadow;
    ctx.fillRect(-w / 2 + 2, -12 + 3, w, 24);
    ctx.fillStyle = "#EFE6D4";
    ctx.fillRect(-w / 2, -12, w, 24);
    ctx.fillStyle = C.near;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 0, 1);
    ctx.restore();
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
    this.hintAt = { text, x: x + w / 2, y: y + 12, w };
  }

  /** The hint note lets go of the sleigh and falls away once you've used the keys. */
  drawFalling(ctx, now) {
    const f = this.falling;
    const age = (now - f.t0) / 1000;
    if (age > 0.8) { this.falling = null; return; }
    const drop = this.reduced ? 0 : 260 * age * age + 30 * age;
    ctx.save();
    ctx.globalAlpha = clamp(1 - age / 0.8, 0, 1);
    ctx.translate(f.x + (this.reduced ? 0 : age * 24), f.y + drop);
    ctx.rotate(this.reduced ? -0.025 : -0.025 + age * 1.3);
    ctx.font = `700 13px ${BODY}`;
    ctx.fillStyle = C.shadow;
    ctx.fillRect(-f.w / 2 + 2, -12 + 3, f.w, 24);
    ctx.fillStyle = "#EFE6D4";
    ctx.fillRect(-f.w / 2, -12, f.w, 24);
    ctx.fillStyle = C.near;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(f.text, 0, 1);
    ctx.restore();
  }

  /** Rubber stamps on paper slips by the roof: FIRM +200, CHIMNEY +150. */
  drawStamps(ctx, now) {
    if (!this.stamps.length) return;
    const INK = { feather: "#1F5E4F", firm: "#2C3F66", thud: "#B3122E", chimney: "#B3122E" };
    const keep = [];
    const k = clamp(this.sc, 0.8, 1.1);
    for (const st of this.stamps) {
      const age = (now - st.t) / 1000;
      if (age > 2.8) continue;
      keep.push(st);
      if (age < 0) continue;
      const [x, y] = this.toScreen(st.x, st.y);
      const slam = this.reduced || age > 0.16 ? 1 : 1.9 - 0.9 * (age / 0.16);
      ctx.save();
      ctx.globalAlpha = age > 2.3 ? clamp((2.8 - age) / 0.5, 0, 1) : clamp(age / 0.06, 0, 1);
      ctx.translate(x, y);
      ctx.rotate(st.rot);
      ctx.scale(slam * k, slam * k);
      ctx.font = `800 17px ${DISPLAY}`;
      const w = ctx.measureText(st.text).width + 22;
      const h = 30;
      const half = ((w + 12) / 2) * k;
      this.keepClear(x - half, y - 24 * k, x + half, y + 24 * k);
      // the slip it lands on
      ctx.fillStyle = C.shadow;
      ctx.fillRect(-w / 2 - 4 + 2, -h / 2 - 4 + 3, w + 8, h + 8);
      ctx.fillStyle = "#F3EBDB";
      ctx.fillRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8);
      ctx.fillStyle = this.grain;
      ctx.fillRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8);
      // the stamp itself: a double inked frame
      const ink = INK[st.tone] ?? INK.firm;
      ctx.strokeStyle = ink;
      ctx.fillStyle = ink;
      ctx.globalAlpha *= 0.92;
      ctx.lineWidth = 2.4;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.lineWidth = 1;
      ctx.strokeRect(-w / 2 + 3.5, -h / 2 + 3.5, w - 7, h - 7);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(st.text, 0, 1);
      ctx.restore();
    }
    this.stamps = keep;
  }

  /** Text sits here (title, pitch, clock): keep stars and snow off it. */
  setAvoid(rects) {
    this.avoid = rects;
  }
  covered(x, y) {
    for (const r of this.avoid) if (x > r.l && x < r.r && y > r.t && y < r.b) return true;
    for (const r of this.clear) if (x > r.l && x < r.r && y > r.t && y < r.b) return true;
    return false;
  }
  keepClear(l, t, r, b) {
    this.clear.push({ l, t, r, b });
  }

  drawWords(ctx, now) {
    const keep = [];
    for (const w of this.words) {
      const age = (now - w.t) / 1000;
      if (age > 1.6) continue;
      keep.push(w);
      const [sx, sy] = this.toScreen(w.x, w.y);
      const a = age < 0.12 ? age / 0.12 : age > 1.2 ? (1.6 - age) / 0.4 : 1;
      const rise = this.reduced ? 0 : age * 22;
      const k = clamp(this.sc, 0.75, 1.15);
      const size = Math.round((w.kind === "big" ? 30 : w.kind === "thud" ? 36 : w.kind === "pts" ? 24 : 18) * k);
      const pop = this.reduced || age > 0.2 ? 1 : 0.6 + 0.4 * easeOutBack(age / 0.2);
      ctx.save();
      ctx.translate(sx, sy - rise);
      ctx.scale(pop, pop);
      if (w.kind === "thud") ctx.rotate(Math.sin(age * 30) * 0.06 * (1 - age));
      else ctx.rotate(-0.03);
      ctx.font = `800 ${size}px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.fillStyle = C.shadow;
      ctx.fillText(w.text, 2, 4);
      // an ink edge so the words still read when they drift over the moon
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(3, size * 0.16);
      ctx.strokeStyle = "#1C2A47";
      ctx.strokeText(w.text, 0, 0);
      ctx.fillStyle = w.kind === "pts" ? C.window : w.kind === "thud" ? "#FFB3A6" : C.snow;
      ctx.fillText(w.text, 0, 0);
      ctx.restore();
    }
    this.words = keep;
  }

  drawPointer(ctx, snap, i, t) {
    if (i == null) return;
    const h = this.world.houses[i];
    const cx = (h.patch.x0 + h.patch.x1) / 2;
    const [sx] = this.toScreen(cx, 0);
    if (sx > 0 && sx < this.W) return;
    const right = sx >= this.W;
    const y = this.H * (this.W < 760 ? 0.56 : 0.52);
    const label = `${h.name.split(" ").slice(0, 2).join(" ")}`;
    ctx.font = `700 14px ${BODY}`;
    const w = ctx.measureText(label).width + 44;
    const nudge = this.reduced ? 0 : Math.sin(t * 4) * 3;
    const x = right ? this.W - 10 - w + nudge : 10 - nudge;
    // a kraft arrow tag pointing off-screen
    const tag = new Path2D();
    if (right) {
      tag.moveTo(x, y);
      tag.lineTo(x + w - 16, y + 1);
      tag.lineTo(x + w, y + 17);
      tag.lineTo(x + w - 16, y + 34);
      tag.lineTo(x + 1, y + 33);
    } else {
      tag.moveTo(x + w, y + 1);
      tag.lineTo(x + 16, y);
      tag.lineTo(x, y + 17);
      tag.lineTo(x + 16, y + 34);
      tag.lineTo(x + w - 1, y + 33);
    }
    tag.closePath();
    ctx.fillStyle = C.shadow;
    ctx.save();
    ctx.translate(2, 3);
    ctx.fill(tag);
    ctx.restore();
    ctx.fillStyle = C.window;
    ctx.fill(tag);
    ctx.fillStyle = C.near;
    ctx.fillText(label, right ? x + 12 : x + 30, y + 22);
    this.keepClear(x - 6, y - 6, x + w + 6, y + 40);
  }

  drawConfetti(ctx, dt) {
    if (!this.confetti.length) return;
    const keep = [];
    for (const c of this.confetti) {
      c.age += dt;
      if (c.age > c.life || c.y > this.H + 20) continue;
      keep.push(c);
      c.vy += 260 * dt;
      c.vx *= 1 - dt * 1.8;
      c.vy *= 1 - dt * 1.2;
      c.x += (c.vx + Math.sin(c.age * 5 + c.ph) * 30) * dt;
      c.y += Math.min(c.vy, 140) * dt;
      c.rot += c.vr * dt;
      const flip = Math.cos(c.age * 7 + c.ph);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.scale(1, flip);
      ctx.globalAlpha = clamp((c.life - c.age) / 0.6, 0, 1);
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }
    this.confetti = keep;
  }

  drawSnow(dt, depth, camDX) {
    const ctx = this.ctx;
    const { W, H } = this;
    const shift = (camDX * this.sc * (depth ? 1.2 : 0.4)) / W;
    ctx.fillStyle = depth ? "rgba(244,246,250,0.92)" : "rgba(244,246,250,0.55)";
    for (const f of this.flakes) {
      if (f.depth !== depth) continue;
      f.y += (f.v * dt) / H;
      f.s += dt;
      f.x -= shift;
      f.x += (Math.sin(f.s) * 6 * dt) / W;
      f.rot += dt * 0.6;
      if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
      if (f.x < -0.02) f.x += 1.04;
      if (f.x > 1.02) f.x -= 1.04;
      if (this.covered(f.x * W, f.y * H)) continue;
      if (depth) {
        // near flakes are little cut-paper stars
        ctx.save();
        ctx.translate(f.x * W, f.y * H);
        ctx.rotate(f.rot);
        ctx.scale(f.r, f.r);
        ctx.fill(this.flake);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(f.x * W, f.y * H, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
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
