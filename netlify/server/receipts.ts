// Landing receipts and tonight's board, persisted with Netlify Blobs.
// Every Blobs call is wrapped so the game keeps working when Blobs isn't
// available (for example in offline local dev): an in-memory copy is kept too.

import { getStore } from "@netlify/blobs";
import type { Delivery, World } from "./sim.ts";

export interface CrewEntry { name: string; seat: "reins" | "brake" }

export interface Receipt {
  id: string;
  ts: number;
  flight: number;
  time: number; // seconds
  reason: "done" | "time";
  crew: CrewEntry[];
  deliveries: { house: string; gift: string; outcome: string; line: string }[];
  clean: number;
  bounces: number;
  teamwork: { human: number; autopilot: number; line: string };
}

export interface BoardEntry { id: string; crew: string[]; clean: number; time: number; ts: number }

const memReceipts = new Map<string, Receipt>();
let board: BoardEntry[] | null = null;
let boardKey = "";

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

export function buildReceipt(args: {
  id: string; ts: number; flight: number; time: number; reason: "done" | "time";
  crew: CrewEntry[]; deliveries: Delivery[]; world: World; bounces: number;
  humanBrake: number; autoBrake: number;
}): Receipt {
  const human = Math.round(args.humanBrake);
  const autopilot = Math.round(args.autoBrake);
  const deliveries = args.deliveries.map((d) => ({
    house: args.world.houses[d.house].name,
    gift: d.gift,
    outcome: d.outcome ?? "missed",
    line: d.line ?? `${d.gift}: still on the sleigh`,
  }));
  return {
    id: args.id, ts: args.ts, flight: args.flight,
    time: Math.round(args.time * 10) / 10, reason: args.reason,
    crew: args.crew, deliveries,
    clean: deliveries.filter((d) => d.outcome === "clean").length,
    bounces: args.bounces,
    teamwork: { human, autopilot, line: teamworkLine(human, autopilot) },
  };
}

function tonightKey(now = new Date()): string {
  return `tonight-${now.toISOString().slice(0, 10)}`;
}

export function rankBoard(entries: BoardEntry[]): BoardEntry[] {
  return [...entries]
    .sort((a, b) => b.clean - a.clean || a.time - b.time || a.ts - b.ts)
    .slice(0, 10);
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
    if (Array.isArray(stored)) board = rankBoard(stored);
  } catch {
    /* Blobs unavailable: start an in-memory board */
  }
  return board;
}

export async function addToBoard(r: Receipt): Promise<BoardEntry[]> {
  const current = await getBoard();
  const names = r.crew.map((c) => c.name).filter((n, i, a) => a.indexOf(n) === i);
  board = rankBoard([...current, { id: r.id, crew: names, clean: r.clean, time: r.time, ts: r.ts }]);
  try {
    await getStore("board").setJSON(boardKey, board);
  } catch {
    /* in-memory only */
  }
  return board;
}
