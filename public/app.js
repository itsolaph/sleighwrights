import { Link, SnapBuffer } from "./js/net.js";
import { Scene, nextTarget } from "./js/scene.js";
import { Controls } from "./js/controls.js";
import { drawQR } from "./js/qr.js";
import { cutAll } from "./js/paper.js";
import { printDuration, printReceipt, receiptPicture } from "./js/receipt.js";
import * as audio from "./js/audio.js";
import { drawSpeedDial, landingGauge } from "./js/dial.js";

const $ = (id) => document.getElementById(id);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const coarse = matchMedia("(pointer: coarse)").matches;
const canVibrate = "vibrate" in navigator;
// vibration needs a tap first; a shared receipt link opened cold just stays quiet
const buzz = (p) => canVibrate && !reducedMotion && (navigator.userActivation?.hasBeenActive ?? true) && navigator.vibrate(p);

const ELF_NAMES = ["Pip", "Juniper", "Tinsel", "Bramble", "Clementine", "Fennel", "Holly", "Marzipan", "Nutmeg", "Quill", "Sprocket", "Thimble", "Wick", "Ember", "Pudding", "Clove"];
const FLIGHT_LIMIT = 75;

// ---------- identity ----------

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let cid = sessionStorage.getItem("sleighwrights:cid");
if (!cid) {
  cid = crypto.randomUUID();
  sessionStorage.setItem("sleighwrights:cid", cid);
}
const nameInput = $("name");
nameInput.value = store.get("sleighwrights:name", "") || ELF_NAMES[Math.floor(Math.random() * ELF_NAMES.length)];
const myName = () => nameInput.value.trim().slice(0, 16) || "Pip";
nameInput.addEventListener("change", () => {
  nameInput.value = myName();
  store.set("sleighwrights:name", myName());
});
nameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") nameInput.blur();
});
nameInput.addEventListener("focus", () => nameInput.select());

// ---------- title: cut-out letters ----------

{
  const word = document.querySelector(".title-word");
  const text = word.textContent;
  word.textContent = "";
  word.setAttribute("aria-label", text);
  [...text].forEach((ch, i) => {
    const s = document.createElement("span");
    s.className = "cut";
    s.setAttribute("aria-hidden", "true");
    s.textContent = ch;
    s.style.setProperty("--rot", `${(((i * 37) % 7) - 3) * 0.9}deg`);
    s.style.setProperty("--dy", `${(((i * 53) % 5) - 2) * 0.02}em`);
    word.append(s);
  });
}
cutAll();

// ---------- scene ----------

const stage = $("stage");
const scene = new Scene($("scene"), { reducedMotion });
const buf = new SnapBuffer(100);
const link = new Link();
let world = null;
let view = "start";
let seat = "spectator";
let code = null;
let flightNo = 0;
let lastReceipt = null;
const pending = [];
let lastSnap = null;
let landedThisFlight = 0;
let windOn = { gust: false, updraft: false };

fetch("/api/town").then((r) => r.json()).then(({ world: w }) => {
  if (view === "start") {
    scene.setWorld(w);
    scene.camX = 260;
    scene.replayIntro();
  }
}).catch(() => {});

function setView(v) {
  view = v;
  stage.dataset.view = v;
  $("hud").hidden = v !== "flight";
  scene.setView(v);
  queueAvoid();
}

// Text that sits straight on the sky: stars and snow keep off it.
const AVOID = {
  start: ".title, .pitch, .flying-as, .name-ink, .launch .note, .invited, .minor-links, .launch-invited .ink-link, .error-slip",
  flight: ".clock, .countdown-n, .spectate-control p",
};
// paper objects pinned over the sky: keep the whole piece clear, not just its words
const AVOID_BOX = { flight: ".tag, .crew-strip, .drawer:not([hidden]), .invite" };
let avoidQueued = false;
function queueAvoid() {
  if (avoidQueued) return;
  avoidQueued = true;
  requestAnimationFrame(() => {
    avoidQueued = false;
    const sel = AVOID[view] ?? "";
    const canvas = $("scene").getBoundingClientRect();
    const rects = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!el.getClientRects().length || el.closest("[hidden]")) continue;
      // each line of text, not the whole box, so the sky around short lines keeps its stars
      const range = document.createRange();
      range.selectNodeContents(el);
      const parts = [...range.getClientRects()].filter((r) => r.width > 2);
      for (const r of parts.length ? parts : [el.getBoundingClientRect()]) {
        rects.push({ l: r.left - canvas.left - 8, r: r.right - canvas.left + 8, t: r.top - canvas.top - 8, b: r.bottom - canvas.top + 8 });
      }
    }
    for (const el of document.querySelectorAll(AVOID_BOX[view] ?? ":not(*)")) {
      if (!el.getClientRects().length || el.closest("[hidden]")) continue;
      const r = el.getBoundingClientRect();
      rects.push({ l: r.left - canvas.left - 6, r: r.right - canvas.left + 6, t: r.top - canvas.top - 6, b: r.bottom - canvas.top + 6 });
    }
    scene.setAvoid(rects);
  });
}
// tags restyle and the invite folds as the flight goes on; re-measure now and then
setInterval(() => view === "flight" && queueAvoid(), 700);
addEventListener("resize", queueAvoid);
document.fonts?.ready.then(queueAvoid);
$("start").addEventListener("scroll", queueAvoid, { passive: true });

// ---------- controls ----------

const controls = new Controls({
  send: (m) => link.send(m),
  track: $("rein-track"),
  thumb: $("rein-thumb"),
  ropes: [$("rope-a"), $("rope-b")],
  pedal: $("pedal"),
});

// A laptop steers with the keys, so the rein panel stays off the town. Any
// touch or pen on the screen brings the on-screen controls back.
const control = $("control");
control.dataset.input = coarse ? "touch" : "keys";
addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "mouse" && control.dataset.input !== "touch") {
    control.dataset.input = "touch";
    controls.painted.r = NaN; // the track has a size now: redraw the ropes
  }
}, { capture: true });

// ---------- sound ----------

const soundBtn = $("btn-sound");
function paintSound() {
  const on = audio.isOn();
  soundBtn.textContent = on ? "Sound on" : "Sound off";
  soundBtn.setAttribute("aria-pressed", String(on));
}
soundBtn.addEventListener("click", () => {
  audio.setSound(!audio.isOn());
  paintSound();
});
// Sound is on unless you turned it off; it can only start after a first gesture.
if (audio.soundPreference()) {
  const unlock = () => { if (!audio.isOn()) { audio.setSound(true, false); paintSound(); } };
  addEventListener("pointerdown", unlock, { once: true, capture: true });
  addEventListener("keydown", unlock, { once: true, capture: true });
}
paintSound();

// ---------- start screen ----------

const params = new URLSearchParams(location.search);
const startError = $("start-error");
function showStartError(msg) {
  startError.textContent = msg;
  startError.hidden = !msg;
  queueAvoid();
}

$("btn-create").addEventListener("click", () => {
  store.set("sleighwrights:name", myName());
  showStartError("");
  link.close();
  link.connect({ create: "1", cid, name: myName() });
});

$("btn-join-open").addEventListener("click", (e) => {
  const form = $("join-form");
  form.hidden = !form.hidden;
  e.currentTarget.setAttribute("aria-expanded", String(!form.hidden));
  if (!form.hidden) {
    cutAll(form);
    $("code").focus();
  }
});

$("join-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = $("code").value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(c)) return showStartError("Flight codes are four letters, like KXPD.");
  joinRoom(c, "brake");
});

async function joinRoom(c, wantSeat) {
  store.set("sleighwrights:name", myName());
  showStartError("");
  try {
    const res = await fetch(`/api/room/${c}`);
    if (res.status === 429) return showStartError("That's a lot of codes in a row. Wait a minute, then try again.");
    if (!res.ok) return showStartError(`There's no flight called ${c} right now. Check the code on the other screen.`);
  } catch {
    return showStartError("Couldn't reach the server. Check your connection and try again.");
  }
  link.close();
  link.connect({ room: c, seat: wantSeat, cid, name: myName() });
}

if (params.get("room")) {
  const c = params.get("room").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  const asSeat = params.get("seat") === "spectator" ? "spectator" : "brake";
  $("actions-new").hidden = true;
  $("actions-invited").hidden = false;
  $("minor-links").hidden = true;
  $("invited-line").textContent = asSeat === "brake"
    ? "Someone's handed you the brake. Hold it to slow the sleigh down for a soft landing."
    : `You're invited to watch flight ${c}.`;
  $("invited-code").textContent = `Flight ${c}`;
  if (asSeat === "spectator") $("btn-take-brake").querySelector(".ticket-main").textContent = "Watch the flight";
  $("btn-take-brake").addEventListener("click", () => joinRoom(c, asSeat));
  $("btn-watch").addEventListener("click", () => joinRoom(c, "spectator"));
  if (asSeat === "spectator") $("btn-watch").hidden = true;
  queueAvoid();
}

// board: top five pairs, or solo flights
let boardData = { pairs: [], solo: [] };
let boardTab = "pairs";
async function loadBoard() {
  try {
    const data = await (await fetch("/api/board")).json();
    boardData = { pairs: data.pairs ?? [], solo: data.solo ?? [] };
  } catch { /* keep what we had */ }
  paintBoard();
}
function paintBoard() {
  const rows = boardData[boardTab] ?? [];
  $("board-title").textContent = boardTab === "pairs" ? "Tonight's best pairs" : "Tonight's solo flights";
  for (const b of document.querySelectorAll(".board-tab")) b.setAttribute("aria-pressed", String(b.dataset.board === boardTab));
  $("board-list").replaceChildren(...rows.slice(0, 5).map((b) => {
    const li = document.createElement("li");
    const names = document.createElement("span");
    names.className = "crew-names";
    names.textContent = joinNames(b.crew.filter((n) => n !== "Autopilot"));
    const score = document.createElement("span");
    score.className = "score";
    score.textContent = (b.score ?? b.clean * 200).toLocaleString("en-GB");
    li.append(names, score);
    li.title = `${b.clean} clean, ${b.time.toFixed(1)} s`;
    return li;
  }));
  const empty = $("board-empty");
  const [head, sub] = boardTab === "pairs"
    ? ["No pairs have landed tonight.", "Be the first crew on the board."]
    : ["No solo runs tonight.", "The autopilot is waiting for you."];
  const strong = document.createElement("strong");
  strong.textContent = head;
  const span = document.createElement("span");
  span.textContent = sub;
  empty.replaceChildren(strong, span);
  empty.hidden = rows.length > 0;
  $("board-list").hidden = rows.length === 0;
  queueAvoid();
}
for (const b of document.querySelectorAll(".board-tab")) {
  b.addEventListener("click", () => {
    boardTab = b.dataset.board;
    paintBoard();
  });
}
loadBoard();

function joinNames(names) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// ---------- link events ----------

link.addEventListener("welcome", ({ detail: m }) => {
  code = m.code;
  seat = m.seat;
  if (m.flight !== flightNo || !world) {
    flightNo = m.flight;
    world = m.world;
    scene.setWorld(world);
    scene.camX = 0;
    pending.length = 0;
    lastSnap = null;
    landedThisFlight = 0;
    endFlightUI();
    buildTags();
  }
  if (view !== "flight") {
    setView("flight");
    scene.replayIntro();
  }
  $("hud-code").textContent = code;
  $("invite-code").textContent = code;
  const invite = `${location.origin}/?room=${code}&seat=brake`;
  drawQR($("qr"), invite);
  $("invite").dataset.link = invite;
  controls.setSeat(seat);
  paintSeat();
  hideBanner();
  if (m.restored) moment("New server, same sleigh. Carry on.");
  if (!m.receipt && $("receipt").open) $("receipt").close();
  if (m.receipt) showReceipt(m.receipt, { readOnly: false, speed: 0, mode: "handed" });
});

link.addEventListener("seat", ({ detail: m }) => {
  seat = m.seat;
  controls.setSeat(seat);
  paintSeat();
});

link.addEventListener("s", ({ detail: s }) => {
  buf.push(s);
  for (const e of s.ev) pending.push({ k: s.k, e });
  paintHud(s);
  lastSnap = s;
});

let deck = null;
let deckUpAt = null;
link.addEventListener("deck", ({ detail: d }) => {
  deck = d;
  deckUpAt = { up: d.up, at: performance.now() };
  paintDeck();
});
setInterval(() => deckUpAt && paintDeck(), 1000);
function paintDeck() {
  if (!deck) return;
  const up = deckUpAt.up + Math.floor((performance.now() - deckUpAt.at) / 1000);
  $("deck-hz").textContent = `${deck.hz.toFixed(1)} Hz`;
  $("deck-inst").textContent = deck.inst ?? "-";
  $("deck-up").textContent = clockText(up);
  $("deck-flights").textContent = String(deck.flights);
  $("how-hz").textContent = `${deck.hz.toFixed(1)} Hz`;
  $("how-inst").textContent = `${deck.inst ?? "-"}, up ${clockText(up)}`;
  $("how-restored").textContent = String(deck.restored ?? 0);
}

link.addEventListener("ping", ({ detail: p }) => {
  $("deck-ping").textContent = `${Math.round(p)} ms`;
  $("how-ping").textContent = `${Math.round(p)} ms`;
});

let pendingReceipt = null;
link.addEventListener("receipt", ({ detail: m }) => {
  pendingReceipt = m.receipt;
  lastReceipt = m.receipt;
  // the end event normally plays first; if it doesn't, start the ending anyway
  setTimeout(() => { if (!ending && pendingReceipt) startEnding(m.receipt.reason); }, 1500);
  tryReceipt();
});

link.addEventListener("gone", () => {
  if (view === "flight") openDialog($("gone"));
  else showStartError("That flight has already ended, or the code is wrong.");
});

link.addEventListener("error", ({ detail: m }) => {
  if (view === "flight") showBanner(m.message);
  else showStartError(m.message);
});

link.addEventListener("status", ({ detail: st }) => {
  if (st.state === "open") {
    hideBanner();
  } else if (st.state === "reconnecting") {
    if (view === "flight") showBanner(st.code === 1012 ? "The server is swapping instances. Reconnecting to your sleigh." : "Lost the connection. Reconnecting to your sleigh.");
    else if (!code) showStartError("Couldn't reach the server. Trying again.");
  } else if (st.state === "lost") {
    if (view === "flight") showBanner("Can't reach the sleigh.", "Try again", () => link.retry());
    else showStartError("Couldn't reach the server. Check your connection and try again.");
  } else if (st.state === "closed" && st.code === 4000) {
    showBanner("This flight is now open in another tab.");
  }
});

// ---------- HUD ----------

const tagsEl = $("tags");
function buildTags() {
  tagsEl.replaceChildren(...world.deliveries.map((i, k) => {
    const li = document.createElement("li");
    li.className = "tag";
    li.style.setProperty("--tilt", `${(k - 1) * 1.4 + (k === 2 ? -0.4 : 0)}deg`);
    const [no, num, ...street] = world.houses[i].name.split(" ");
    const top = document.createElement("span");
    top.className = "tag-no";
    top.append(`${no} ${num}`);
    const st = document.createElement("span");
    st.className = "tag-street";
    st.textContent = ` ${street.join(" ")}`;
    top.append(st);
    const state = document.createElement("span");
    state.className = "tag-state";
    const stamp = document.createElement("span");
    stamp.className = "tag-stamp";
    li.append(top, state, stamp);
    return li;
  }));
}

const TOUCH_STAMP = { feather: "Feather", firm: "Firm", thud: "Thud", missed: "Missed" };
let hudKey = "";
function paintHud(s) {
  const target = nextTarget(world, s);
  const key = JSON.stringify([s.dl, s.tg, s.seats, s.hold, s.ap, seat, target, s.ph, Math.floor(s.t)]);
  if (key === hudKey) return;
  hudKey = key;
  [...tagsEl.children].forEach((li, k) => {
    const d = s.dl[k];
    const i = world.deliveries[k];
    const state = d ?? (i === target ? "next" : "waiting");
    const shop = scene.shopName(i) ?? "";
    li.dataset.state = state;
    li.querySelector(".tag-state").textContent = state === "next" ? `Next: ${shop}` : shop;
    const touch = s.tg?.[k] ?? (d === "missed" ? "missed" : d ? (d === "clean" ? "firm" : "thud") : null);
    const stampEl = li.querySelector(".tag-stamp");
    const text = touch ? TOUCH_STAMP[touch] ?? "" : "";
    if (stampEl.textContent !== text) {
      stampEl.textContent = text;
      li.classList.toggle("stamped", !!text);
    }
    if (touch) li.dataset.touch = touch;
    else delete li.dataset.touch;
  });
  const clock = $("clock");
  clock.replaceChildren(clockText(s.t), " ");
  const of = document.createElement("small");
  of.textContent = `of ${clockText(FLIGHT_LIMIT)}`;
  clock.append(of);
  paintCrew(s);
  paintInvite(s);
  // countdown
  const cd = $("countdown");
  if (s.ph === "countdown" && s.cd > 0) {
    cd.hidden = false;
    const n = String(Math.ceil(s.cd));
    if (cd.dataset.n !== n) {
      cd.dataset.n = n;
      const num = document.createElement("span");
      num.className = "countdown-n";
      num.textContent = n;
      const hint = document.createElement("span");
      hint.className = "countdown-hint";
      // with keys, the how-to is the paper note hanging by the sleigh; don't say it twice
      const keys = control.dataset.input === "keys";
      hint.textContent = seat === "reins"
        ? (keys ? "Get ready to steer" : "Drag the grip up to climb, down to dive")
        : seat === "brake" ? (keys ? "Get ready to brake" : "Hold the lever to slow down and drop") : "Here they go";
      cd.replaceChildren(num, hint);
      queueAvoid();
    }
  } else {
    cd.hidden = true;
    cd.dataset.n = "";
  }
  if (s.hold === "reins") {
    showBanner("The reins are free, so the sleigh is waiting in the air.", seat !== "reins" ? "Take the reins" : null, () => link.send({ type: "seat", seat: "reins" }));
    banner.dataset.kind = "hold";
  } else if (banner.dataset.kind === "hold") hideBanner();
  controls.setEnabled(s.ph === "flying" || s.ph === "unloading");
}

function paintCrew(s) {
  const strip = $("crew-text");
  const part = (name, mine, fallback, cls) => {
    const el = document.createElement(mine ? "b" : "span");
    el.textContent = name ?? fallback;
    if (!name && cls) el.className = cls;
    return el;
  };
  strip.replaceChildren(
    part(s.seats.reins, seat === "reins", "Nobody"), " on reins · ",
    part(s.seats.brake, seat === "brake", "Autopilot", "auto"), " on brake",
  );
  $("crew-strip").setAttribute("aria-label", `Crew: ${s.seats.reins ?? "nobody"} on the reins${seat === "reins" ? " (you)" : ""}, ${s.seats.brake ?? "autopilot"} on the brake${seat === "brake" ? " (you)" : ""}. Open for seats and settings.`);
  scene.setCrew({ reins: s.seats.reins, brake: s.seats.brake, me: seat });
  const w = s.seats.watching;
  $("crew-watching").hidden = !w;
  $("crew-watching").textContent = w === 1 ? "1 screen watching" : `${w} screens watching`;
  // seat actions live in the drawer, well away from the brake lever
  const btns = [];
  const spect = [];
  const add = (label, to, list = btns) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stamp-btn small";
    b.textContent = label;
    b.addEventListener("click", () => {
      link.send({ type: "seat", seat: to });
      setDrawer(false);
    });
    list.push(b);
  };
  if (seat === "reins" && s.seats.brake) add("Swap seats", "brake");
  if (seat === "brake") {
    add("Swap seats", "reins");
    add("Give the brake back", "spectator");
  }
  if (seat === "spectator") {
    if (!s.seats.brake) { add("Take the brake", "brake"); add("Take the brake", "brake", spect); }
    if (!s.seats.reins) { add("Take the reins", "reins"); add("Take the reins", "reins", spect); }
  }
  const sig = btns.map((b) => b.textContent).join("|") + "/" + spect.map((b) => b.textContent).join("|");
  if ($("crew-actions").dataset.sig !== sig) {
    $("crew-actions").dataset.sig = sig;
    $("crew-actions").replaceChildren(...btns);
    $("spectate-actions").replaceChildren(...spect);
    cutAll($("hud"));
  }
}

// the drawer behind the crew strip
const drawer = $("drawer");
function setDrawer(open) {
  drawer.hidden = !open;
  $("crew-strip").setAttribute("aria-expanded", String(open));
  if (open) cutAll(drawer);
}
$("crew-strip").addEventListener("click", () => setDrawer(drawer.hidden));
addEventListener("pointerdown", (e) => {
  if (!drawer.hidden && !e.target.closest("#crew")) setDrawer(false);
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !drawer.hidden) {
    setDrawer(false);
    $("crew-strip").focus();
  }
});

// invite: open while a seat is free, folds to a small tag once both are filled.
// On a phone it also folds once the sleigh is flying, so it never hides the roofs.
let inviteAuto = null;
let inviteUser = null;
const narrow = matchMedia("(max-width: 760px)");
function paintInvite(s) {
  const auto = !(s.seats.reins && s.seats.brake) && !(narrow.matches && s.ph === "flying");
  if (auto !== inviteAuto) {
    inviteAuto = auto;
    inviteUser = null;
  }
  setInvite(inviteUser ?? auto);
}
function setInvite(open) {
  const inv = $("invite");
  $("invite-toggle").setAttribute("aria-expanded", String(open));
  $("invite-body").hidden = !open;
  inv.toggleAttribute("data-collapsed", !open);
  $("invite-title").textContent = open ? "Hand someone the brake" : "Invite";
  if (open) cutAll(inv);
}
$("invite-toggle").addEventListener("click", () => {
  inviteUser = $("invite-body").hidden;
  setInvite(inviteUser);
});

function paintSeat() {
  $("reins-control").hidden = seat !== "reins";
  $("brake-control").hidden = seat !== "brake";
  $("spectate-control").hidden = seat !== "spectator";
  $("control").dataset.seat = seat;
  hudKey = "";
  $("crew-actions").dataset.sig = "";
  if (lastSnap) paintHud(lastSnap);
}

function clockText(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const banner = $("banner");
function showBanner(text, actionLabel, action) {
  banner.replaceChildren();
  banner.dataset.kind = "";
  const p = document.createElement("p");
  p.textContent = text;
  banner.append(p);
  if (actionLabel) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ticket small";
    const span = document.createElement("span");
    span.className = "ticket-main";
    span.textContent = actionLabel;
    b.append(span);
    b.addEventListener("click", action);
    banner.append(b);
  }
  banner.hidden = false;
  cutAll(banner);
}
function hideBanner() {
  banner.hidden = true;
  banner.dataset.kind = "";
}

const momentEl = $("moment");
function moment(text) {
  momentEl.textContent = text;
  momentEl.classList.remove("show");
  void momentEl.offsetWidth;
  momentEl.classList.add("show");
  announce(text);
}
function announce(text) {
  $("announce").textContent = text;
}

// telemetry: backtick shows the deck, ? opens How it works
addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === "Backquote") {
    $("deck").hidden = !$("deck").hidden;
    if (!$("deck").hidden) cutAll($("deck"));
  } else if (e.key === "?" && !document.querySelector("dialog[open]")) {
    openDialog($("how"));
  }
});

// ---------- copy buttons ----------

const timers = new WeakMap();
function tipFor(button, text) {
  const tip = button.nextElementSibling;
  clearTimeout(timers.get(button));
  tip.textContent = "";
  requestAnimationFrame(() => (tip.textContent = text));
  timers.set(button, setTimeout(() => (tip.textContent = ""), 2000));
}
async function copyText(button, text) {
  try {
    await navigator.clipboard.writeText(text);
    tipFor(button, "Copied");
  } catch {
    tipFor(button, "Copy failed");
  }
}
$("btn-copy-invite").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const url = $("invite").dataset.link;
  if (coarse && navigator.share) {
    try {
      await navigator.share({ title: "Take the brake", text: "Hold the brake on my sleigh.", url });
      return;
    } catch { /* fall through to copy */ }
  }
  copyText(btn, url);
});
$("btn-copy-receipt").addEventListener("click", (e) => lastReceipt && copyText(e.currentTarget, `${location.origin}/?receipt=${lastReceipt.id}`));
$("btn-save-receipt").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (!lastReceipt) return;
  const blob = await receiptPicture(lastReceipt);
  if (!blob) return tipFor(btn, "Couldn't draw it");
  const file = new File([blob], `sleighwrights-${lastReceipt.id}.png`, { type: "image/png" });
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Our landing receipt" });
      return;
    } catch { /* fall back to a download */ }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  tipFor(btn, "Saved");
});

// ---------- the ending and the receipt ----------

let ending = null;
let printing = null;
let handOver = null;
const printingNote = $("printing-note");
function startEnding(reason) {
  if (ending) return;
  ending = { reason, ready: performance.now() + (reason === "done" ? (reducedMotion ? 700 : 2500) : 1000) };
  stage.dataset.ending = "";
  scene.hint = null;
  scene.quiet = true;
  setDrawer(false);
  if (reason === "done") {
    scene.celebrate(() => audio.pop());
    buzz([20, 60, 20, 60, 20]);
  }
  setTimeout(tryReceipt, ending.ready - performance.now() + 10);
}

/** The brake player's phone is the receipt printer. With the autopilot on the brake, the reins screen prints. */
function printerFor(r) {
  const brake = r.crew?.find((c) => c.seat === "brake" && c.name !== "Autopilot");
  const reins = r.crew?.find((c) => c.seat === "reins");
  return brake ? { seat: "brake", name: brake.name, thing: "phone" } : { seat: "reins", name: reins?.name ?? "the reins", thing: "screen" };
}

function tryReceipt() {
  if (!pendingReceipt || !ending || performance.now() < ending.ready) return;
  const r = pendingReceipt;
  pendingReceipt = null;
  const speed = reducedMotion ? 0 : 85;
  const printer = printerFor(r);
  if (seat === printer.seat) {
    showReceipt(r, { readOnly: false, speed, mode: "print" });
    return;
  }
  // another device is printing it: keep the party going here, then it gets handed over
  printingNote.textContent = `${printer.name}'s ${printer.thing} is printing the receipt`;
  printingNote.hidden = false;
  announce(printingNote.textContent);
  clearTimeout(handOver);
  handOver = setTimeout(() => {
    printingNote.hidden = true;
    showReceipt(r, { readOnly: false, speed: 0, mode: "handed", slam: true });
  }, printDuration(r, speed));
}
function endFlightUI() {
  ending = null;
  pendingReceipt = null;
  clearTimeout(handOver);
  printingNote.hidden = true;
  delete stage.dataset.ending;
  scene.quiet = false;
  printing?.cancel();
  if ($("receipt").open) $("receipt").close();
}

function showReceipt(r, { readOnly, speed, mode = "print", slam = false }) {
  lastReceipt = r;
  const dlg = $("receipt");
  dlg.dataset.mode = mode;
  $("btn-again").hidden = readOnly;
  $("btn-own").hidden = !readOnly;
  const stub = $("stub");
  stub.toggleAttribute("data-busy", speed > 0);
  openDialog(dlg);
  cutAll(dlg);
  dlg.scrollTop = 0;
  printing?.cancel();
  const led = $("printer-led");
  led.toggleAttribute("data-on", speed > 0);
  printing = printReceipt(r, $("slip-body"), {
    stampEl: $("stamp"), wordEl: $("stamp-word"), noteEl: $("stamp-note"),
    paper: $("slip"), scroller: dlg, speed, slam,
    onLine: () => {
      // each line out of the printer: a click and a tick under your fingers
      audio.printerLine();
      buzz(7);
    },
    onStamp: (grade) => {
      if (speed > 0 || slam) {
        audio.stamp();
        buzz(40);
      }
      led.toggleAttribute("data-on", false);
      stub.toggleAttribute("data-busy", false);
      requestAnimationFrame(() => dlg.scrollTo({ top: dlg.scrollHeight, behavior: speed > 0 && !reducedMotion ? "smooth" : "instant" }));
      announce(`Receipt printed. ${grade.stamp}. ${grade.note}`);
      (readOnly ? $("btn-own") : $("btn-again")).focus({ preventScroll: true });
    },
  });
  if (!readOnly) loadBoard();
}

$("btn-again").addEventListener("click", () => {
  link.send({ type: "again" });
});
$("receipt").addEventListener("close", () => {
  if (view === "flight" && ending && !$("btn-again").hidden) {
    showBanner("That flight is over.", "Fly again", () => link.send({ type: "again" }));
  }
});

function openDialog(d) {
  if (!d.open) d.showModal();
  cutAll(d);
}

$("btn-new-flight").addEventListener("click", () => {
  $("gone").close();
  link.close();
  world = null;
  link.connect({ create: "1", cid, name: myName() });
});

if (params.get("receipt")) {
  const id = params.get("receipt").replace(/[^a-z0-9]/g, "");
  fetch(`/api/receipt/${id}`).then(async (res) => {
    if (!res.ok) throw new Error();
    const { receipt } = await res.json();
    showReceipt(receipt, { readOnly: true, speed: reducedMotion ? 0 : 40, mode: "print" });
  }).catch(() => showStartError("That receipt couldn't be found. It may be from a flight that was never saved."));
}

// ---------- invoker-commands fallback for "How it works" ----------

if (!("commandForElement" in HTMLButtonElement.prototype)) {
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[commandfor]");
    if (!b) return;
    const d = document.getElementById(b.getAttribute("commandfor"));
    if (d && b.getAttribute("command") === "show-modal") openDialog(d);
  });
} else {
  $("how").addEventListener("toggle", () => cutAll($("how")));
}
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const how = $("how");
  how.addEventListener("click", (e) => {
    const r = how.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) how.close();
  });
}

// ---------- frame loop ----------

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  controls.update(dt);
  let snap = null;
  if (view === "flight" && world) {
    snap = buf.sample(now);
    if (snap) {
      while (pending.length && pending[0].k <= snap.rt + 0.5) handleEvent(pending.shift().e, snap);
    }
  }
  const local = seat === "reins" ? { r: controls.r } : seat === "brake" ? { b: controls.b } : {};
  // a small paper note by the sleigh until this seat's key is first pressed; then it falls away
  const keysSeat = control.dataset.input === "keys" && (seat === "reins" || seat === "brake");
  scene.hint = keysSeat && snap && (snap.ph === "flying" || snap.ph === "countdown") && !controls.keyUsed[seat] && !ending
    ? seat === "reins" ? "W to climb, S to dive" : "Hold Space to brake"
    : null;
  scene.frame(now, snap, local);
  if (seat === "brake" && snap) paintGauge(snap);
  const flying = !!snap && snap.ph === "flying" && !ending;
  audio.setMotion(flying, snap ? Math.abs(snap.vx) / 175 : 0);
  audio.setScrape(flying ? (local.b ?? snap.b) : 0);
  audio.setWind(flying && (windOn.gust || windOn.updraft) ? 1 : 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// brake instruments: the approach ribbon, the landing dial, and what the reins are doing
const gauge = $("gauge");
const ribbon = gauge.querySelector(".ribbon");
const dialCanvas = $("dial");
const dialCtx = dialCanvas.getContext("2d");
const reinTell = $("rein-tell");
new ResizeObserver(() => {
  ribbon.style.setProperty("--track", `${Math.max(0, ribbon.clientWidth - 44 - 30 - 30)}px`);
}).observe(ribbon);
const dialSize = { w: 0, h: 0, dpr: 1 };
new ResizeObserver(() => {
  dialSize.dpr = Math.min(2, devicePixelRatio || 1);
  dialSize.w = dialCanvas.clientWidth;
  dialSize.h = dialCanvas.clientHeight;
  dialCanvas.width = Math.round(dialSize.w * dialSize.dpr);
  dialCanvas.height = Math.round(dialSize.h * dialSize.dpr);
  gaugeLast.dial = "";
}).observe(dialCanvas);
const gaugeLast = { pos: -1, dial: "", text: "", tell: "" };
function paintGauge(s) {
  const target = nextTarget(world, s);
  let pos = 1;
  let text = "All delivered";
  if (target != null) {
    const p = world.houses[target].patch;
    const dist = ((p.x0 + p.x1) / 2 - s.x) * s.d;
    pos = Math.min(1, Math.max(0, 1 - dist / 900));
    text = s.ph === "unloading" ? "Unloading the gift" : s.ph === "countdown" ? "Next roof coming up" : dist > 40 ? `Next roof in ${Math.round(dist / 10)} m` : "Over the roof now";
  }
  pos = Math.round(pos * 200) / 200;
  if (pos !== gaugeLast.pos) ribbon.style.setProperty("--pos", String((gaugeLast.pos = pos)));
  if (text !== gaugeLast.text) $("approach-text").textContent = gaugeLast.text = text;
  // the dial: same instrument as the one by the sleigh on the reins screen
  const g = s.ph === "flying" ? landingGauge(s.vx, s.vy) : { u: 0, zone: null };
  const key = `${Math.round(g.u * 300)}|${g.zone}`;
  if (key !== gaugeLast.dial && dialSize.w) {
    gaugeLast.dial = key;
    const { w, h, dpr } = dialSize;
    dialCtx.setTransform(1, 0, 0, 1, 0, 0);
    dialCtx.clearRect(0, 0, dialCanvas.width, dialCanvas.height);
    dialCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const R = Math.min(w / 2 - 6, (h - 6) / 1.48);
    drawSpeedDial(dialCtx, w / 2, R + 4, { R, u: g.u, zone: g.zone, labels: true, word: g.zone ? undefined : "Landing speed" });
    gauge.dataset.zone = g.zone ?? "idle";
  }
  // partner presence: is the other seat climbing or diving?
  const who = s.seats.reins;
  const r = s.r ?? 0;
  const dir = !who ? "none" : r > 0.25 ? "up" : r < -0.25 ? "down" : "level";
  const tell = `${who}|${dir}`;
  if (tell !== gaugeLast.tell) {
    gaugeLast.tell = tell;
    reinTell.dataset.r = dir;
    $("rein-tell-who").textContent = who ? `${who} on the reins` : "Reins";
    $("rein-tell-word").textContent = { up: "Climbing", down: "Diving", level: "Holding level", none: "Nobody yet" }[dir];
    reinTell.style.setProperty("--tilt-r", String(dir === "up" ? -4 : dir === "down" ? 4 : 0));
  }
}

function handleEvent(e, snap) {
  scene.event(e, snap);
  switch (e.e) {
    case "land": {
      landedThisFlight++;
      const touch = e.touch ?? (e.q === "clean" ? "firm" : "thud");
      if (touch === "thud") {
        audio.bonk();
        buzz([60, 40, 80]);
      } else {
        audio.thump(touch === "feather" ? 0.5 : 0.8);
        audio.chime(touch === "feather" ? (e.chimney ? 4 : 3) : 2);
        buzz(touch === "feather" ? 12 : 25);
      }
      const h = world.houses[e.h];
      announce(`${touch === "feather" ? "Feather-soft" : touch === "firm" ? "Firm" : "Thud"} landing at ${h.name}${e.chimney ? ", straight down the chimney" : ""}. ${e.pts != null ? `${e.pts} points. ` : ""}${e.line}.`);
      windOn = { gust: false, updraft: false };
      break;
    }
    case "bounce":
    case "ground":
      audio.crunch();
      buzz(30);
      break;
    case "go":
      audio.jingle();
      moment("Off you go");
      break;
    case "takeoff":
      audio.jingle();
      break;
    case "gust":
      windOn.gust = e.on;
      break;
    case "updraft":
      windOn.updraft = e.on;
      break;
    case "brake-taken":
      moment(`${e.name} has the brake`);
      break;
    case "reins-taken":
      moment(`${e.name} has the reins`);
      break;
    case "autopilot":
      moment("Autopilot has the brake");
      break;
    case "swap":
      moment(`${e.a} and ${e.b} swapped seats`);
      break;
    case "restored":
      moment("New server, same sleigh. Carry on.");
      break;
    case "join":
      if (e.seat === "spectator") announce(`${e.name} is watching`);
      break;
    case "end":
      startEnding(e.reason);
      break;
  }
}
