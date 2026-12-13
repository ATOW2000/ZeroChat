import type { Env, Job, Rule } from "./types";
import { getMode, getRule, getSetting, log, setMode, setSetting } from "./db";
import { findRule } from "./match";
import { BudgetWaitError, buttonMessage, GraphApiError, isAlreadyReplied, type InstagramClient, type MessagePayload } from "./instagram";
import { budgetGate, BUDGET_SOFT, instagramClient, pauseForRateLimit, usagePercent } from "./budget";
import { LIMITS } from "./rules";
import { clock, DAY, fill, HOUR, MINUTE, pick, truncate } from "./util";

const COMMENT_COOLDOWN = 24 * HOUR; // stessa persona + stessa regola, dai commenti
const DM_COOLDOWN = 10 * MINUTE; // stessa persona + stessa regola, dai DM
const DM_HOURLY_CAP = 3; // anti-loop: massimo 3 risposte automatiche in DM a persona all'ora
const PRIVATE_REPLY_WINDOW = 7 * DAY - HOUR; // 7 giorni, con un'ora di margine
const FALLBACK_MAX_AGE = 9 * DAY; // oltre questa età niente risposta pubblica (evita raffiche dopo pause lunghe)
const DM_WINDOW = 24 * HOUR - 5 * MINUTE; // 24 ore, con 5 minuti di margine
const MAX_ATTEMPTS = 3;
const BACKOFF = [1 * MINUTE, 5 * MINUTE]; // attesa prima del 2° e del 3° tentativo
const STALE_LOCK = 5 * MINUTE;
const LEASE_MS = MINUTE;
const UNKNOWN_ERRORS_BEFORE_PAUSE = 3;
// Meta usa lo stesso errore (100/33) per "oggetto cancellato" e per "permessi mancanti":
// tanti oggetti spariti di fila, senza nessun invio riuscito in mezzo, indicano un problema di permessi.
const GONE_ERRORS_BEFORE_PAUSE = 10;

export interface IncomingComment {
  id: string;
  text: string;
  userId: string;
  username?: string | null;
  mediaId?: string | null;
  eventTime: number; // ms
}

export interface IncomingMessage {
  id: string;
  text: string;
  userId: string;
  eventTime: number; // ms
}

type EnqueueResult = "queued" | "duplicate" | "ignored";

// ---------- Messa in coda ----------
// Si salva SUBITO nel database, prima di provare a inviare: un riavvio non perde nessuno.
// Si salvano solo i commenti e i messaggi che corrispondono a una regola.

function isOwn(env: Env, userId: string, username?: string | null): boolean {
  return userId === env.IG_ACCOUNT_ID || (!!username && username.toLowerCase() === env.IG_USERNAME.toLowerCase());
}

export async function enqueueComment(env: Env, c: IncomingComment, rules: Rule[], startedAt: number): Promise<EnqueueResult> {
  if (!c.id || !c.userId || !c.text) return "ignored";
  if (isOwn(env, c.userId, c.username)) return "ignored";
  if (!(c.eventTime >= startedAt) || clock.now() - c.eventTime > FALLBACK_MAX_AGE) return "ignored";
  const match = findRule(rules, c.text, "comment", c.mediaId);
  if (!match) return "ignored";
  return insertJob(env.DB, "comment", c.id, match.rule.id, match.keyword, c.userId, c.username ?? null, c.mediaId ?? null, c.text, c.eventTime);
}

export async function enqueueMessage(env: Env, m: IncomingMessage, rules: Rule[], startedAt: number): Promise<EnqueueResult> {
  if (!m.id || !m.userId || !m.text) return "ignored";
  if (isOwn(env, m.userId)) return "ignored";
  if (!(m.eventTime >= startedAt)) return "ignored";
  const match = findRule(rules, m.text, "dm");
  if (!match) return "ignored";
  return insertJob(env.DB, "dm", m.id, match.rule.id, match.keyword, m.userId, null, null, m.text, m.eventTime);
}

async function insertJob(
  db: D1Database,
  kind: "comment" | "dm",
  sourceId: string,
  ruleId: number,
  keyword: string,
  userId: string,
  username: string | null,
  mediaId: string | null,
  text: string,
  eventTime: number
): Promise<EnqueueResult> {
  const now = clock.now();
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO jobs (kind, source_id, rule_id, keyword, user_id, username, media_id, text, event_time,
       stage, status, attempts, next_attempt_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 'pending', 0, ?, ?, ?)`
    )
    // Il testo serve solo alla dashboard e al registro: 1000 caratteri bastano.
    .bind(kind, sourceId, ruleId, keyword, userId, username, mediaId, truncate(text, 1000), eventTime, now, now, now)
    .run();
  return res.meta.changes ? "queued" : "duplicate";
}

// ---------- Turno di elaborazione (uno alla volta) ----------
// Webhook e cron possono partire insieme: un "lease" atomico nel database fa sì che
// lavori una sola elaborazione per volta. Così cooldown e anti-loop non si possono scavalcare.

async function acquireLease(db: D1Database): Promise<number | null> {
  const now = clock.now();
  const until = now + LEASE_MS;
  await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('queue_lease', '0')").run();
  const res = await db
    .prepare("UPDATE settings SET value = ? WHERE key = 'queue_lease' AND CAST(value AS INTEGER) < ?")
    .bind(String(until), now)
    .run();
  return res.meta.changes === 1 ? until : null;
}

async function renewLease(db: D1Database, current: number): Promise<number | null> {
  const next = clock.now() + LEASE_MS;
  const res = await db
    .prepare("UPDATE settings SET value = ? WHERE key = 'queue_lease' AND value = ?")
    .bind(String(next), String(current))
    .run();
  return res.meta.changes === 1 ? next : null;
}

async function releaseLease(db: D1Database, current: number): Promise<void> {
  await db.prepare("UPDATE settings SET value = '0' WHERE key = 'queue_lease' AND value = ?").bind(String(current)).run();
}

// ---------- Elaborazione ----------

interface ProcessResult {
  processed: number;
  stopped?: string;
}

export async function processQueue(env: Env, maxJobs = 10): Promise<ProcessResult> {
  const db = env.DB;
  if ((await getMode(db)) === "paused") return { processed: 0, stopped: "bot in pausa" };
  let lease = await acquireLease(db);
  if (!lease) return { processed: 0, stopped: "un'altra elaborazione è già in corso" };

  try {
    await recoverStale(db);
    const client = instagramClient(env);
    let processed = 0;
    while (processed < maxJobs) {
      const mode = await getMode(db); // riletta a ogni lavoro: la pausa dalla dashboard è immediata
      if (mode === "paused") return { processed, stopped: "bot in pausa" };
      const dry = mode === "dry_run";
      if (!dry) {
        const gate = await budgetGate(db); // prima di prendere un lavoro, non dopo
        if (!gate.ok) return { processed, stopped: gate.reason };
      }
      const job = await claimNext(db);
      if (!job) break;
      processed++;
      const stop = await runSafely(env, client, job, dry);
      if (stop) return { processed, stopped: stop };
      const renewed = await renewLease(db, lease);
      if (!renewed) return { processed, stopped: "turno di elaborazione scaduto" };
      lease = renewed;
    }
    return { processed };
  } finally {
    await releaseLease(db, lease).catch(() => {});
  }
}

// Presa in carico atomica: sceglie e "prenota" il prossimo lavoro in una sola istruzione.
// I DM scadono dopo 24 ore, le risposte ai commenti dopo 7 giorni: prima i DM.
async function claimNext(db: D1Database): Promise<Job | null> {
  const now = clock.now();
  return db
    .prepare(
      `UPDATE jobs SET status = 'processing', locked_at = ?, sending_at = NULL, updated_at = ?
       WHERE id = (SELECT id FROM jobs WHERE status = 'pending' AND next_attempt_at <= ?
                   ORDER BY CASE kind WHEN 'dm' THEN 0 ELSE 1 END, created_at, id LIMIT 1)
       AND status = 'pending' RETURNING *`
    )
    .bind(now, now, now)
    .first<Job>();
}

// Lavori rimasti "in elaborazione" dopo un'interruzione:
// - se l'invio non era ancora partito si riprovano;
// - se era partito non si riprovano: meglio perderne uno che mandarlo due volte.
async function recoverStale(db: D1Database): Promise<void> {
  const now = clock.now();
  await db
    .prepare("UPDATE jobs SET status = 'pending', locked_at = NULL, updated_at = ? WHERE status = 'processing' AND locked_at < ? AND sending_at IS NULL")
    .bind(now, now - STALE_LOCK)
    .run();
  const res = await db
    .prepare(
      `UPDATE jobs SET status = 'failed', result = 'Interrotto durante l''invio: non ritentato per evitare doppioni',
       locked_at = NULL, sending_at = NULL, updated_at = ? WHERE status = 'processing' AND locked_at < ? AND sending_at IS NOT NULL`
    )
    .bind(now, now - STALE_LOCK)
    .run();
  if (res.meta.changes) await log(db, "warn", `${res.meta.changes} invii interrotti segnati come falliti (nessun nuovo tentativo, per evitare doppioni)`);
}

interface RunContext {
  sent: boolean; // almeno un invio riuscito in questo giro
}

async function runSafely(env: Env, client: InstagramClient, job: Job, dry: boolean): Promise<string | undefined> {
  const db = env.DB;
  const ctx: RunContext = { sent: false };
  try {
    await runJob(env, client, job, dry, ctx);
    return undefined;
  } catch (e) {
    if (e instanceof BudgetWaitError) {
      await releaseUntouched(db, job);
      return e.message;
    }
    if (e instanceof GraphApiError) return handleApiError(env, job, e);
    // Errore interno (per esempio il database): se qualcosa era già partito non si riprova.
    if (ctx.sent) {
      await finish(db, job, "failed", `Errore interno dopo un invio riuscito: non ritentato per evitare doppioni (${(e as Error).message})`, dry).catch(() => {});
    } else {
      await releaseWithRetry(db, job, `Errore interno: ${(e as Error).message}`).catch(() => {});
    }
    await bestEffort(log(db, "error", `Errore interno su ${job.kind === "dm" ? "DM" : "commento"} ${job.source_id}`, { error: String(e) }));
    return undefined;
  }
}

async function finish(db: D1Database, job: Job, status: Job["status"], result: string, dry: boolean): Promise<void> {
  await db
    .prepare("UPDATE jobs SET status = ?, result = ?, dry = ?, locked_at = NULL, sending_at = NULL, updated_at = ? WHERE id = ?")
    .bind(status, result, dry ? 1 : 0, clock.now(), job.id)
    .run();
}

// Salva la fase raggiunta SUBITO dopo un invio riuscito: un nuovo tentativo riparte da qui.
async function setStage(db: D1Database, job: Job, stage: Job["stage"]): Promise<void> {
  job.stage = stage;
  await db.prepare("UPDATE jobs SET stage = ?, sending_at = NULL, updated_at = ? WHERE id = ?").bind(stage, clock.now(), job.id).run();
}

async function markSending(db: D1Database, job: Job): Promise<void> {
  await db.prepare("UPDATE jobs SET sending_at = ? WHERE id = ?").bind(clock.now(), job.id).run();
}

// Errore temporaneo: si libera il lavoro e si riprova più tardi (massimo 3 tentativi).
async function releaseWithRetry(db: D1Database, job: Job, reason: string): Promise<void> {
  const attempts = job.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await db
      .prepare("UPDATE jobs SET status = 'failed', attempts = ?, result = ?, locked_at = NULL, sending_at = NULL, updated_at = ? WHERE id = ?")
      .bind(attempts, `Fallito dopo ${attempts} tentativi: ${reason}`, clock.now(), job.id)
      .run();
    await log(db, "error", `Invio fallito dopo ${attempts} tentativi (${job.kind === "dm" ? "DM" : "commento"} di ${who(job)}): ${reason}`);
    return;
  }
  const delay = BACKOFF[attempts - 1] ?? BACKOFF[BACKOFF.length - 1];
  await db
    .prepare(
      "UPDATE jobs SET status = 'pending', attempts = ?, next_attempt_at = ?, result = ?, locked_at = NULL, sending_at = NULL, updated_at = ? WHERE id = ?"
    )
    .bind(attempts, clock.now() + delay, `Nuovo tentativo tra ${Math.round(delay / MINUTE)} min: ${reason}`, clock.now(), job.id)
    .run();
}

// Si libera il lavoro senza contare un tentativo (limite di Meta, budget, bot in pausa).
async function releaseUntouched(db: D1Database, job: Job): Promise<void> {
  await db
    .prepare("UPDATE jobs SET status = 'pending', locked_at = NULL, sending_at = NULL, updated_at = ? WHERE id = ?")
    .bind(clock.now(), job.id)
    .run();
}

async function handleApiError(env: Env, job: Job, e: GraphApiError): Promise<string | undefined> {
  const db = env.DB;
  const detail = `codice ${e.code ?? e.status}${e.subcode ? "/" + e.subcode : ""}: ${e.message}`;
  switch (e.cls) {
    case "rate_limit":
      // Fermare SUBITO tutto il giro: ogni altro tentativo allungherebbe l'attesa.
      await releaseUntouched(db, job);
      await pauseForRateLimit(db, e.regainMinutes, detail);
      return "limite di Meta raggiunto";
    case "config":
      // Mai risposte pubbliche a pioggia: il bot si ferma e lo segnala in dashboard.
      await releaseUntouched(db, job);
      await pauseForConfig(db, detail);
      return "problema di configurazione";
    case "temporary":
      await releaseWithRetry(db, job, `errore temporaneo (${detail})`);
      return undefined;
    case "recipient":
      await finish(db, job, "failed", `Instagram ha rifiutato (${detail})`, false);
      await log(db, "warn", `Instagram ha rifiutato un invio per ${who(job)}: ${detail}`);
      return undefined;
    case "gone": {
      // Commento o messaggio sparito nel frattempo (per esempio cancellato): niente da fare.
      // Non conta come errore non riconosciuto, così chi cancella i propri commenti non può mettere in pausa il bot.
      const result =
        job.stage === "public_success"
          ? `DM inviato; il commento non esiste più: nessuna risposta pubblica (${detail})`
          : `Il commento o il messaggio non esiste più: saltato, nessuna risposta pubblica (${detail})`;
      await finish(db, job, "skipped", result, false);
      await log(db, "warn", `Saltato: il commento o il messaggio di ${who(job)} non esiste più (${detail})`);
      const goneStreak = Number((await getSetting(db, "gone_errors")) ?? 0) + 1;
      await setSetting(db, "gone_errors", String(goneStreak));
      if (goneStreak >= GONE_ERRORS_BEFORE_PAUSE) {
        await pauseForConfig(db, `${goneStreak} commenti o messaggi "spariti" di fila: forse mancano dei permessi. L'ultimo: ${detail}`);
        return "troppi oggetti spariti di fila";
      }
      return undefined;
    }
    case "unknown": {
      // Errore non riconosciuto: quel lavoro fallisce, nessuna risposta pubblica.
      await finish(db, job, "failed", `Errore non riconosciuto (${detail}): nessuna risposta pubblica inviata`, false);
      const streak = Number((await getSetting(db, "unknown_errors")) ?? 0) + 1;
      await setSetting(db, "unknown_errors", String(streak));
      await log(db, "warn", `Errore non riconosciuto per ${who(job)}: ${detail}`);
      if (streak >= UNKNOWN_ERRORS_BEFORE_PAUSE) {
        await pauseForConfig(db, `${streak} errori non riconosciuti di fila, l'ultimo: ${detail}`);
        return "troppi errori non riconosciuti";
      }
      return undefined;
    }
  }
}

async function pauseForConfig(db: D1Database, detail: string): Promise<void> {
  await setMode(db, "paused", `Problema di configurazione (${detail}). Controlla token e permessi, poi riattiva il bot.`);
  await log(db, "error", `Bot messo in pausa: ${detail}`);
}

async function noteSuccess(db: D1Database): Promise<void> {
  if ((await getSetting(db, "unknown_errors")) !== "0") await setSetting(db, "unknown_errors", "0");
  if ((await getSetting(db, "gone_errors")) !== "0") await setSetting(db, "gone_errors", "0");
}

// Scritture secondarie (registro, cooldown) dopo un invio: un loro errore non deve far ripetere l'invio.
async function bestEffort(p: Promise<unknown>): Promise<void> {
  try {
    await p;
  } catch {
    /* ignorato */
  }
}

function who(job: Job): string {
  return job.username ? `@${job.username}` : `utente ${job.user_id}`;
}

// ---------- Cooldown ----------

async function inCooldown(db: D1Database, job: Job, ruleId: number, channel: "comment" | "dm", dry: boolean, windowMs: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT sent_at FROM cooldowns WHERE user_id = ? AND rule_id = ? AND channel = ? AND dry = ?")
    .bind(job.user_id, ruleId, channel, dry ? 1 : 0)
    .first<{ sent_at: number }>();
  return !!row && clock.now() - row.sent_at < windowMs;
}

async function setCooldown(db: D1Database, job: Job, ruleId: number, channel: "comment" | "dm", dry: boolean): Promise<void> {
  await db
    .prepare(
      `INSERT INTO cooldowns (user_id, rule_id, channel, dry, sent_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, rule_id, channel, dry) DO UPDATE SET sent_at = excluded.sent_at`
    )
    .bind(job.user_id, ruleId, channel, dry ? 1 : 0, clock.now())
    .run();
}

async function dmRepliesLastHour(db: D1Database, job: Job, dry: boolean): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'dm' AND user_id = ? AND status = 'done' AND dry = ? AND updated_at > ?")
    .bind(job.user_id, dry ? 1 : 0, clock.now() - HOUR)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// ---------- Invio ----------

// Per i commenti messaggio e secondo messaggio diventano UN solo DM (una sola private reply).
export function commentDmText(rule: Rule, vars: { username?: string | null; keyword?: string | null }): string {
  const main = fill(rule.message, vars);
  return rule.follow_up ? `${main}\n\n${fill(rule.follow_up, vars)}` : main;
}

// Se il bottone viene rifiutato: testo semplice con il link su una riga a sé dopo la prima.
function withLinkAfterFirstLine(text: string, url: string): string {
  const [first, ...rest] = text.split("\n");
  return [first, url, ...rest].join("\n");
}

type SendOutcome = "sent" | "sent_text" | "recipient";

async function sendWithFallback(
  rule: Rule,
  text: string,
  privateReply: boolean,
  send: (m: MessagePayload) => Promise<unknown>
): Promise<SendOutcome> {
  const hasButton = !!(rule.button_title && rule.button_url);
  if (hasButton) {
    try {
      await send(buttonMessage(truncate(text, LIMITS.message), rule.button_title, rule.button_url));
      return "sent";
    } catch (e) {
      if (!(e instanceof GraphApiError)) throw e;
      if (privateReply && isAlreadyReplied(e)) return "sent";
      if (e.cls !== "recipient" && e.cls !== "unknown") throw e;
      // Bottone rifiutato: si riprova come testo, il link non si perde mai.
    }
  }
  try {
    await send({ text: hasButton ? withLinkAfterFirstLine(text, rule.button_url) : text });
    return hasButton ? "sent_text" : "sent";
  } catch (e) {
    if (e instanceof GraphApiError && privateReply && isAlreadyReplied(e)) return "sent";
    if (e instanceof GraphApiError && e.cls === "recipient") return "recipient";
    throw e;
  }
}

async function runJob(env: Env, client: InstagramClient, job: Job, dry: boolean, ctx: RunContext): Promise<void> {
  const rule = job.rule_id ? await getRule(env.DB, job.rule_id) : null;
  if (!rule || !rule.enabled) {
    await finish(env.DB, job, "skipped", "Regola eliminata o disattivata", dry);
    return;
  }
  if (job.kind === "comment") await runComment(env, client, job, rule, dry, ctx);
  else await runDm(env, client, job, rule, dry, ctx);
}

async function runComment(env: Env, client: InstagramClient, job: Job, rule: Rule, dry: boolean, ctx: RunContext): Promise<void> {
  const db = env.DB;
  const vars = { username: job.username, keyword: job.keyword };
  const tag = dry ? "[Prova] " : "";

  if (job.stage === "new") {
    if (!rule.comments) return finish(db, job, "skipped", "La regola non risponde più ai commenti", dry);
    if (await inCooldown(db, job, rule.id, "comment", dry, COMMENT_COOLDOWN))
      return finish(db, job, "skipped", `Stessa persona e stessa regola nelle ultime ${COMMENT_COOLDOWN / HOUR} ore`, dry);

    const age = clock.now() - job.event_time;
    if (age > FALLBACK_MAX_AGE) return finish(db, job, "skipped", "Commento troppo vecchio: nessuna risposta", dry);
    if (age > PRIVATE_REPLY_WINDOW) {
      await setStage(db, job, "public_fallback"); // oltre 7 giorni la private reply non è più possibile
    } else {
      const text = commentDmText(rule, vars);
      let outcome: SendOutcome = "sent";
      if (!dry) {
        await markSending(db, job);
        outcome = await sendWithFallback(rule, text, true, (m) => client.sendPrivateReply(job.source_id, m));
      }
      if (outcome === "recipient") {
        // Dopo un tentativo dall'esito incerto (rete, errore 5xx) il primo DM potrebbe essere arrivato:
        // meglio nessuna risposta pubblica che un "non riesco a scriverti" sbagliato.
        if (job.attempts > 0) {
          await bestEffort(setCooldown(db, job, rule.id, "comment", dry));
          return finish(db, job, "done", "Esito del primo tentativo incerto: nessuna risposta pubblica", dry);
        }
        await setStage(db, job, "public_fallback");
        await bestEffort(setCooldown(db, job, rule.id, "comment", dry));
        await bestEffort(log(db, "warn", `Non posso scrivere in DM a ${who(job)}: passo alla risposta pubblica`));
      } else {
        ctx.sent = !dry;
        await setStage(db, job, "public_success");
        await bestEffort(setCooldown(db, job, rule.id, "comment", dry));
        await bestEffort(noteSuccess(db));
        await bestEffort(
          log(db, "info", `${tag}DM inviato a ${who(job)} per il commento "${truncate(job.text ?? "", 60)}" (regola "${rule.name}")${outcome === "sent_text" ? ", come testo semplice" : ""}`)
        );
      }
    }
  }

  if (job.stage === "public_success") {
    const reply = pick(rule.success_replies);
    if (!reply) return finish(db, job, "done", "DM inviato", dry);
    if (!dry && (await usagePercent(db)) >= BUDGET_SOFT) {
      await bestEffort(log(db, "warn", `Risposta pubblica saltata per risparmiare budget API (oltre il ${BUDGET_SOFT}%)`));
      return finish(db, job, "done", "DM inviato; risposta pubblica saltata per risparmiare budget", dry);
    }
    const text = fill(reply, vars);
    if (!dry) {
      await markSending(db, job);
      await client.replyToComment(job.source_id, text);
      ctx.sent = true;
    }
    await finish(db, job, "done", `DM inviato + risposta pubblica "${truncate(text, 60)}"`, dry);
    await bestEffort(log(db, "info", `${tag}Risposta pubblica a ${who(job)}: "${truncate(text, 80)}"`));
    return;
  }

  if (job.stage === "public_fallback") {
    const reply = pick(rule.fallback_replies);
    if (!reply) return finish(db, job, "done", "DM non consegnabile e nessuna risposta pubblica di riserva configurata", dry);
    const text = fill(reply, vars);
    if (!dry) {
      await markSending(db, job);
      await client.replyToComment(job.source_id, text);
      ctx.sent = true;
    }
    await finish(db, job, "done", `DM non consegnabile; risposta pubblica "${truncate(text, 60)}"`, dry);
    await bestEffort(setCooldown(db, job, rule.id, "comment", dry));
    await bestEffort(log(db, "info", `${tag}Risposta pubblica di riserva a ${who(job)}: "${truncate(text, 80)}"`));
    return;
  }

  return finish(db, job, "failed", `Fase sconosciuta: ${job.stage}`, dry);
}

async function runDm(env: Env, client: InstagramClient, job: Job, rule: Rule, dry: boolean, ctx: RunContext): Promise<void> {
  const db = env.DB;
  const vars = { username: job.username, keyword: job.keyword };
  const tag = dry ? "[Prova] " : "";

  if (job.stage === "new") {
    if (!rule.dms) return finish(db, job, "skipped", "La regola non risponde più ai DM", dry);
    if (clock.now() - job.event_time > DM_WINDOW)
      return finish(db, job, "skipped", "Messaggio più vecchio di 24 ore: Instagram non permette più di rispondere", dry);
    if (await inCooldown(db, job, rule.id, "dm", dry, DM_COOLDOWN))
      return finish(db, job, "skipped", `Stessa persona e stessa regola negli ultimi ${DM_COOLDOWN / MINUTE} minuti`, dry);
    if ((await dmRepliesLastHour(db, job, dry)) >= DM_HOURLY_CAP) {
      await bestEffort(log(db, "warn", `Protezione anti-loop: già ${DM_HOURLY_CAP} risposte automatiche a ${who(job)} nell'ultima ora`));
      return finish(db, job, "skipped", "Troppe risposte automatiche a questa persona nell'ultima ora (anti-loop)", dry);
    }
    const text = fill(rule.message, vars);
    let outcome: SendOutcome = "sent";
    if (!dry) {
      await markSending(db, job);
      outcome = await sendWithFallback(rule, text, false, (m) => client.sendDm(job.user_id, m));
    }
    if (outcome === "recipient") {
      await bestEffort(log(db, "warn", `Instagram non permette di rispondere in DM a ${who(job)}`));
      return finish(db, job, "failed", "Instagram non permette di scrivere a questa persona", dry);
    }
    ctx.sent = !dry;
    if (!rule.follow_up) {
      await finish(db, job, "done", "Risposta inviata", dry);
    } else {
      await setStage(db, job, "dm_followup");
    }
    await bestEffort(setCooldown(db, job, rule.id, "dm", dry));
    await bestEffort(noteSuccess(db));
    await bestEffort(
      log(db, "info", `${tag}Risposta in DM a ${who(job)} per "${truncate(job.text ?? "", 60)}" (regola "${rule.name}")${outcome === "sent_text" ? ", come testo semplice" : ""}`)
    );
    if (!rule.follow_up) return;
  }

  if (job.stage === "dm_followup") {
    const text = fill(rule.follow_up, vars);
    if (!dry) {
      await markSending(db, job);
      try {
        await client.sendDm(job.user_id, { text });
        ctx.sent = true;
      } catch (e) {
        if (e instanceof GraphApiError && e.cls === "recipient")
          return finish(db, job, "done", "Risposta inviata; secondo messaggio rifiutato", dry);
        throw e;
      }
    }
    await finish(db, job, "done", "Risposta e secondo messaggio inviati", dry);
    await bestEffort(log(db, "info", `${tag}Secondo messaggio inviato a ${who(job)}`));
    return;
  }

  return finish(db, job, "failed", `Fase sconosciuta: ${job.stage}`, dry);
}
