import type { Env } from "./types";
import { ensureInit, getSetting, listRules, log } from "./db";
import { enqueueComment, enqueueMessage, processQueue, type IncomingComment, type IncomingMessage } from "./queue";
import { hmacHex } from "./crypto";
import { clock, timingSafeEqual } from "./util";

const MAX_BODY_BYTES = 1024 * 1024; // gli avvisi di Meta pesano pochi kB: 1 MB è un limite largo

// GET /webhook: il controllo di Meta quando si collega il webhook.
function verifySubscription(url: URL, env: Env): Response {
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge");
  const ok = mode === "subscribe" && challenge !== null && !!env.WEBHOOK_VERIFY_TOKEN && timingSafeEqual(token, env.WEBHOOK_VERIFY_TOKEN);
  return ok
    ? new Response(challenge, { headers: { "content-type": "text/plain; charset=utf-8" } })
    : new Response("Forbidden", { status: 403 });
}

// HMAC SHA-256 del corpo GREZZO con la chiave segreta dell'app Meta.
async function verifySignature(body: ArrayBuffer, header: string, secret: string): Promise<boolean> {
  if (!secret || !header.startsWith("sha256=")) return false;
  const expected = await hmacHex(secret, body);
  return timingSafeEqual(header.slice("sha256=".length).toLowerCase(), expected);
}

// entry.time è in secondi per i commenti e in millisecondi per i messaggi.
export function toMs(t: number): number {
  return t > 1e12 ? t : t * 1000;
}

function parseWebhook(body: any, igAccountId: string): { comments: IncomingComment[]; messages: IncomingMessage[] } {
  const comments: IncomingComment[] = [];
  const messages: IncomingMessage[] = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    if (entry?.id !== undefined && String(entry.id) !== igAccountId) continue; // solo il nostro account
    const entryTime = Number(entry.time) || 0;
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
      if (change?.field !== "comments" || !change.value) continue;
      const v = change.value;
      comments.push({
        id: String(v.id ?? ""),
        text: typeof v.text === "string" ? v.text : "",
        userId: String(v.from?.id ?? ""),
        username: v.from?.username ?? null,
        mediaId: v.media?.id ? String(v.media.id) : null,
        eventTime: toMs(entryTime),
      });
    }
    for (const ev of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const msg = ev?.message;
      if (!msg || msg.is_echo || typeof msg.text !== "string") continue; // niente eco dei nostri messaggi
      const sender = String(ev.sender?.id ?? "");
      if (!sender || sender === igAccountId) continue;
      messages.push({
        id: String(msg.mid ?? ""),
        text: msg.text,
        userId: sender,
        eventTime: toMs(Number(ev.timestamp ?? entryTime)),
      });
    }
  }
  return { comments, messages };
}

function describeFields(body: any): string | null {
  const names = new Set<string>();
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const change of Array.isArray(entry.changes) ? entry.changes : []) if (change?.field) names.add(String(change.field));
    if (Array.isArray(entry.messaging)) names.add("messaging");
  }
  return [...names].join(",") || null;
}

// POST /webhook: firma verificata -> si mette in coda e si risponde subito a Meta.
// L'invio parte in sottofondo (waitUntil); il cron ogni minuto fa da rete di sicurezza.
export async function handleWebhook(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") return verifySubscription(url, env);
  if (request.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  // Corpo troppo grande: rifiutato prima di leggerlo e di calcolare la firma.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return new Response("Payload Too Large", { status: 413 });
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY_BYTES) return new Response("Payload Too Large", { status: 413 });
  const ok = await verifySignature(raw, request.headers.get("x-hub-signature-256") ?? "", env.META_APP_SECRET);
  if (!ok) return new Response("Forbidden", { status: 403 }); // non è Meta: nessuna azione, nessuna chiamata API

  let body: any;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  await ensureInit(env);
  const db = env.DB;
  // webhook_events è una traccia di debug degli ultimi 14 giorni (la pulizia notturna cancella il resto),
  // da leggere con `wrangler d1 execute` per capire che tipo di avvisi arrivano. Si salvano solo tipo e campi:
  // il corpo resta NULL perché contiene nomi utente e testi di commenti e DM. signature_ok e has_signature
  // valgono sempre 1 (le firme sbagliate sono respinte prima) e restano solo per lo schema già installato.
  await db
    .prepare("INSERT INTO webhook_events (received_at, signature_ok, has_signature, object, fields, body) VALUES (?, 1, 1, ?, ?, NULL)")
    .bind(new Date(clock.now()).toISOString(), typeof body?.object === "string" ? body.object : null, describeFields(body))
    .run();

  const { comments, messages } = parseWebhook(body, env.IG_ACCOUNT_ID);
  if (comments.length || messages.length) {
    const rules = await listRules(db, true);
    const startedAt = Number(await getSetting(db, "started_at"));
    let queued = 0;
    for (const c of comments) if ((await enqueueComment(env, c, rules, startedAt)) === "queued") queued++;
    for (const m of messages) if ((await enqueueMessage(env, m, rules, startedAt)) === "queued") queued++;
    if (queued) {
      ctx.waitUntil(
        // Pochi lavori per avviso: il lavoro in sottofondo ha un tempo limitato. Il resto lo fa il cron.
        processQueue(env, 3).catch((err) => log(db, "error", "Errore durante l'elaborazione della coda", { error: String(err) }))
      );
    }
  }
  return new Response("EVENT_RECEIVED");
}
