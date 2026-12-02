// The landing receipt: one line model, printed line by line out of the
// little thermal printer, and drawn again onto a canvas for "Save picture".

const TOUCH = { feather: "Feather landing", firm: "Firm landing", thud: "Thud", missed: "Not delivered" };
const OUTCOME = { clean: "Clean landing", bumpy: "Bumpy landing", missed: "Not delivered" };

export function stampFor(r) {
  if (r.grade?.stamp) return r.grade;
  // receipts saved before scoring existed
  if (r.clean === r.deliveries.length) return { stamp: "SIGNED FOR", note: "Everything arrived in one piece." };
  if (r.clean === 0 && r.deliveries.every((d) => d.outcome === "missed")) return { stamp: "RETURN TO SENDER", note: "The gifts saw the town. The town did not see the gifts." };
  return { stamp: "HANDLE WITH CARE", note: "Mostly delivered." };
}

export function toneFor(stamp) {
  if (stamp === "FIRST CLASS" || stamp === "SIGNED FOR") return "good";
  if (stamp === "SECOND CLASS") return "mid";
  return "bad";
}

const fmt = (n) => n.toLocaleString("en-GB");

/** Everything the receipt says, in order. */
export function receiptLines(r) {
  const L = [];
  const when = new Date(r.ts);
  const date = when.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const time = when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const rule = { cls: "rule", text: "- ".repeat(40) };
  L.push({ cls: "head", text: "SLEIGHWRIGHTS" });
  L.push({ cls: "center small", text: "Rooftop deliveries by sleigh" });
  L.push({ cls: "center small", text: `Flight ${r.flight}, ${date}, ${time}` });
  L.push(rule);
  for (const d of r.deliveries) {
    L.push({ cls: "house", text: d.house });
    const label = d.touch ? TOUCH[d.touch] ?? d.touch : OUTCOME[d.outcome] ?? d.outcome;
    L.push({ cls: "row indent", left: label, right: d.pts != null ? `+${fmt(d.pts)}` : "" });
    if (d.chimney) L.push({ cls: "row indent small", left: "Dropped down the chimney", right: "" });
    L.push({ cls: "indent small", text: d.line });
  }
  L.push(rule);
  L.push({ cls: "row", left: "Flight time", right: `${r.time.toFixed(1)} s` });
  L.push({ cls: "row", left: "Bumps", right: String(r.bounces) });
  if (r.bestStreak > 1) L.push({ cls: "row", left: "Perfect drops in a row", right: String(r.bestStreak) });
  if (r.score != null) L.push({ cls: "row total", left: "TOTAL", right: fmt(r.score) });
  else L.push({ cls: "row total", left: "Clean landings", right: `${r.clean} of ${r.deliveries.length}` });
  L.push(rule);
  const crewLines = r.crewLines?.length ? r.crewLines : [`Crew: ${r.crew.map((c) => `${c.name} on the ${c.seat}`).join(", ")}.`, r.teamwork?.line].filter(Boolean);
  for (const c of crewLines) L.push({ cls: "crewline", text: c });
  L.push(rule);
  const headline = r.headline ?? r.deliveries.find((d) => d.outcome !== "clean")?.line ?? r.deliveries[0]?.line ?? "";
  if (headline) L.push({ cls: "big", text: headline, pause: 420 });
  L.push(rule);
  L.push({ cls: "center small", text: "Thank you for flying. Mind the chimneys." });
  L.push({ cls: "center small", text: `Receipt ${r.id}` });
  // room for the rubber stamp
  for (let i = 0; i < 10; i++) L.push({ cls: "gap" });
  return L;
}

function lineEl(l) {
  const div = document.createElement("div");
  div.className = `tl ${l.cls}`;
  if (l.left != null) {
    const a = document.createElement("span");
    a.textContent = l.left;
    const b = document.createElement("span");
    b.textContent = l.right ?? "";
    div.append(a, b);
  } else if (l.text != null) div.textContent = l.text;
  return div;
}

/**
 * Print a receipt into `body`, a line at a time. Resolves when the stamp is down.
 * opts: { stampEl, wordEl, noteEl, paper, scroller, speed (ms per line), onLine(), onStamp() }
 */
export function printReceipt(r, body, opts) {
  let cancelled = false;
  const lines = receiptLines(r);
  const grade = stampFor(r);
  body.replaceChildren();
  opts.stampEl.hidden = true;
  opts.stampEl.classList.remove("slam");
  opts.wordEl.textContent = grade.stamp;
  opts.noteEl.textContent = grade.note;
  opts.stampEl.dataset.tone = toneFor(grade.stamp);
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const run = (async () => {
    for (const l of lines) {
      if (cancelled) return;
      const el = lineEl(l);
      if (opts.speed > 0) el.classList.add("feed");
      body.append(el);
      if (opts.speed > 0 && l.cls !== "gap") opts.onLine?.();
      if (opts.scroller) opts.scroller.scrollTop = opts.scroller.scrollHeight;
      if (opts.speed > 0) await wait((l.pause ?? 0) + (l.cls === "rule" || l.cls === "gap" ? opts.speed * 0.5 : opts.speed));
    }
    if (cancelled) return;
    if (opts.speed > 0) await wait(380);
    opts.stampEl.hidden = false;
    if (opts.speed > 0) {
      opts.stampEl.classList.add("slam");
      opts.paper.classList.remove("thunk");
      void opts.paper.offsetWidth;
      opts.paper.classList.add("thunk");
    }
    opts.onStamp?.(grade);
  })();
  return { done: run, cancel: () => { cancelled = true; } };
}

// ---------- the same receipt as a picture ----------

export async function receiptPicture(r) {
  await Promise.all([
    document.fonts.load("400 16px 'Courier Prime'"),
    document.fonts.load("700 16px 'Courier Prime'"),
    document.fonts.load("800 16px 'Bricolage Grotesque'"),
  ]).catch(() => {});
  const S = 2;
  const W = 380;
  const pad = 22;
  const mono = (w, px) => `${w} ${px}px 'Courier Prime', 'Courier New', monospace`;
  const measure = document.createElement("canvas").getContext("2d");
  const wrap = (text, font, width) => {
    measure.font = font;
    const words = String(text).split(" ");
    const out = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (measure.measureText(next).width > width && cur) {
        out.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  // lay out first, to know the height
  const ops = [];
  let y = 34;
  const inner = W - pad * 2;
  for (const l of receiptLines(r)) {
    const cls = l.cls.split(" ");
    const has = (c) => cls.includes(c);
    const size = has("head") ? 19 : has("big") ? 21 : has("small") ? 12.5 : has("total") ? 18 : 14.5;
    const lh = Math.round(size * 1.38);
    const bold = has("head") || has("house") || has("total");
    const indent = has("indent") ? 14 : 0;
    if (has("gap")) { y += 10; continue; }
    if (has("rule")) {
      ops.push({ kind: "rule", y: y + 6 });
      y += 14;
      continue;
    }
    if (l.left != null) {
      const font = mono(bold ? 700 : 400, size);
      ops.push({ kind: "row", y, font, left: l.left, right: l.right, x: pad + indent, rfont: mono(700, size) });
      y += lh;
      continue;
    }
    const font = has("big") ? `800 ${size}px 'Bricolage Grotesque', sans-serif` : mono(bold ? 700 : 400, size);
    const center = has("center") || has("head") || has("big");
    for (const t of wrap(l.text, font, inner - indent)) {
      ops.push({ kind: "text", y, font, text: t, x: center ? W / 2 : pad + indent, center });
      y += has("big") ? Math.round(size * 1.15) : lh;
    }
    if (has("house")) y += 0;
  }
  const H = y + 30;
  const c = document.createElement("canvas");
  c.width = W * S;
  c.height = H * S;
  const g = c.getContext("2d");
  g.scale(S, S);
  g.fillStyle = "#1C2A47";
  g.fillRect(0, 0, W, H);
  // paper with a torn top edge
  g.fillStyle = "#F8F7F1";
  g.beginPath();
  g.moveTo(8, 12);
  for (let x = 8; x <= W - 8; x += 9) g.lineTo(x + 4.5, (x / 9) % 2 ? 6 : 14);
  g.lineTo(W - 8, H - 8);
  g.lineTo(8, H - 8);
  g.closePath();
  g.fill();
  g.textBaseline = "top";
  for (const o of ops) {
    g.fillStyle = "#2B2B33";
    if (o.kind === "rule") {
      g.strokeStyle = "rgba(43,43,51,0.5)";
      g.setLineDash([4, 5]);
      g.beginPath();
      g.moveTo(pad, o.y);
      g.lineTo(W - pad, o.y);
      g.stroke();
      g.setLineDash([]);
    } else if (o.kind === "row") {
      g.font = o.font;
      g.textAlign = "left";
      g.fillText(o.left, o.x, o.y);
      g.font = o.rfont;
      g.textAlign = "right";
      g.fillText(o.right ?? "", W - pad, o.y);
    } else {
      g.font = o.font;
      g.textAlign = o.center ? "center" : "left";
      g.fillText(o.text, o.x, o.y);
    }
  }
  // the stamp
  const grade = stampFor(r);
  const tone = toneFor(grade.stamp);
  const ink = tone === "good" ? "#1F5E4F" : tone === "mid" ? "#2C3F66" : "#B3122E";
  g.save();
  g.translate(W - 120, H - 92);
  g.rotate(-0.19);
  g.globalAlpha = 0.88;
  g.strokeStyle = ink;
  g.fillStyle = ink;
  g.font = "800 24px 'Bricolage Grotesque', sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  const sw = Math.max(150, g.measureText(grade.stamp).width + 24);
  g.lineWidth = 3;
  g.strokeRect(-sw / 2, -24, sw, 48);
  g.lineWidth = 1.2;
  g.strokeRect(-sw / 2 + 5, -19, sw - 10, 38);
  g.fillText(grade.stamp, 0, 1);
  g.restore();
  return new Promise((res) => c.toBlob(res, "image/png"));
}
