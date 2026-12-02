import { Link, SnapBuffer } from "./js/net.js";
import { Scene, nextTarget } from "./js/scene.js";
import { Controls } from "./js/controls.js";
import { drawQR } from "./js/qr.js";
import * as audio from "./js/audio.js";

const $ = (id) => document.getElementById(id);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const coarse = matchMedia("(pointer: coarse)").matches;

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
const randomName = (not) => {
  let n;
  do n = ELF_NAMES[Math.floor(Math.random() * ELF_NAMES.length)]; while (n === not);
  return n;
};
const nameInput = $("name");
nameInput.value = store.get("sleighwrights:name", "") || randomName();
const myName = () => nameInput.value.trim().slice(0, 16) || "Pip";
nameInput.addEventListener("change", () => store.set("sleighwrights:name", myName()));
$("reroll").addEventListener("click", () => {
  nameInput.value = randomName(nameInput.value);
  store.set("sleighwrights:name", nameInput.value);
});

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

// ---------- scene ----------

const stage = $("stage");
const scene = new Scene($("scene"), { reducedMotion });
const buf = new SnapBuffer(100);
const link = new Link();
let world = null;
let townWorld = null;
let view = "start";
let seat = "spectator";
let code = null;
let flightNo = 0;
let lastReceipt = null;
let readOnlyReceipt = false;
const pending = [];
let lastSnap = null;

fetch("/api/town").then((r) => r.json()).then(({ world: w }) => {
  townWorld = w;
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
}

// ---------- controls ----------

const controls = new Controls({
  send: (m) => link.send(m),
  track: $("rein-track"),
  thumb: $("rein-thumb"),
  pedal: $("pedal"),
});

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
// Restore the preference on the first gesture (audio can't start before one).
if (audio.soundPreference()) {
  addEventListener("pointerdown", () => { audio.setSound(true); paintSound(); }, { once: true });
  addEventListener("keydown", () => { audio.setSound(true); paintSound(); }, { once: true });
}
paintSound();

// ---------- start screen ----------

const params = new URLSearchParams(location.search);
const startError = $("start-error");
function showStartError(msg) {
  startError.textContent = msg;
  startError.hidden = !msg;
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
  if (!form.hidden) $("code").focus();
});

$("join-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const c = $("code").value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(c)) return showStartError("Flight codes are four letters.");
  joinRoom(c, "brake");
});

async function joinRoom(c, wantSeat) {
  store.set("sleighwrights:name", myName());
  showStartError("");
  try {
    const res = await fetch(`/api/room/${c}`);
    if (!res.ok) return showStartError(`There's no flight called ${c} right now. Check the code on the other device.`);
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
  $("solo-help").hidden = true;
  $("actions-invited").hidden = false;
  $("invited-line").textContent = asSeat === "brake"
    ? `You've been handed the brake for flight ${c}.`
    : `You're invited to watch flight ${c}.`;
  $("btn-take-brake").addEventListener("click", () => joinRoom(c, "brake"));
  $("btn-watch").addEventListener("click", () => joinRoom(c, "spectator"));
}

async function loadBoard() {
  try {
    const { board } = await (await fetch("/api/board")).json();
    const list = $("board-list");
    list.replaceChildren(...board.map((b) => {
      const li = document.createElement("li");
      const names = document.createElement("span");
      names.className = "crew-names";
      names.textContent = joinNames(b.crew);
      const score = document.createElement("span");
      score.className = "score";
      score.textContent = `${b.clean} clean, ${b.time.toFixed(1)} s`;
      li.append(names, score);
      return li;
    }));
    $("board-empty").hidden = board.length > 0;
  } catch {
    $("board-empty").hidden = false;
  }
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
  setInvite(!(coarse || innerWidth < 760));
  controls.setSeat(seat);
  paintSeat();
  hideBanner();
  if ($("receipt").open && !m.receipt) $("receipt").close();
  if (m.receipt) showReceipt(m.receipt, false);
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

link.addEventListener("deck", ({ detail: d }) => {
  $("deck-hz").textContent = `${d.hz.toFixed(1)} Hz`;
  $("deck-crew").textContent = String(d.crew);
  $("deck-up").textContent = clockText(d.up);
  $("deck-flights").textContent = String(d.flights);
  deckUpAt = { up: d.up, at: performance.now() };
});
let deckUpAt = null;
setInterval(() => {
  if (deckUpAt) $("deck-up").textContent = clockText(deckUpAt.up + Math.floor((performance.now() - deckUpAt.at) / 1000));
}, 1000);

link.addEventListener("ping", ({ detail: p }) => {
  $("deck-ping").textContent = `${Math.round(p)} ms`;
});

link.addEventListener("receipt", ({ detail: m }) => {
  lastReceipt = m.receipt;
  setTimeout(() => showReceipt(m.receipt, false), reducedMotion ? 300 : 1500);
});

link.addEventListener("gone", () => {
  if (view === "flight") {
    $("gone-title").textContent = "That flight has gone";
    $("gone-text").textContent = "The server instance that held this sleigh was replaced, and the sleigh went with it. Rooms only live in that one process's memory.";
    openDialog($("gone"));
  } else {
    showStartError("That flight has already ended, or the code is wrong.");
  }
});

link.addEventListener("error", ({ detail: m }) => {
  if (view === "flight") showBanner(m.message);
  else showStartError(m.message);
});

link.addEventListener("status", ({ detail: st }) => {
  if (st.state === "open") {
    hideBanner();
  } else if (st.state === "reconnecting") {
    if (view === "flight") showBanner(st.code === 1012 ? "The server is restarting. Reconnecting to the sleigh…" : "Lost the connection. Reconnecting to the sleigh…");
    else if (!code) showStartError("Couldn't reach the server. Trying again…");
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
    li.style.setProperty("--tilt", `${(k - 1) * 1.2}deg`);
    const strong = document.createElement("strong");
    const [no, num, ...street] = world.houses[i].name.split(" ");
    const a = document.createElement("span");
    a.textContent = `${no} ${num}`;
    const b = document.createElement("span");
    b.className = "street";
    b.textContent = ` ${street.join(" ")}`;
    strong.append(a, b);
    const st = document.createElement("span");
    st.className = "state";
    li.append(strong, st);
    return li;
  }));
}

let hudKey = "";
function paintHud(s) {
  const target = nextTarget(world, s);
  const key = JSON.stringify([s.dl, s.seats, s.hold, s.ap, seat, target, s.ph, Math.floor(s.t)]);
  if (key === hudKey) return;
  hudKey = key;
  // tags
  [...tagsEl.children].forEach((li, k) => {
    const d = s.dl[k];
    const i = world.deliveries[k];
    const state = d ?? (i === target ? "next" : "waiting");
    li.dataset.state = state;
    li.querySelector(".state").textContent = { next: "Next stop", waiting: "Later", clean: "Clean landing", bumpy: "Bumpy landing", missed: "Missed" }[state];
  });
  $("clock").textContent = `${clockText(s.t)} of ${clockText(FLIGHT_LIMIT)}`;
  // crew
  const you = (n, mine) => (mine ? `${n} (you)` : n);
  $("crew-reins").textContent = s.seats.reins ? you(s.seats.reins, seat === "reins") : "Free";
  const brakeText = document.createElement("span");
  if (s.seats.brake) brakeText.textContent = you(s.seats.brake, seat === "brake");
  else {
    brakeText.textContent = "Autopilot is on the brake";
    brakeText.className = "auto";
  }
  $("crew-brake").replaceChildren(brakeText);
  const w = s.seats.watching;
  $("crew-watching").hidden = !w;
  $("crew-watching").textContent = w === 1 ? "1 screen watching" : `${w} screens watching`;
  paintCrewActions(s);
  // countdown
  const cd = $("countdown");
  if (s.ph === "countdown" && s.cd > 0) {
    cd.hidden = false;
    const n = Math.ceil(s.cd);
    cd.replaceChildren(String(n));
    const hint = document.createElement("small");
    hint.textContent = seat === "reins"
      ? (coarse ? "Drag the handle up to climb, down to dive" : "W to climb, S to dive")
      : seat === "brake" ? (coarse ? "Press the pedal to slow and drop" : "Hold Space to slow and drop") : "Here they go";
    cd.append(hint);
  } else cd.hidden = true;
  // paused for a pilot
  if (s.hold === "reins") {
    showBanner("The reins are free, so the sleigh is waiting in the air.", seat !== "reins" ? "Take the reins" : null, () => link.send({ type: "seat", seat: "reins" }));
  } else if ($("banner").dataset.kind === "hold") hideBanner();
  if (s.hold === "reins") $("banner").dataset.kind = "hold";
  controls.setEnabled(s.ph === "flying" || s.ph === "unloading");
}

function paintCrewActions(s) {
  const box = $("crew-actions");
  const btns = [];
  const add = (label, to) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pill small";
    b.textContent = label;
    b.addEventListener("click", () => link.send({ type: "seat", seat: to }));
    btns.push(b);
  };
  if (seat === "reins" && s.seats.brake) add("Swap seats", "brake");
  if (seat === "brake") {
    add("Swap seats", "reins");
    add("Give the brake back", "spectator");
  }
  if (seat === "spectator") {
    if (!s.seats.brake) add("Take the brake", "brake");
    if (!s.seats.reins) add("Take the reins", "reins");
  }
  box.replaceChildren(...btns);
}

function paintSeat() {
  $("reins-control").hidden = seat !== "reins";
  $("brake-control").hidden = seat !== "brake";
  $("spectate-control").hidden = seat !== "spectator";
  $("control").dataset.seat = seat;
  $("reins-control").querySelector(".key-hint").textContent = coarse ? "Drag up to climb, down to dive" : "W and S, or the arrow keys";
  $("brake-control").querySelector(".key-hint").textContent = coarse ? "Press and hold" : "Hold Space";
  hudKey = "";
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
    b.className = "pill primary";
    b.textContent = actionLabel;
    b.addEventListener("click", action);
    banner.append(b);
  }
  banner.hidden = false;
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
const announcer = $("announce");
function announce(text) {
  announcer.textContent = text;
}

// invite card
function setInvite(open) {
  $("invite-toggle").setAttribute("aria-expanded", String(open));
  $("invite-body").hidden = !open;
}
$("invite-toggle").addEventListener("click", () => setInvite($("invite-body").hidden));

// ---------- copy buttons ----------

const timers = new WeakMap();
async function copyText(button, text) {
  const tip = button.nextElementSibling;
  let ok = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    ok = false;
  }
  clearTimeout(timers.get(button));
  tip.textContent = "";
  requestAnimationFrame(() => (tip.textContent = ok ? "Copied" : "Copy failed"));
  timers.set(button, setTimeout(() => (tip.textContent = ""), 2000));
}
$("btn-copy-invite").addEventListener("click", (e) => copyText(e.currentTarget, $("invite").dataset.link));
$("btn-copy-receipt").addEventListener("click", (e) => lastReceipt && copyText(e.currentTarget, `${location.origin}/?receipt=${lastReceipt.id}`));

// ---------- receipt ----------

function showReceipt(r, readOnly) {
  lastReceipt = r;
  readOnlyReceipt = readOnly;
  const body = $("slip-body");
  body.replaceChildren();
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const when = new Date(r.ts);
  body.append(el("p", "meta", `${r.reason === "done" ? "All gifts delivered" : "Out of time"}, ${when.toLocaleDateString(undefined, { day: "numeric", month: "long" })} at ${when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`));
  const ul = el("ul");
  for (const d of r.deliveries) {
    const li = el("li");
    const row = el("div", "row");
    row.append(el("span", "house", d.house));
    const q = el("span", "outcome", { clean: "Clean", bumpy: "Bumpy", missed: "Missed" }[d.outcome] ?? d.outcome);
    q.dataset.q = d.outcome;
    row.append(q);
    li.append(row, el("p", "line", d.line));
    ul.append(li);
  }
  body.append(ul, el("hr"));
  const tot = el("div", "row total");
  tot.append(el("span", null, "Flight time"), el("span", null, `${r.time.toFixed(1)} s`));
  const bo = el("div", "row");
  bo.append(el("span", null, "Bounces"), el("span", null, String(r.bounces)));
  body.append(tot, bo, el("hr"));
  const crew = r.crew.map((c) => `${c.name} on the ${c.seat}`);
  body.append(el("p", "crewline", `Crew: ${joinNames(crew)}.`));
  body.append(el("p", "line", r.teamwork.line));
  $("btn-again").hidden = readOnly;
  $("btn-own").hidden = !readOnly;
  openDialog($("receipt"));
  if (readOnly) $("btn-own").focus();
  else loadBoard();
}

$("btn-again").addEventListener("click", () => {
  link.send({ type: "again" });
  $("receipt").close();
});

function openDialog(d) {
  if (!d.open) d.showModal();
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
    showReceipt(receipt, true);
  }).catch(() => showStartError("That receipt couldn't be found. It may be from a flight that was never saved."));
}

// ---------- invoker-commands fallback for "How it works" ----------

if (!("commandForElement" in HTMLButtonElement.prototype)) {
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[commandfor]");
    if (!b) return;
    const d = document.getElementById(b.getAttribute("commandfor"));
    if (d && b.getAttribute("command") === "show-modal") d.showModal();
  });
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
  scene.frame(now, snap, local);
  audio.setMotion(!!snap && snap.ph === "flying", snap ? Math.abs(snap.vx) / 175 : 0);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function handleEvent(e, snap) {
  scene.event(e, snap);
  switch (e.e) {
    case "land": {
      audio.thump(e.q === "clean" ? 0.8 : 1.2);
      const h = world.houses[e.h];
      announce(`${e.q === "clean" ? "Clean landing" : "Bumpy landing"} at ${h.name}. ${e.line}.`);
      break;
    }
    case "bounce":
      audio.crunch();
      break;
    case "ground":
      audio.crunch();
      break;
    case "go":
      moment("Off you go");
      break;
    case "brake-taken":
      moment(`Brake taken by ${e.name}`);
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
    case "join":
      if (e.seat === "spectator") announce(`${e.name} is watching`);
      break;
  }
}
