import type { Env } from "./types";
import { getJsonSetting, getSetting, log, setSetting } from "./db";
import { InstagramClient, type Usage } from "./instagram";
import { clock, fmtTime, MINUTE } from "./util";

export const BUDGET_STOP = 90; // oltre questa percentuale non si spende più nessuna chiamata
export const BUDGET_SOFT = 75; // oltre questa si saltano le risposte pubbliche "Inviato 📩"
const FRESH = 10 * MINUTE; // una lettura più vecchia non blocca: la chiamata successiva la aggiorna
const DEFAULT_WAIT_MINUTES = 15; // attesa quando Meta non dice quanto aspettare
const MIN_WAIT_MINUTES = 5; // mai meno: ripartire troppo presto allungherebbe il blocco di Meta

interface Reading {
  pct: number;
  at: number;
}
interface UsageState {
  app?: Reading;
  buc?: Reading;
}

export function readUsage(db: D1Database): Promise<UsageState> {
  return getJsonSetting<UsageState>(db, "usage", {});
}

// Salva l'ultimo valore visto: alcuni endpoint non mandano l'header.
async function recordUsage(db: D1Database, usage: Usage): Promise<void> {
  const state = await readUsage(db);
  const now = clock.now();
  if (usage.app !== undefined) state.app = { pct: usage.app, at: now };
  if (usage.buc !== undefined) state.buc = { pct: usage.buc, at: now };
  await setSetting(db, "usage", JSON.stringify(state));
  if (usage.regainMinutes && usage.regainMinutes > 0) {
    await pauseForRateLimit(db, usage.regainMinutes, "Meta indica un tempo di attesa nelle risposte");
  }
}

export async function usagePercent(db: D1Database): Promise<number> {
  const state = await readUsage(db);
  const now = clock.now();
  let pct = 0;
  for (const r of [state.app, state.buc]) if (r && now - r.at < FRESH) pct = Math.max(pct, r.pct);
  return pct;
}

// `minutes` è l'attesa indicata da Meta; 0 se non l'ha indicata.
export async function pauseForRateLimit(db: D1Database, minutes: number, detail: string): Promise<void> {
  const until = clock.now() + Math.max(minutes || DEFAULT_WAIT_MINUTES, MIN_WAIT_MINUTES) * MINUTE;
  const current = Number((await getSetting(db, "paused_until")) ?? 0);
  if (until <= current) return;
  await setSetting(db, "paused_until", String(until));
  await log(db, "warn", `Limite di Meta raggiunto: invii fermi fino alle ${fmtTime(until)}. ${detail}`);
}

// Da chiamare PRIMA di spendere una chiamata. Registra nel log quando inizia e
// finisce l'attesa, così un bot fermo non sembra sano.
export async function budgetGate(db: D1Database): Promise<{ ok: boolean; reason?: string }> {
  const now = clock.now();
  const until = Number((await getSetting(db, "paused_until")) ?? 0);
  let reason: string | undefined;
  if (until > now) {
    reason = `limite di Meta: attesa fino alle ${fmtTime(until)}`;
  } else {
    const pct = await usagePercent(db);
    if (pct >= BUDGET_STOP) reason = `budget API al ${pct}%: attesa finché scende sotto il ${BUDGET_STOP}%`;
  }
  const waiting = (await getSetting(db, "budget_waiting")) === "1";
  if (reason && !waiting) {
    await setSetting(db, "budget_waiting", "1");
    await log(db, "warn", `Inizio attesa: ${reason}`);
  } else if (!reason && waiting) {
    await setSetting(db, "budget_waiting", "0");
    await log(db, "info", "Fine attesa: il budget API è di nuovo disponibile");
  }
  return reason ? { ok: false, reason } : { ok: true };
}

// Il client Instagram usato dal bot: registra il consumo e controlla il budget prima di ogni chiamata.
export function instagramClient(env: Env): InstagramClient {
  return new InstagramClient(env, (u) => recordUsage(env.DB, u), () => budgetGate(env.DB));
}
