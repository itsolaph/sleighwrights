#!/usr/bin/env node
// Screenshots of the real game at 1280x800, 1440x900 and 390x844.
//   node scripts/shoot.mjs [baseUrl]      (default http://localhost:8911)
// Uses playwright-core with a locally installed Chromium. Saves PNGs to shots/.
// Also checks every shot for horizontal overflow and for labels that wrapped.

import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { autopilotBrake, simpleReins } from "../netlify/server/sim.ts";

const base = (process.argv[2] ?? "http://localhost:8911").replace(/\/$/, "");
const out = new URL("../shots/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });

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

async function page(opts, label) {
  const ctx = await browser.newContext(opts);
  const p = await ctx.newPage();
  p.on("console", (m) => { if (m.type() === "error") problems.push(`${label} console: ${m.text()}`); });
  p.on("pageerror", (e) => problems.push(`${label} page error: ${e.message}`));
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
    const oneLine = ".ticket-main, .stamp-btn, .crew-strip, .clock, .tag-no, .tag-state, .slip-toast, .invite-tab, .ink-link, .board-tab, .countdown-hint, .tl.row > span:last-child, .stamp-word, .key-hint";
    for (const el of document.querySelectorAll(oneLine)) {
      if (!visible(el) || !el.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      // count visual lines: a new line starts below the bottom of the previous one
      const rects = [...range.getClientRects()].filter((r) => r.width > 1).sort((a, b) => a.top - b.top);
      let lines = 0;
      let bottom = -Infinity;
      for (const r of rects) {
        if (r.top >= bottom - 2) { lines++; bottom = r.bottom; } else bottom = Math.max(bottom, r.bottom);
      }
      if (lines > 1) found.push(`wrapped: ${el.className.split(" ")[0]} "${el.textContent.trim().slice(0, 40)}"`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === "ellipsis") found.push(`truncated: ${el.className.split(" ")[0]} "${el.textContent.trim().slice(0, 40)}"`);
    }
    return found.slice(0, 8);
  });
  if (bad.length) problems.push(`${name}: ${bad.join("; ")}`);
  console.log(`shot ${name}.png${bad.length ? `  (${bad.length} issue${bad.length > 1 ? "s" : ""})` : ""}`);
}

// Scripted crew over WebSockets: one flies the reins, one (optional) brakes.
function crewBot(params, role) {
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/ws?${new URLSearchParams(params)}`);
  const bot = { ws, code: null, world: null, done: false, last: null, lastAt: 0 };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "welcome") { bot.code = m.code; bot.world = m.world; }
    if (m.type === "receipt") bot.done = true;
    if (m.type === "s" && m.ph === "flying") {
      const s = { phase: m.ph, x: m.x, y: m.y, vx: m.vx, vy: m.vy, dir: m.d, deliveries: bot.world.deliveries.map((h, i) => ({ house: h, outcome: m.dl[i] })) };
      const v = role === "reins" ? simpleReins(s, bot.world) : autopilotBrake(s, bot.world);
      const now = Date.now();
      if (v !== bot.last && now - bot.lastAt > 50) {
        bot.last = v;
        bot.lastAt = now;
        ws.send(JSON.stringify({ type: "in", [role === "reins" ? "r" : "b"]: v }));
      }
    }
  };
  return bot;
}

// 1. Start screens
for (const [opts, name] of [[D1440, "01-start-1440"], [D1280, "02-start-1280"], [PHONE, "03-start-phone"]]) {
  const p = await page(opts, name);
  await p.goto(base);
  await wait(3900); // pop-up intro, then the sleigh crosses the moon
  await shot(p, name);
  await p.context().close();
}

// 2. Desktop takes the reins; first a shot with the invite open, then a phone takes the brake.
const desk = await page(D1440, "desktop");
await desk.goto(base);
await desk.click("#btn-create");
await desk.waitForSelector("#hud:not([hidden])");
const code = await desk.locator("#hud-code").textContent();
await wait(1400);
await shot(desk, "04-countdown-invite-1440");
await wait(3600);
await desk.keyboard.down("KeyW");
await wait(450);
await desk.keyboard.up("KeyW");

const phoneInvite = await page(PHONE, "phone-invited");
await phoneInvite.goto(`${base}/?room=${code}&seat=brake`);
await wait(900);
await shot(phoneInvite, "05-invited-phone");
await phoneInvite.fill("#name", "Juniper");
await phoneInvite.click("#btn-take-brake");
await phoneInvite.waitForSelector("#hud:not([hidden])");
await wait(1800);
const lever = await phoneInvite.locator("#pedal").boundingBox();
await phoneInvite.mouse.move(lever.x + lever.width / 2, lever.y + lever.height / 2);
await phoneInvite.mouse.down();
await desk.keyboard.down("KeyW");
await wait(450);
await shot(desk, "06-flight-reins-1440");
await desk.setViewportSize({ width: 1280, height: 800 });
await wait(350);
await shot(desk, "07-flight-reins-1280");
await desk.keyboard.up("KeyW");
await shot(phoneInvite, "08-brake-phone");
await phoneInvite.mouse.up();

// 3. How it works, and the drawer behind the crew strip
await desk.click("#crew-strip");
await wait(300);
await shot(desk, "09-drawer-1280");
await desk.keyboard.press("Escape");
await desk.keyboard.press("Shift+Slash");
await wait(400);
await shot(desk, "10-how-1280");
await desk.keyboard.press("Escape");
await desk.context().close();
await phoneInvite.context().close();

// 4. A phone on the reins in its own flight.
const phone2 = await page(PHONE, "phone-reins");
await phone2.goto(base);
await phone2.fill("#name", "Tinsel");
await phone2.click("#btn-create");
await phone2.waitForSelector("#hud:not([hidden])");
await wait(5600);
const track = await phone2.locator("#rein-track").boundingBox();
await phone2.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
await phone2.mouse.down();
await phone2.mouse.move(track.x + track.width / 2, track.y + track.height * 0.18, { steps: 4 });
await wait(300);
await shot(phone2, "11-flight-reins-phone");
await phone2.mouse.up();
await phone2.context().close();

// 5. The ending: two scripted crew fly; three screens watch the last landing and the receipt.
const reins = crewBot({ create: "1", cid: `shoot-reins-${Date.now()}`, name: "Pip" }, "reins");
while (!reins.code) await wait(50);
const brake = crewBot({ room: reins.code, seat: "brake", cid: `shoot-brake-${Date.now()}`, name: "Juniper" }, "brake");
const watchers = [];
for (const [opts, label] of [[D1440, "1440"], [D1280, "1280"], [PHONE, "phone"]]) {
  const p = await page(opts, `watch-${label}`);
  await p.goto(`${base}/?room=${reins.code}&seat=spectator`);
  await p.click("#btn-take-brake");
  watchers.push([p, label]);
}
await watchers[0][0].waitForSelector("#hud:not([hidden])");
await wait(9000);
await shot(watchers[0][0], "12-spectator-1440");
await Promise.all(watchers.map(([p]) => p.waitForSelector("#stage[data-ending]", { timeout: 90_000 })));
await wait(800);
for (const [p, label] of watchers) await shot(p, `13-celebration-${label}`);
await Promise.all(watchers.map(([p]) => p.waitForSelector("#stamp:not([hidden])", { timeout: 20_000 })));
await wait(700);
for (const [p, label] of watchers) await shot(p, `14-receipt-${label}`);
// scroll the phone receipt to the top too
await watchers[2][0].evaluate(() => { document.getElementById("receipt").scrollTop = 0; });
await wait(200);
await shot(watchers[2][0], "15-receipt-phone-top");

// 6. Read-only receipt page from a shared link.
const id = await watchers[0][0].evaluate(async () => {
  for (let i = 0; i < 20; i++) {
    const r = await fetch("/api/board").then((x) => x.json());
    if (r.pairs[0]) return r.pairs[0].id;
    await new Promise((res) => setTimeout(res, 250));
  }
  return null;
});
if (id) {
  const p = await page(PHONE, "receipt-link");
  await p.goto(`${base}/?receipt=${id}`);
  await p.waitForSelector("#stamp:not([hidden])", { timeout: 20_000 });
  await wait(500);
  await shot(p, "16-receipt-link-phone");
  await p.context().close();
} else problems.push("no pair flight on the board to open as a shared receipt");

// 7. Start screen again, now with a board.
const again = await page(D1440, "start-again");
await again.goto(base);
await wait(3900);
await shot(again, "17-start-board-1440");

reins.ws.close();
brake.ws.close();
await browser.close();
if (problems.length) {
  console.log("\nProblems:");
  for (const p of problems) console.log(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log("\nNo console errors, no overflow, no wrapped labels.");
}
