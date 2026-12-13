import type { Env, Mode, Rule, RuleInput } from "./types";
import { clock, DAY } from "./util";
import { EXAMPLE_RULE } from "./rules";

// ---------- Impostazioni ----------

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
}

// Impostazione salvata come JSON; se manca o non si legge, vale `fallback`.
export async function getJsonSetting<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  return parseJson(await getSetting(db, key), fallback);
}

export function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function deleteSetting(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
}

export async function getMode(db: D1Database): Promise<Mode> {
  const mode = await getSetting(db, "mode");
  return mode === "live" || mode === "paused" ? mode : "dry_run";
}

export async function setMode(db: D1Database, mode: Mode, reason?: string): Promise<void> {
  await setSetting(db, "mode", mode);
  if (mode === "paused" && reason) await setSetting(db, "pause_reason", reason);
  if (mode !== "paused") {
    await deleteSetting(db, "pause_reason");
    // Ripartendo si azzerano i conteggi degli errori "di fila".
    await deleteSetting(db, "unknown_errors");
    await deleteSetting(db, "gone_errors");
  }
}

// ---------- Registro attività ----------

type LogLevel = "info" | "warn" | "error";

// Testi tagliati (500 caratteri il messaggio, 2000 i dettagli tecnici) perché il registro resti leggero.
export async function log(db: D1Database, level: LogLevel, message: string, details?: unknown): Promise<void> {
  await db
    .prepare("INSERT INTO activity (at, level, message, details) VALUES (?, ?, ?, ?)")
    .bind(
      clock.now(),
      level,
      message.slice(0, 500),
      details === undefined ? null : JSON.stringify(details).slice(0, 2000)
    )
    .run();
}

export async function recentActivity(db: D1Database, limit = 40) {
  const { results } = await db
    .prepare("SELECT at, level, message FROM activity ORDER BY id DESC LIMIT ?")
    .bind(limit)
    .all<{ at: number; level: LogLevel; message: string }>();
  return results;
}

// ---------- Regole ----------

interface RuleRow {
  id: number;
  name: string;
  keywords: string;
  match_type: string;
  comments: number;
  dms: number;
  posts: string;
  message: string;
  button_title: string;
  button_url: string;
  follow_up: string;
  success_replies: string;
  fallback_replies: string;
  enabled: number;
  position: number;
}

function parseList(json: string): string[] {
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

function rowToRule(r: RuleRow): Rule {
  return {
    id: r.id,
    name: r.name,
    keywords: parseList(r.keywords),
    match_type: r.match_type === "exact" ? "exact" : "contains",
    comments: !!r.comments,
    dms: !!r.dms,
    posts: parseList(r.posts),
    message: r.message,
    button_title: r.button_title,
    button_url: r.button_url,
    follow_up: r.follow_up,
    success_replies: parseList(r.success_replies),
    fallback_replies: parseList(r.fallback_replies),
    enabled: !!r.enabled,
    position: r.position,
  };
}

export async function listRules(db: D1Database, onlyEnabled = false): Promise<Rule[]> {
  const sql = `SELECT * FROM rules ${onlyEnabled ? "WHERE enabled = 1" : ""} ORDER BY position, id`;
  const { results } = await db.prepare(sql).all<RuleRow>();
  return results.map(rowToRule);
}

export async function getRule(db: D1Database, id: number): Promise<Rule | null> {
  const row = await db.prepare("SELECT * FROM rules WHERE id = ?").bind(id).first<RuleRow>();
  return row ? rowToRule(row) : null;
}

export async function saveRule(db: D1Database, rule: RuleInput, id?: number): Promise<number> {
  const now = clock.now();
  const values = [
    rule.name,
    JSON.stringify(rule.keywords),
    rule.match_type,
    rule.comments ? 1 : 0,
    rule.dms ? 1 : 0,
    JSON.stringify(rule.posts),
    rule.message,
    rule.button_title,
    rule.button_url,
    rule.follow_up,
    JSON.stringify(rule.success_replies),
    JSON.stringify(rule.fallback_replies),
    rule.enabled ? 1 : 0,
  ];
  if (id) {
    await db
      .prepare(
        `UPDATE rules SET name = ?, keywords = ?, match_type = ?, comments = ?, dms = ?, posts = ?, message = ?,
         button_title = ?, button_url = ?, follow_up = ?, success_replies = ?, fallback_replies = ?, enabled = ?,
         updated_at = ? WHERE id = ?`
      )
      .bind(...values, now, id)
      .run();
    return id;
  }
  const max = await db.prepare("SELECT COALESCE(MAX(position), 0) AS p FROM rules").first<{ p: number }>();
  const res = await db
    .prepare(
      `INSERT INTO rules (name, keywords, match_type, comments, dms, posts, message, button_title, button_url,
       follow_up, success_replies, fallback_replies, enabled, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(...values, (max?.p ?? 0) + 1, now, now)
    .run();
  return Number(res.meta.last_row_id);
}

export async function deleteRule(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM rules WHERE id = ?").bind(id).run();
}

export async function toggleRule(db: D1Database, id: number): Promise<void> {
  await db
    .prepare("UPDATE rules SET enabled = 1 - enabled, updated_at = ? WHERE id = ?")
    .bind(clock.now(), id)
    .run();
}

// ---------- Post (cache) ----------

export interface MediaRow {
  id: string;
  permalink: string | null;
  caption: string | null;
  thumbnail_url: string | null;
  media_type: string | null;
  timestamp: string | null;
  comments_count: number | null;
}

export async function upsertMedia(db: D1Database, m: MediaRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO media (id, permalink, caption, thumbnail_url, media_type, timestamp, comments_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET permalink = excluded.permalink, caption = excluded.caption,
       thumbnail_url = excluded.thumbnail_url, media_type = excluded.media_type, timestamp = excluded.timestamp,
       comments_count = excluded.comments_count, updated_at = excluded.updated_at`
    )
    .bind(m.id, m.permalink, m.caption, m.thumbnail_url, m.media_type, m.timestamp, m.comments_count, clock.now())
    .run();
}

export async function listMedia(db: D1Database, limit = 30): Promise<MediaRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM media ORDER BY timestamp DESC LIMIT ?")
    .bind(limit)
    .all<MediaRow>();
  return results;
}

// ---------- Avvio e manutenzione ----------

let initDone = false;

// Primo avvio: salva started_at (il bot ignora tutto ciò che è più vecchio),
// parte in modalità prova e crea la regola di esempio GUIDE.
export async function ensureInit(env: Env): Promise<void> {
  if (initDone) return;
  const db = env.DB;
  if (!(await getSetting(db, "started_at"))) {
    await setSetting(db, "started_at", String(clock.now()));
    await setSetting(db, "mode", "dry_run");
    await log(db, "info", "Bot avviato: risponderà solo a commenti e messaggi da adesso in poi. Modalità iniziale: prova.");
  }
  if (!(await getSetting(db, "seeded"))) {
    const count = await db.prepare("SELECT COUNT(*) AS n FROM rules").first<{ n: number }>();
    if (!count?.n) await saveRule(db, EXAMPLE_RULE);
    await setSetting(db, "seeded", "1");
  }
  initDone = true;
}

export function resetInitCache(): void {
  initDone = false;
}

// Conservazione dati come da informativa privacy: massimo 90 giorni.
const RETENTION = 90 * DAY;
// I cooldown durano al massimo 24 ore (COMMENT_COOLDOWN in queue.ts): dopo 2 giorni non servono più.
const COOLDOWN_RETENTION = 2 * DAY;
// webhook_events è solo una traccia di debug (vedi webhook.ts): bastano due settimane.
const WEBHOOK_EVENTS_RETENTION = 14 * DAY;

export async function cleanup(db: D1Database): Promise<void> {
  const now = clock.now();
  await db.prepare("DELETE FROM activity WHERE at < ?").bind(now - RETENTION).run();
  await db.prepare("DELETE FROM jobs WHERE updated_at < ?").bind(now - RETENTION).run();
  await db.prepare("DELETE FROM cooldowns WHERE sent_at < ?").bind(now - COOLDOWN_RETENTION).run();
  await db
    .prepare("DELETE FROM webhook_events WHERE received_at < ?")
    .bind(new Date(now - WEBHOOK_EVENTS_RETENTION).toISOString())
    .run();
}
