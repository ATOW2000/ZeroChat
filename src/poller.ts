import type { Env, Rule } from "./types";
import { getMode, getSetting, listRules, log, setMode, setSetting, upsertMedia, type MediaRow } from "./db";
import { enqueueComment, enqueueMessage } from "./queue";
import { budgetGate, instagramClient, pauseForRateLimit } from "./budget";
import { BudgetWaitError, GraphApiError, type GraphMedia, type InstagramClient } from "./instagram";
import { clock, DAY, MINUTE, parseGraphTime } from "./util";

export const POLL_EVERY = 5 * MINUTE;
// Il controllo di riserva guarda solo commenti recenti: quelli vecchi (già gestiti e poi
// cancellati dopo 90 giorni) non devono mai tornare in coda.
const POLL_MAX_AGE = 3 * DAY;

// Controllo di riserva ogni 5 minuti: recupera commenti e DM che il webhook avesse perso.
// Leggero apposta: guarda solo i 25 post più recenti e scarica i commenti
// solo dove il numero è cambiato. I post più vecchi restano coperti dal webhook.
export async function pollIfDue(env: Env, force = false): Promise<number> {
  const db = env.DB;
  const now = clock.now();
  const last = Number((await getSetting(db, "last_poll_at")) ?? 0);
  if (!force && now - last < POLL_EVERY - 5000) return 0; // 5 secondi di margine: il cron può partire un po' prima
  if ((await getMode(db)) === "paused") return 0;
  if (!(await budgetGate(db)).ok) return 0;
  await setSetting(db, "last_poll_at", String(now));

  const client = instagramClient(env);
  const rules = await listRules(db, true);
  const startedAt = Number(await getSetting(db, "started_at"));
  let queued = 0;
  try {
    queued += await pollComments(env, client, rules, startedAt);
    queued += await pollMessages(env, client, rules, startedAt);
  } catch (e) {
    if (e instanceof BudgetWaitError) return queued; // budget esaurito: si riprova al prossimo giro
    if (!(e instanceof GraphApiError)) throw e;
    if (e.cls === "rate_limit") await pauseForRateLimit(db, e.regainMinutes, e.message);
    else if (e.cls === "config") {
      await setMode(db, "paused", `Problema di configurazione durante il controllo di riserva (codice ${e.code ?? e.status}): ${e.message}`);
      await log(db, "error", `Bot messo in pausa: ${e.message}`);
    } else await log(db, "warn", `Controllo di riserva interrotto: ${e.message}`);
  }
  if (queued) await log(db, "info", `Controllo di riserva: ${queued} nuovi commenti o messaggi da gestire`);
  return queued;
}

function mediaRow(m: GraphMedia): MediaRow {
  return {
    id: m.id,
    permalink: m.permalink ?? null,
    caption: m.caption ? m.caption.slice(0, 300) : null, // basta per l'anteprima nel modulo delle regole
    thumbnail_url: m.thumbnail_url ?? m.media_url ?? null,
    media_type: m.media_type ?? null,
    timestamp: m.timestamp ?? null,
    comments_count: m.comments_count ?? 0,
  };
}

// Ultimo numero di commenti visto per un post: null se mai letto, nessuna riga se il post è nuovo.
function cachedMedia(db: D1Database, id: string) {
  return db.prepare("SELECT comments_count FROM media WHERE id = ?").bind(id).first<{ comments_count: number | null }>();
}

async function pollComments(env: Env, client: InstagramClient, rules: Rule[], startedAt: number): Promise<number> {
  if (!rules.some((r) => r.comments)) return 0;
  const db = env.DB;
  const res = await client.listMedia(25);
  let queued = 0;
  for (const m of res.data ?? []) {
    const cached = await cachedMedia(db, m.id);
    const count = m.comments_count ?? 0;
    const changed = cached ? cached.comments_count !== count : count > 0;
    if (changed && count > 0) {
      const comments = await client.listComments(m.id, 50);
      for (const c of comments.data ?? []) {
        const t = parseGraphTime(c.timestamp);
        if (!(t >= startedAt) || clock.now() - t > POLL_MAX_AGE) continue;
        const result = await enqueueComment(
          env,
          { id: c.id, text: c.text ?? "", userId: c.from?.id ?? "", username: c.username ?? c.from?.username ?? null, mediaId: m.id, eventTime: t },
          rules,
          startedAt
        );
        if (result === "queued") queued++;
      }
    }
    await upsertMedia(db, mediaRow(m)); // aggiornato solo dopo aver letto i commenti
  }
  return queued;
}

async function pollMessages(env: Env, client: InstagramClient, rules: Rule[], startedAt: number): Promise<number> {
  if (!rules.some((r) => r.dms)) return 0;
  const db = env.DB;
  const res = await client.listConversations(10);
  let queued = 0;
  for (const conv of res.data ?? []) {
    const cached = await db.prepare("SELECT updated_time FROM conversations WHERE id = ?").bind(conv.id).first<{ updated_time: string }>();
    if (cached?.updated_time === conv.updated_time) continue;
    if (parseGraphTime(conv.updated_time) >= startedAt) {
      const detail = await client.conversationMessages(conv.id, 5);
      for (const msg of detail.messages?.data ?? []) {
        const from = msg.from?.id ?? "";
        const t = parseGraphTime(msg.created_time);
        if (!from || from === env.IG_ACCOUNT_ID || !msg.message || !(t >= startedAt)) continue;
        const result = await enqueueMessage(env, { id: msg.id, text: msg.message, userId: from, eventTime: t }, rules, startedAt);
        if (result === "queued") queued++;
      }
    }
    await db
      .prepare("INSERT INTO conversations (id, updated_time) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET updated_time = excluded.updated_time")
      .bind(conv.id, conv.updated_time)
      .run();
  }
  return queued;
}

// Usato dalla dashboard per aggiornare l'elenco dei post da scegliere nelle regole.
export async function refreshMedia(env: Env): Promise<number> {
  const res = await instagramClient(env).listMedia(30);
  for (const m of res.data ?? []) {
    const cached = await cachedMedia(env.DB, m.id);
    // Non tocca il conteggio commenti: altrimenti il polling perderebbe commenti nuovi.
    // Per i post mai visti resta vuoto, così il prossimo controllo li legge.
    const row = mediaRow(m);
    row.comments_count = cached ? cached.comments_count : null;
    await upsertMedia(env.DB, row);
  }
  return res.data?.length ?? 0;
}
