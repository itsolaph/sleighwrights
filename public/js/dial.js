// The landing-speed dial: one instrument, drawn the same way next to the
// sleigh and above the brake lever. Brass bezel, paper face, three zones named
// after the landing grades so the dial and the score speak the same words.

// Mirrors LAND in netlify/server/sim.ts (touchFor): what makes a touchdown
// Feather, Firm or Thud.
export const LAND = { softVy: 90, softVx: 100, featherVy: 38, featherVx: 60 };

export const ZONES = [
  { key: "feather", word: "Feather", from: 0, to: 0.3, ink: "#1F5E4F", fill: "#7DBE9E" },
  { key: "firm", word: "Firm", from: 0.3, to: 0.62, ink: "#6B4710", fill: "#E8B34A" },
  { key: "thud", word: "Thud", from: 0.62, to: 1, ink: "#9E0B23", fill: "#D8432F" },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Where the needle sits (0..1) and which grade a touchdown would get right now. */
export function landingGauge(vx, vy) {
  const ax = Math.abs(vx);
  const ay = Math.max(0, -vy); // only coming down counts
  const fv = Math.max(ax / LAND.featherVx, ay / LAND.featherVy);
  const sv = Math.max(ax / LAND.softVx, ay / LAND.softVy);
  if (fv < 1) return { u: 0.3 * fv, zone: "feather" };
  if (sv < 1) {
    const s0 = Math.min(LAND.featherVx / LAND.softVx, LAND.featherVy / LAND.softVy);
    return { u: 0.3 + 0.32 * clamp((sv - s0) / (1 - s0), 0, 1), zone: "firm" };
  }
  return { u: 0.62 + 0.38 * clamp(sv - 1, 0, 1), zone: "thud" };
}

const DISPLAY = "'Bricolage Grotesque', 'Atkinson Hyperlegible', sans-serif";

/**
 * Draw the dial with its hub at (x, y); the face is the half circle above.
 * opts: { R, u, zone ("feather" | "firm" | "thud" | null), labels (print zone
 * names on the face), word (the readout under the hub, defaults to the zone),
 * grain (a CanvasPattern), alpha }
 */
export function drawSpeedDial(ctx, x, y, opts) {
  const { R, u = 0, zone = null, labels = false, grain = null, alpha = 1 } = opts;
  const ang = (v) => Math.PI + clamp(v, 0, 1) * Math.PI;
  const word = opts.word ?? (zone ? ZONES.find((z) => z.key === zone).word : "");
  ctx.save();
  ctx.globalAlpha = alpha;
  const half = (r) => {
    ctx.beginPath();
    ctx.arc(x, y, r, Math.PI, 0);
    ctx.lineTo(x + r, y + r * 0.16);
    ctx.lineTo(x - r, y + r * 0.16);
    ctx.closePath();
  };
  // hard paper shadow
  ctx.save();
  ctx.translate(R * 0.05 + 1, R * 0.08 + 1.5);
  ctx.fillStyle = "rgba(6,12,28,0.5)";
  half(R);
  ctx.fill();
  ctx.restore();
  // brass bezel
  const brass = ctx.createLinearGradient(x, y - R, x, y + R * 0.2);
  brass.addColorStop(0, "#F3D27A");
  brass.addColorStop(0.55, "#C9962E");
  brass.addColorStop(1, "#8E6216");
  ctx.fillStyle = brass;
  half(R);
  ctx.fill();
  // paper face
  const face = R * 0.88;
  ctx.fillStyle = "#F3EBDB";
  half(face);
  ctx.fill();
  if (grain) {
    ctx.fillStyle = grain;
    half(face);
    ctx.fill();
  }
  // the three zones, a band printed round the face
  const band = Math.max(4, R * 0.2);
  const rb = face - band / 2 - R * 0.05;
  for (const z of ZONES) {
    const live = zone === z.key;
    ctx.globalAlpha = alpha * (zone == null ? 0.7 : live ? 1 : 0.38);
    ctx.strokeStyle = z.fill;
    ctx.lineWidth = band;
    ctx.beginPath();
    ctx.arc(x, y, rb, ang(z.from) + 0.012, ang(z.to) - 0.012);
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
  // tick marks between zones
  ctx.strokeStyle = "#2B2B33";
  ctx.lineWidth = Math.max(1, R * 0.025);
  for (const v of [0.3, 0.62]) {
    const a = ang(v);
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * (rb - band * 0.75), y + Math.sin(a) * (rb - band * 0.75));
    ctx.lineTo(x + Math.cos(a) * (rb + band * 0.6), y + Math.sin(a) * (rb + band * 0.6));
    ctx.stroke();
  }
  // zone names printed on the face (big dial only)
  if (labels) {
    const size = Math.round(R * 0.13);
    ctx.font = `800 ${size}px ${DISPLAY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const z of ZONES) {
      const live = zone === z.key;
      const a = ang((z.from + z.to) / 2);
      const r = rb - band * 0.5 - size * 0.95;
      ctx.save();
      ctx.translate(x + Math.cos(a) * r, y + Math.sin(a) * r);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = z.ink;
      ctx.globalAlpha = alpha * (zone == null || live ? 1 : 0.55);
      ctx.fillText(z.word.toUpperCase(), 0, 0);
      ctx.restore();
    }
    ctx.globalAlpha = alpha;
  }
  // needle: an inked pointer on a brass hub
  const a = ang(u);
  const len = face * 0.9;
  ctx.fillStyle = "#1C2A47";
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
  ctx.lineTo(x + Math.cos(a + Math.PI / 2) * R * 0.06, y + Math.sin(a + Math.PI / 2) * R * 0.06);
  ctx.lineTo(x - Math.cos(a) * R * 0.12, y - Math.sin(a) * R * 0.12);
  ctx.lineTo(x + Math.cos(a - Math.PI / 2) * R * 0.06, y + Math.sin(a - Math.PI / 2) * R * 0.06);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = brass;
  ctx.beginPath();
  ctx.arc(x, y, R * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#6B4710";
  ctx.lineWidth = Math.max(1, R * 0.02);
  ctx.stroke();
  // readout: the grade you'd get, on a paper slip under the hub
  if (word) {
    const z = ZONES.find((q) => q.key === zone);
    const size = Math.round(Math.max(11, R * (labels ? 0.2 : 0.34)));
    ctx.font = `800 ${size}px ${DISPLAY}`;
    const text = word.toUpperCase();
    const w = ctx.measureText(text).width + size * 0.9;
    const h = size * 1.3;
    const ty = y + R * 0.16 + h * 0.55;
    ctx.fillStyle = "rgba(6,12,28,0.5)";
    ctx.fillRect(x - w / 2 + 1.5, ty - h / 2 + 2.5, w, h);
    ctx.fillStyle = z ? z.fill : "#EFE6D4";
    ctx.fillRect(x - w / 2, ty - h / 2, w, h);
    ctx.fillStyle = z?.key === "thud" ? "#FFFFFF" : "#1C2A47";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, ty + size * 0.04);
  }
  ctx.restore();
}

/** Height the dial needs below its hub, for layout. */
export function dialFoot(R, labels) {
  const size = Math.max(11, R * (labels ? 0.2 : 0.34));
  return R * 0.16 + size * 1.3 + 4;
}
