#!/usr/bin/env node
// Screenshots of the real game at 1280x800, 1440x900 and 390x844.
//   node scripts/shoot.mjs [baseUrl]      (default http://localhost:8911)
//   SECTIONS=start,flight,solo,end,board node scripts/shoot.mjs   (any subset)
// Uses playwright-core with a locally installed Chromium. Saves PNGs to shots/.
// Also checks every shot for horizontal overflow, labels that wrapped, and
// repeated rows on the board.
//
// The start screens get their board from a fixture (intercepted in the
// browser), so nothing here is ever written to anyone's Blobs.

import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { autopilotBrake, simpleReins } from "../netlify/server/sim.ts";

const base = (process.argv[2] ?? "http://localhost:8911").replace(/\/$/, "");
const out = new URL("../shots/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const SECTIONS = new Set((process.env.SECTIONS ?? "start,flight,solo,end,board").split(","));

function findChromium() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(root)) {
    for (const dir of readdirSync(root).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]) {
        const p = join(root, dir, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  return null;
}

const executablePath = findChromium();
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
const D1440 = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
const D1280 = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const problems = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A plausible night on the board: varied crews, no repeats.
const t0 = Date.now() - 3 * 3600_000;
const FIXTURE = {
  pairs: [
    ["Marzipan", "Wick", 1734, 3, 29.4], ["Holly", "Sprocket", 1496, 3, 33.1], ["Nutmeg", "Quill", 1288, 3, 31.8],
    ["Fennel", "Clementine", 1042, 3, 38.6], ["Bramble", "Thimble", 815, 2, 52.0],
  ].map(([a, b, score, clean, time], i) => ({ id: `fx${i}`, crew: [a, b], score, clean, time, ts: t0 + i * 600_000, pair: true })),
  solo: [
    ["Tinsel", 902, 3, 41.2], ["Clove", 640, 3, 47.5], ["Ember", 410, 2, 61.0],
  ].map(([a, score, clean, time], i) => ({ id: `fs${i}`, crew: [a, "Autopilot"], score, clean, time, ts: t0 + i * 900_000, pair: false })),
};
const EMPTY = { board: [], pairs: [], solo: [] };

async function page(opts, label, board) {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  p.on("console", (m) => { if (m.type() === "error") problems.push(`${label} console: ${m.text()}`); });
  p.on("pageerror", (e) => problems.push(`${label} page error: ${e.message}`));
  if (board) await p.route("**/api/board", (r) => r.fulfill({ json: { board: [...board.pairs, ...board.solo], ...board } }));
  return p;
}

async function shot(p, name) {
  await p.screenshot({ path: join(out, `${name}.png`) });
  const bad = await p.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const found = [];
    const visible = (el) => !el.closest("[hidden], dialog:not([open])") && el.getClientRects().length;
    if (document.documentElement.scrollWidth > w + 1) found.push(`document scrollWidth ${document.documentElement.scrollWidth} > ${w}`);
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.right > w + 1 && getComputedStyle(el).position !== "fixed" && !el.closest(".rein-ropes, .lever-art, .pairing")) {
        found.push(`overflow ${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className).split(" ")[0]} right=${Math.round(r.right)}`);
      }
    }
    // labels that must stay on one line
    const oneLine = ".ticket-main, .stamp-btn, .crew-strip, .clock, .tag-no, .tag-state, .slip-toast, .invite-tab, .ink-link, .board-tab, .countdown-hint, .tl.row > span:last-child, .stamp-word, .ribbon-text, .rein-tell-word, .printing-note, .printer-name";
    for (const el of document.querySelectorAll(oneLine)) {
      if (!visible(el) || !el.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()].filter((r) => r.width > 1).sort((a, b) => a.top - b.top);
      let lines = 0;
      let bottom = -Infinity;
      for (const r of rects) {
        if (r.top >= bottom - 2) { lines++; bottom = r.bottom; } else bottom = Math.max(bottom, r.bottom);
      }
      if (lines > 1) found.push(`wrapped: ${el.className.split(" ")[0]} "${el.textContent.trim().slice(0, 40)}"`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === "ellipsis") found.push(`truncated: ${el.className.split(" ")[0]} "${el.textContent.trim().slice(0, 40)}"`);
    }
    // the board never repeats a crew
    const rows = [...document.querySelectorAll("#board-list li .crew-names")].filter(visible).map((n) => n.textContent.trim().toLowerCase());
    if (new Set(rows).size !== rows.length) found.push(`repeated board rows: ${rows.join(" / ")}`);
    return found.slice(0, 8);
  });
  if (bad.length) problems.push(`${name}: ${bad.join("; ")}`);
  console.log(`shot ${name}.png${bad.length ? `  (${bad.length} issue${bad.length > 1 ? "s" : ""})` : ""}`);
}

/** A spectator socket that reads the sleigh, for scripted hands. */
function observer(code) {
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/ws?${new URLSearchParams({ room: code, seat: "spectator", cid: `shoot-eye-${Date.now()}`, name: "Lens" })}`);
  const o = { ws, world: null, snap: null, landed: 0, receipt: false };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "welcome") o.world = m.world;
    if (m.type === "receipt") o.receipt = true;
    if (m.type === "s") {
      o.snap = m;
      o.landed = m.dl.filter(Boolean).length;
    }
  };
  return o;
}
const simState = (m, world) => ({ phase: m.ph, x: m.x, y: m.y, vx: m.vx, vy: m.vy, dir: m.d, deliveries: world.deliveries.map((h, i) => ({ house: h, outcome: m.dl[i] })) });

/** Fly both seats from real browsers: W/S keys on the laptop, the lever on the phone. */
function drive({ eye, desk, phone, lever }) {
  let stop = false;
  let keys = { w: false, s: false };
  let held = false;
  const loop = (async () => {
    while (!stop) {
      const m = eye.snap;
      if (m && eye.world && m.ph === "flying") {
        const s = simState(m, eye.world);
        const r = simpleReins(s, eye.world);
        const want = { w: r > 0.3, s: r < -0.3 };
        if (want.w !== keys.w) await desk.keyboard[want.w ? "down" : "up"]("KeyW");
        if (want.s !== keys.s) await desk.keyboard[want.s ? "down" : "up"]("KeyS");
        keys = want;
        const b = autopilotBrake(s, eye.world) > 0.5;
        if (b !== held) {
          await phone.mouse.move(lever.x + lever.width / 2, lever.y + lever.height / 2);
          await phone.mouse[b ? "down" : "up"]();
          held = b;
        }
      } else if (held || keys.w || keys.s) {
        if (keys.w) await desk.keyboard.up("KeyW");
        if (keys.s) await desk.keyboard.up("KeyS");
        if (held) await phone.mouse.up();
        keys = { w: false, s: false };
        held = false;
      }
      await wait(60);
    }
  })();
  return { stop: async () => { stop = true; await loop; } };
}

// 1. Start screens: tonight's board is still empty
if (SECTIONS.has("start")) {
  for (const [opts, name] of [[D1440, "01-start-1440"], [D1280, "02-start-1280"], [PHONE, "03-start-phone"]]) {
    const p = await page(opts, name, EMPTY);
    await p.goto(base);
    await wait(3900); // pop-up intro, then the sleigh crosses the moon
    await shot(p, name);
    await p.context().close();
  }
}

// 2. A laptop takes the reins with the keyboard, a phone takes the brake.
if (SECTIONS.has("flight")) {
  const desk = await page(D1440, "desktop");
  await desk.goto(base);
  await desk.fill("#name", "Wick");
  await desk.click("#btn-create");
  await desk.waitForSelector("#hud:not([hidden])");
  const code = await desk.locator("#hud-code").textContent();
  await wait(1400);
  await shot(desk, "04-countdown-invite-1440");

  const phone = await page(PHONE, "phone-brake");
  await phone.goto(`${base}/?room=${code}&seat=brake`);
  await wait(900);
  await shot(phone, "05-invited-phone");
  await phone.fill("#name", "Juniper");
  await phone.click("#btn-take-brake");
  await phone.waitForSelector("#hud:not([hidden])");
  await wait(3800);
  await shot(desk, "06-hint-1440"); // the W/S note hangs by the sleigh until a key is pressed
  const lever = await phone.locator("#pedal").boundingBox();
  await phone.mouse.move(lever.x + lever.width / 2, lever.y + lever.height / 2);
  await phone.mouse.down();
  await desk.keyboard.down("KeyW");
  await wait(1100);
  await shot(desk, "07-flight-reins-1440");
  await desk.setViewportSize({ width: 1280, height: 800 });
  await wait(350);
  await shot(desk, "08-flight-reins-1280");
  await shot(phone, "09-brake-phone");
  await desk.keyboard.up("KeyW");
  await phone.mouse.up();

  await desk.click("#crew-strip");
  await wait(300);
  await shot(desk, "10-drawer-1280");
  await desk.keyboard.press("Escape");
  await desk.keyboard.press("Shift+Slash");
  await wait(400);
  await shot(desk, "11-how-1280");
  await desk.keyboard.press("Escape");
  await desk.context().close();
  await phone.context().close();
}

// 3. A phone on the reins in its own flight.
if (SECTIONS.has("solo")) {
  const phone2 = await page(PHONE, "phone-reins");
  await phone2.goto(base);
  await phone2.fill("#name", "Tinsel");
  await phone2.click("#btn-create");
  await phone2.waitForSelector("#hud:not([hidden])");
  await wait(5600);
  const track = await phone2.locator("#rein-track").boundingBox();
  await phone2.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
  await phone2.mouse.down();
  await phone2.mouse.move(track.x + track.width / 2, track.y + track.height * 0.2, { steps: 4 });
  await wait(300);
  await shot(phone2, "12-flight-reins-phone");
  await phone2.mouse.up();
  await phone2.context().close();
}

// 4. A whole flight: laptop on the reins, phone on the brake, a second laptop watching.
//    The brake phone prints the receipt; the laptops get it handed over.
if (SECTIONS.has("end")) {
  const desk = await page(D1440, "end-reins");
  await desk.goto(base);
  await desk.fill("#name", "Pip");
  await desk.click("#btn-create");
  await desk.waitForSelector("#hud:not([hidden])");
  const code = (await desk.locator("#hud-code").textContent()).trim();
  const phone = await page(PHONE, "end-brake");
  await phone.goto(`${base}/?room=${code}&seat=brake`);
  await phone.fill("#name", "Juniper");
  await phone.click("#btn-take-brake");
  await phone.waitForSelector("#hud:not([hidden])");
  const watch = await page(D1280, "end-watch");
  await watch.goto(`${base}/?room=${code}&seat=spectator`);
  await watch.click("#btn-take-brake");
  const eye = observer(code);
  while (!eye.world) await wait(50);
  await wait(400);
  const lever = await phone.locator("#pedal").boundingBox();
  const hands = drive({ eye, desk, phone, lever });
  // the first touchdown: the stamp by the roof
  const t = Date.now();
  while (eye.landed < 1 && Date.now() - t < 60_000) await wait(40);
  await wait(380);
  await shot(desk, "13-touchdown-1440");
  await shot(phone, "13-touchdown-phone");
  await Promise.all([desk, phone, watch].map((p) => p.waitForSelector("#stage[data-ending]", { timeout: 90_000 })));
  await hands.stop();
  await wait(900);
  await shot(desk, "14-celebration-1440");
  await shot(phone, "14-celebration-phone");
  // the phone is the printer
  await phone.waitForSelector("#receipt[open]", { timeout: 20_000 });
  await wait(1700);
  await shot(phone, "15-printing-phone");
  await shot(desk, "15-printing-note-1440");
  await phone.waitForSelector("#stamp:not([hidden])", { timeout: 30_000 });
  await Promise.all([desk, watch].map((p) => p.waitForSelector("#stamp:not([hidden])", { timeout: 30_000 })));
  await wait(1200);
  await shot(phone, "16-receipt-phone");
  await shot(desk, "16-receipt-1440");
  await shot(watch, "16-receipt-1280");
  await phone.evaluate(() => { document.getElementById("receipt").scrollTop = 0; });
  await wait(250);
  await shot(phone, "17-receipt-phone-top");
  eye.ws.close();
  for (const p of [desk, phone, watch]) await p.context().close();

  // a shared receipt link, opened on a phone: it prints there too
  const rid = await (async () => {
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${base}/api/board`).then((x) => x.json());
      if (r.pairs?.[0]) return r.pairs[0].id;
      await wait(250);
    }
    return null;
  })();
  if (rid) {
    const p = await page(PHONE, "receipt-link");
    await p.goto(`${base}/?receipt=${rid}`);
    await p.waitForSelector("#stamp:not([hidden])", { timeout: 30_000 });
    await wait(900);
    await shot(p, "18-receipt-link-phone");
    await p.context().close();
  } else problems.push("no pair flight on the board to open as a shared receipt");
}

// 5. The start screen later in the night, with a board (fixture).
if (SECTIONS.has("board")) {
  for (const [opts, name] of [[D1440, "19-start-board-1440"], [PHONE, "20-start-board-phone"]]) {
    const p = await page(opts, name, FIXTURE);
    await p.goto(base);
    await wait(3900);
    if (opts === PHONE) await p.evaluate(() => document.querySelector(".board").scrollIntoView({ block: "end" }));
    await wait(300);
    await shot(p, name);
    await p.context().close();
  }
}

await browser.close();
if (problems.length) {
  console.log("\nProblems:");
  for (const p of problems) console.log(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log("\nNo console errors, no overflow, no wrapped labels, no repeated rows.");
}
