// Hand-cut paper edges. Every paper object gets its own seeded clip-path
// (a few pixels of wobble inset along each edge) and a small tilt, so no two
// pieces of paper on screen are the same rectangle.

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

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A polygon() with jittered points along all four edges, inset by up to `amp` px. */
export function cutPolygon(seed, { amp = 2.2, steps = 7 } = {}) {
  const r = rng(seed);
  const j = () => (r() * amp).toFixed(2);
  const pts = [];
  for (let i = 0; i < steps; i++) pts.push(`${((i / steps) * 100).toFixed(1)}% ${j()}px`);
  for (let i = 0; i < steps; i++) pts.push(`calc(100% - ${j()}px) ${((i / steps) * 100).toFixed(1)}%`);
  for (let i = 0; i < steps; i++) pts.push(`${(100 - (i / steps) * 100).toFixed(1)}% calc(100% - ${j()}px)`);
  for (let i = 0; i < steps; i++) pts.push(`${j()}px ${(100 - (i / steps) * 100).toFixed(1)}%`);
  return `polygon(${pts.join(", ")})`;
}

const SELECTOR = ".paper, .ticket, .stamp-btn, .crew-strip, .invite-body, .error-slip";

/** Give every paper object in `root` its own edge. Stable per element id/text. */
export function cutAll(root = document) {
  let n = 0;
  for (const el of root.querySelectorAll(SELECTOR)) {
    if (el.dataset.cut) continue;
    const seed = hash(el.id || el.className + (el.textContent || "").slice(0, 24) + n++);
    el.style.setProperty("--cut", cutPolygon(seed, { amp: el.matches(".ticket, .stamp-btn") ? 1.6 : 2.4 }));
    el.dataset.cut = "1";
  }
}
