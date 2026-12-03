// Landing receipts and tonight's board, persisted with Netlify Blobs.
// Every Blobs call is wrapped so the game keeps working when Blobs isn't
// available (for example in offline local dev): an in-memory copy is kept too.

import { getStore } from "@netlify/blobs";
import type { Delivery, Touch, World } from "./sim.ts";

export interface CrewEntry { name: string; seat: "reins" | "brake" }

/** What one human did in one seat during a flight. */
export interface HumanStats {
  name: string;
  seat: "reins" | "brake";
  presses: number; // brake: times the brake went on
  heldTicks: number; // brake: ticks with the brake on
  late: number; // brake: thud landings while this person had the brake
  climbs: number; // reins
  dives: number; // reins
  bumps: number; // reins: bounces off roofs, chimneys and snow
  lastB: number;
  lastR: number;
}

export interface ReceiptDelivery {
  house: string;
  gift: string;
  outcome: string;
  line: string;
  touch: Touch | "missed";
  chimney: boolean;
  pts: number;
}

export interface Receipt {
  id: string;
  ts: number;
  flight: number;
  time: number; // seconds
  reason: "done" | "time";
  crew: CrewEntry[];
  deliveries: ReceiptDelivery[];
  clean: number;
  bounces: number;
  teamwork: { human: number; autopilot: number; line: string };
  score: number;
  bestStreak: number;
  pair: boolean;
  grade: { stamp: string; note: string };
  headline: string;
  crewLines: string[];
}

export interface BoardEntry { id: string; crew: string[]; clean: number; time: number; ts: number; score: number; pair: boolean }
export interface BoardView { board: BoardEntry[]; pairs: BoardEntry[]; solo: BoardEntry[] }

const memReceipts = new Map<string, Receipt>();
let board: BoardEntry[] | null = null;
let boardKey = "";
const BOARD_KEEP = 40;

const ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export function newReceiptId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

export function teamworkLine(human: number, autopilot: number): string {
  if (human <= 0) return `Autopilot held the brake all flight (${autopilot} s). Bring a friend next time.`;
  if (autopilot <= 0) return `A human held the brake for the whole flight (${human} s).`;
  return `The brake was human for ${human} s and autopilot for ${autopilot} s.`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function crewLine(st: HumanStats, tickHz: number): string {
  if (st.seat === "brake") {
    const held = Math.round(st.heldTicks / tickHz);
    if (st.presses === 0) return `${st.name} sat on the brake and never touched it. Bold.`;
    const late = st.late === 0
      ? (st.presses > 25 ? "The runners are still warm." : "Not one of them late.")
      : st.late === 1 ? "One a touch late." : `${st.late} a touch late.`;
    return `${st.name} braked ${plural(st.presses, "time")} for ${held} s. ${late}`;
  }
  const moves = st.climbs + st.dives;
  const tail = st.bumps === 0
    ? (moves > 30 ? "The reindeer would like a word." : "Not one roof touched.")
    : st.bumps === 1 ? "One roof got a visit." : `${plural(st.bumps, "roof")} got a visit.`;
  if (moves === 0) return `${st.name} held the reins perfectly still. ${tail}`;
  return `${st.name} climbed ${st.climbs} ${st.climbs === 1 ? "time" : "times"} and dived ${st.dives}. ${tail}`;
}

export function autopilotLine(seconds: number): string {
  return `Autopilot braked for ${seconds} s and asked for nothing.`;
}

/** The funniest condition line of the flight. Clean runs still get a joke. */
export function pickHeadline(ds: { line: string; outcome: string; touch: string; rattled: boolean }[]): string {
  const rank = (d: { outcome: string; touch: string; rattled: boolean }) =>
    d.outcome === "missed" ? 0 : d.touch === "thud" || d.outcome === "bumpy" ? 1 : d.rattled ? 2 : d.touch === "feather" ? 3 : 4;
  const best = [...ds].sort((a, b) => rank(a) - rank(b))[0];
  return best ? best.line : "Nothing to report. Suspicious.";
}

export function gradeFor(r: { score: number; bestStreak: number; deliveries: { outcome: string; touch: string }[] }): { stamp: string; note: string } {
  const missed = r.deliveries.filter((d) => d.outcome === "missed").length;
  const thuds = r.deliveries.filter((d) => d.touch === "thud" || d.outcome === "bumpy").length;
  if (missed === r.deliveries.length) return { stamp: "RETURN TO SENDER", note: "The gifts saw the town. The town did not see the gifts." };
  if (r.score >= 1400) {
    return r.bestStreak >= 3
      ? { stamp: "FIRST CLASS", note: "Three perfect drops. The chimneys are writing to thank you." }
      : { stamp: "FIRST CLASS", note: "Soft, quick and straight down the chimney. Show-offs." };
  }
  if (missed > 0) return { stamp: "HANDLE WITH CARE", note: "Mostly delivered. The rest is enjoying the ride." };
  if (thuds > 0) return { stamp: "HANDLE WITH CARE", note: "Everything arrived. Some of it arrived twice." };
  if (r.score >= 900) return { stamp: "SIGNED FOR", note: "Gentle enough that someone signed for it." };
  return { stamp: "SECOND CLASS", note: "Arrived intact, with no flair whatsoever." };
}

export function buildReceipt(args: {
  id: string; ts: number; flight: number; time: number; reason: "done" | "time";
  crew: CrewEntry[]; deliveries: Delivery[]; world: World; bounces: number;
  humanBrake: number; autoBrake: number;
  score?: number; bestStreak?: number; stats?: HumanStats[]; tickHz?: number;
}): Receipt {
  const human = Math.round(args.humanBrake);
  const autopilot = Math.round(args.autoBrake);
  const deliveries: ReceiptDelivery[] = args.deliveries.map((d) => ({
    house: args.world.houses[d.house].name,
    gift: d.gift,
    outcome: d.outcome ?? "missed",
    line: d.line ?? `${d.gift}: still on the sleigh`,
    touch: d.outcome === "missed" || d.outcome === null || !d.touch ? "missed" : d.touch,
    chimney: !!d.chimney,
    pts: d.pts ?? 0,
  }));
  const score = args.score ?? 0;
  const bestStreak = args.bestStreak ?? 0;
  const humanReins = args.crew.some((c) => c.seat === "reins" && c.name !== "Autopilot");
  const humanBrake = args.crew.some((c) => c.seat === "brake" && c.name !== "Autopilot");
  const pair = humanReins && humanBrake && args.humanBrake > 0 && args.humanBrake >= 0.5 * (args.humanBrake + args.autoBrake);
  const crewLines = (args.stats ?? []).map((st) => crewLine(st, args.tickHz ?? 30));
  if (autopilot > 0) crewLines.push(autopilotLine(autopilot));
  const headline = pickHeadline(args.deliveries.map((d, i) => ({
    line: deliveries[i].line, outcome: deliveries[i].outcome, touch: deliveries[i].touch,
    rattled: d.outcome === "clean" && d.rattles > 0,
  })));
  return {
    id: args.id, ts: args.ts, flight: args.flight,
    time: Math.round(args.time * 10) / 10, reason: args.reason,
    crew: args.crew, deliveries,
    clean: deliveries.filter((d) => d.outcome === "clean").length,
    bounces: args.bounces,
    teamwork: { human, autopilot, line: teamworkLine(human, autopilot) },
    score, bestStreak, pair,
    grade: gradeFor({ score, bestStreak, deliveries }),
    headline, crewLines,
  };
}

function tonightKey(now = new Date()): string {
  return `tonight-${now.toISOString().slice(0, 10)}`;
}

export const isBotCrew = (crew: string[]) => crew.some((n) => /bot/i.test(n));

/** Fill in fields that boards saved before scoring existed don't have. */
export function normalizeEntry(e: Partial<BoardEntry> & { id: string; crew: string[]; clean: number; time: number; ts: number }): BoardEntry {
  return {
    ...e,
    score: typeof e.score === "number" ? e.score : e.clean * 200,
    pair: typeof e.pair === "boolean" ? e.pair : e.crew.length >= 2 && !e.crew.includes("Autopilot"),
  };
}

export function rankBoard(entries: (Partial<BoardEntry> & { id: string; crew: string[]; clean: number; time: number; ts: number })[], keep = 10): BoardEntry[] {
  return entries
    .map(normalizeEntry)
    .filter((e) => !isBotCrew(e.crew))
    .sort((a, b) => b.score - a.score || a.time - b.time || a.ts - b.ts)
    .slice(0, keep);
}

/** The same crew whichever seat each of them had: names, case-folded and sorted. */
export function crewKey(crew: string[]): string {
  return crew.map((n) => n.trim().toLowerCase()).sort().join("|");
}

/** Keep each crew's best run only. Expects entries already ranked best first. */
export function dedupeCrews<T extends { crew: string[] }>(ranked: T[]): T[] {
  const seen = new Set<string>();
  return ranked.filter((e) => {
    const k = crewKey(e.crew);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function boardView(entries: BoardEntry[]): BoardView {
  const all = dedupeCrews(rankBoard(entries, BOARD_KEEP));
  return {
    board: all.slice(0, 10),
    pairs: all.filter((e) => e.pair).slice(0, 5),
    solo: all.filter((e) => !e.pair).slice(0, 5),
  };
}

export async function saveReceipt(r: Receipt): Promise<void> {
  memReceipts.set(r.id, r);
  if (memReceipts.size > 300) memReceipts.delete(memReceipts.keys().next().value!);
  try {
    await getStore("receipts").setJSON(r.id, r);
  } catch (err) {
    console.warn("[receipts] Blobs unavailable, receipt kept in memory only:", (err as Error).message);
  }
}

export async function loadReceipt(id: string): Promise<Receipt | null> {
  if (!/^[a-z0-9]{6,16}$/.test(id)) return null;
  const mem = memReceipts.get(id);
  if (mem) return mem;
  try {
    return ((await getStore("receipts").get(id, { type: "json" })) as Receipt | null) ?? null;
  } catch {
    return null;
  }
}

export async function getBoard(): Promise<BoardEntry[]> {
  const key = tonightKey();
  if (board && boardKey === key) return board;
  boardKey = key;
  board = [];
  try {
    const stored = (await getStore("board").get(key, { type: "json" })) as BoardEntry[] | null;
    if (Array.isArray(stored)) board = rankBoard(stored, BOARD_KEEP);
  } catch {
    /* Blobs unavailable: start an in-memory board */
  }
  return board;
}

export async function getBoardView(): Promise<BoardView> {
  return boardView(await getBoard());
}

export async function addToBoard(r: Receipt): Promise<BoardEntry[]> {
  const current = await getBoard();
  const names = r.crew.map((c) => c.name).filter((n, i, a) => a.indexOf(n) === i);
  if (isBotCrew(names)) return current; // test bots never make the board
  // One line per crew: a better run replaces their old one, a worse one changes nothing.
  board = dedupeCrews(rankBoard([...current, { id: r.id, crew: names, clean: r.clean, time: r.time, ts: r.ts, score: r.score ?? r.clean * 200, pair: !!r.pair }], BOARD_KEEP));
  try {
    await getStore("board").setJSON(boardKey, board);
  } catch {
    /* in-memory only */
  }
  return board;
}
