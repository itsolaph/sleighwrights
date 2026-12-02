// Tiny QR code encoder (byte mode, EC level M, versions 1-10) for the browser. MIT licensed, part of Sleighwrights.

// EC level M block structure per version: [ecCodewordsPerBlock, [blockCount, dataCodewordsPerBlock], ...]
const EC_M = [
  null,
  [10, [1, 16]],
  [16, [1, 28]],
  [26, [1, 44]],
  [18, [2, 32]],
  [24, [2, 43]],
  [16, [4, 27]],
  [18, [4, 31]],
  [22, [2, 38], [2, 39]],
  [22, [3, 36], [2, 37]],
  [26, [4, 43], [1, 44]],
];

// Alignment pattern centre coordinates per version.
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

// GF(256) arithmetic with primitive polynomial 0x11d.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

// Generator polynomial (x - a^0)(x - a^1)...(x - a^(n-1)), highest-degree coefficient dropped.
function rsGenerator(n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= gfMul(g[j], EXP[i]);
    }
    g = next;
  }
  return g.slice(1);
}

function rsRemainder(data, n) {
  const gen = rsGenerator(n);
  const rem = new Array(n).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < n; i++) rem[i] ^= gfMul(gen[i], factor);
  }
  return rem;
}

const dataCapacity = (v) => EC_M[v].slice(1).reduce((s, [n, k]) => s + n * k, 0);

// Remainder of `value` (already shifted) divided by `poly` in GF(2), returns BCH-coded bits.
function bch(value, bits, poly, polyDeg) {
  let rem = value << polyDeg;
  for (let i = bits + polyDeg - 1; i >= polyDeg; i--) if ((rem >> i) & 1) rem ^= poly << (i - polyDeg);
  return (value << polyDeg) | rem;
}

function buildCodewords(bytes, version) {
  const capacity = dataCapacity(version);
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, compute EC, interleave.
  const [ecLen, ...groups] = EC_M[version];
  const blocks = [];
  let offset = 0;
  for (const [count, len] of groups) {
    for (let i = 0; i < count; i++, offset += len) {
      const d = data.slice(offset, offset + len);
      blocks.push({ d, ec: rsRemainder(d, ecLen) });
    }
  }
  const out = [];
  const maxLen = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

function penalty(m) {
  const n = m.length;
  let score = 0;
  const lineScore = (get) => {
    for (let a = 0; a < n; a++) {
      let run = 1;
      for (let b = 1; b <= n; b++) {
        if (b < n && get(a, b) === get(a, b - 1)) { run++; continue; }
        if (run >= 5) score += 3 + run - 5;
        run = 1;
      }
      // Finder-like 1:1:3:1:1 pattern with 4 light modules on either side.
      for (let b = 0; b + 11 <= n; b++) {
        const s = Array.from({ length: 11 }, (_, k) => (get(a, b + k) ? 1 : 0)).join('');
        if (s === '10111010000' || s === '00001011101') score += 40;
      }
    }
  };
  lineScore((r, c) => m[r][c]);
  lineScore((c, r) => m[r][c]);
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) dark++;
      if (r < n - 1 && c < n - 1) {
        const v = m[r][c];
        if (m[r][c + 1] === v && m[r + 1][c] === v && m[r + 1][c + 1] === v) score += 3;
      }
    }
  }
  score += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  return score;
}

export function encodeQR(text, { mask: forcedMask } = {}) {
  const bytes = new TextEncoder().encode(String(text));
  let version = 1;
  while (version <= 10 && bytes.length + (version < 10 ? 2 : 3) > dataCapacity(version)) version++;
  if (version > 10) {
    throw new Error(`QR: text is too long (${bytes.length} bytes UTF-8, max ${dataCapacity(10) - 3} for version 10-M)`);
  }
  const size = version * 4 + 17;
  const base = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r, c, dark) => { base[r][c] = dark; fn[r][c] = true; };

  // Finder patterns plus separators.
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const ring = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        set(r, c, ring !== 2 && ring !== 4);
      }
    }
  }
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  // Alignment patterns (skip the three that would overlap finders).
  const pos = ALIGN[version];
  const last = pos.length - 1;
  for (const [i, r] of pos.entries()) {
    for (const [j, c] of pos.entries()) {
      if ((i === 0 && (j === 0 || j === last)) || (i === last && j === 0)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
        set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    }
  }
  // Reserve format areas (filled per mask), dark module, and version info.
  for (let i = 0; i < 9; i++) { fn[8][i] = fn[i][8] = true; }
  for (let i = 0; i < 8; i++) { fn[8][size - 1 - i] = fn[size - 1 - i][8] = true; }
  set(size - 8, 8, true);
  if (version >= 7) {
    const v = bch(version, 6, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const dark = ((v >> i) & 1) === 1, a = size - 11 + (i % 3), b = Math.floor(i / 3);
      set(b, a, dark);
      set(a, b, dark);
    }
  }

  // Place data bits in the zigzag order.
  const codewords = buildCodewords(bytes, version);
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let k = 0; k < size; k++) {
      const r = upward ? size - 1 - k : k;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (fn[r][c]) continue;
        const cw = codewords[bit >> 3];
        base[r][c] = cw !== undefined && ((cw >> (7 - (bit & 7))) & 1) === 1;
        bit++;
      }
    }
  }

  const render = (mask) => {
    const m = base.map((row, r) => row.map((v, c) => (fn[r][c] ? v : v !== MASKS[mask](r, c))));
    const f = bch((0b00 << 3) | mask, 5, 0x537, 10) ^ 0x5412; // EC level M = 00
    const fb = (i) => ((f >> i) & 1) === 1;
    for (let i = 0; i < 6; i++) m[i][8] = fb(i);
    m[7][8] = fb(6);
    m[8][8] = fb(7);
    m[8][7] = fb(8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = fb(i);
    for (let i = 0; i < 8; i++) m[8][size - 1 - i] = fb(i);
    for (let i = 8; i < 15; i++) m[size - 15 + i][8] = fb(i);
    return m;
  };

  if (forcedMask !== undefined) return { size, modules: render(forcedMask) };
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const m = render(mask);
    const p = penalty(m);
    if (!best || p < best.p) best = { p, m };
  }
  return { size, modules: best.m };
}

export function drawQR(canvas, text, { dark = '#1C2A47', light = '#F4F6FA', quiet = 4 } = {}) {
  const { size, modules } = encodeQR(text);
  const total = size + quiet * 2;
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const cssSize = canvas.clientWidth || 168;
  const scale = Math.max(1, Math.floor((cssSize * dpr) / total));
  const px = scale * total;
  canvas.width = canvas.height = px;
  canvas.style.width = canvas.style.height = `${px / dpr}px`;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = dark;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!modules[r][c]) continue;
      let end = c;
      while (end + 1 < size && modules[r][end + 1]) end++;
      ctx.fillRect((quiet + c) * scale, (quiet + r) * scale, (end - c + 1) * scale, scale);
      c = end;
    }
  }
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `QR code for ${text}`);
}
