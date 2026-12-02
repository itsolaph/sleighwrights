#!/usr/bin/env node
// Screenshots of the real game at desktop (1440x900) and phone (390x844) sizes.
//   node scripts/shoot.mjs [baseUrl]      (default http://localhost:8911)
// Uses playwright-core with a locally installed Chromium. Saves PNGs to shots/.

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
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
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
  const overflow = await p.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const bad = [];
    if (document.documentElement.scrollWidth > w + 1) bad.push(`document scrollWidth ${document.documentElement.scrollWidth} > ${w}`);
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("[hidden], dialog:not([open])")) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.right > w + 1 && getComputedStyle(el).position !== "fixed") bad.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""} right=${Math.round(r.right)}`);
    }
    return bad.slice(0, 6);
  });
  if (overflow.length) problems.push(`${name}: horizontal overflow: ${overflow.join("; ")}`);
  console.log(`shot ${name}.png`);
}

const codeOf = (p) => p.locator("#hud-code").textContent();

// A scripted reins bot that flies a whole flight through the server.
function reinsBot() {
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/ws?create=1&cid=shoot-bot-${Date.now()}&name=Sprocket`);
  const bot = { ws, code: null, world: null, done: false, last: null };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "welcome") { bot.code = m.code; bot.world = m.world; }
    if (m.type === "receipt") bot.done = true;
    if (m.type === "s" && m.ph === "flying") {
      const s = { phase: m.ph, x: m.x, y: m.y, vx: m.vx, vy: m.vy, dir: m.d, deliveries: bot.world.deliveries.map((h, i) => ({ house: h, outcome: m.dl[i] })) };
      const r = simpleReins(s, bot.world);
      if (r !== bot.last) { bot.last = r; ws.send(JSON.stringify({ type: "in", r })); }
      void autopilotBrake;
    }
  };
  return bot;
}

// 1. Start screens
const desk = await page(DESKTOP, "desktop");
await desk.goto(base);
await wait(3600); // pop-up intro, then the sleigh crosses the moon
await shot(desk, "01-start-desktop");
const phone = await page(PHONE, "phone");
await phone.goto(base);
await wait(3600);
await shot(phone, "02-start-phone");

// 2. Desktop takes the reins; a phone takes the brake mid-flight.
await desk.click("#btn-create");
await desk.waitForSelector("#hud:not([hidden])");
const code = await codeOf(desk);
await wait(4500); // countdown, then off
await desk.keyboard.down("KeyW");
await wait(500);
await desk.keyboard.up("KeyW");
await phone.goto(`${base}/?room=${code}&seat=brake`);
await phone.fill("#name", "Juniper");
await phone.click("#btn-take-brake");
await phone.waitForSelector("#hud:not([hidden])");
await desk.click("#deck summary");
await wait(700);
await desk.keyboard.down("KeyW");
await wait(250);
await shot(desk, "03-flight-reins-desktop");
await desk.keyboard.up("KeyW");
const pedal = await phone.locator("#pedal").boundingBox();
await phone.mouse.move(pedal.x + pedal.width / 2, pedal.y + pedal.height / 2);
await phone.mouse.down();
await wait(400);
await shot(phone, "04-brake-phone");
await phone.mouse.up();

// 3. A phone on the reins in its own flight.
const phone2 = await page(PHONE, "phone-reins");
await phone2.goto(base);
await phone2.fill("#name", "Tinsel");
await phone2.click("#btn-create");
await phone2.waitForSelector("#hud:not([hidden])");
await wait(5500);
const track = await phone2.locator("#rein-track").boundingBox();
await phone2.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
await phone2.mouse.down();
await phone2.mouse.move(track.x + track.width / 2, track.y + track.height * 0.2, { steps: 4 });
await wait(300);
await shot(phone2, "05-flight-reins-phone");
await phone2.mouse.up();

// 4. How it works sheet
await desk.click(".hud-right [commandfor=how]");
await wait(300);
await shot(desk, "06-how-desktop");
await desk.keyboard.press("Escape");

// 5. Receipt: a bot flies; desktop and phone watch as spectators.
const bot = reinsBot();
while (!bot.code) await wait(50);
const deskWatch = await page(DESKTOP, "desktop-watch");
await deskWatch.goto(`${base}/?room=${bot.code}&seat=spectator`);
await deskWatch.click("#btn-watch");
const phoneWatch = await page(PHONE, "phone-watch");
await phoneWatch.goto(`${base}/?room=${bot.code}&seat=spectator`);
await phoneWatch.click("#btn-watch");
await wait(9000);
await shot(deskWatch, "07-spectator-desktop");
const t0 = Date.now();
while (!bot.done && Date.now() - t0 < 90_000) await wait(200);
await deskWatch.waitForSelector("#receipt[open]", { timeout: 10_000 });
await phoneWatch.waitForSelector("#receipt[open]", { timeout: 10_000 });
await wait(400);
await shot(deskWatch, "08-receipt-desktop");
await shot(phoneWatch, "09-receipt-phone");

// 6. Read-only receipt page from a shared link.
const id = await deskWatch.evaluate(async () => {
  const r = await fetch("/api/board").then((x) => x.json());
  return r.board[0]?.id;
});
if (id) {
  const p = await page(PHONE, "receipt-link");
  await p.goto(`${base}/?receipt=${id}`);
  await p.waitForSelector("#receipt[open]");
  await wait(600);
  await shot(p, "10-receipt-link-phone");
}

// 7. Start screen again, now with a board.
await desk.goto(base);
await wait(3600);
await shot(desk, "11-start-board-desktop");

bot.ws.close();
await browser.close();
if (problems.length) {
  console.log("\nProblems:");
  for (const p of problems) console.log(`  ${p}`);
  process.exitCode = 1;
} else {
  console.log("\nNo console errors and no horizontal overflow.");
}
