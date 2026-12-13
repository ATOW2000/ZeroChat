import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { ensureInit, getMode, getSetting, listRules, setMode, setSetting } from "../src/db";
import { enqueueComment, enqueueMessage, processQueue } from "../src/queue";
import { pollIfDue } from "../src/poller";
import { toMs } from "../src/webhook";
import { rng, HOUR, MINUTE, DAY } from "../src/util";
import type { Env, Job, Rule } from "../src/types";
import { browser, commentEvent, dmEvent, FakeInstagram, graphError, IG_ID, json, makeCtx, makeEnv, signedRequest } from "./helpers";

let env: Env;
let fake: FakeInstagram;
const T0 = Date.parse("2026-12-12T20:00:00Z");

const nowSec = () => Math.floor(Date.now() / 1000);
const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);
const graphTime = () => new Date(Date.now()).toISOString().replace("Z", "+0000"); // formato delle date di Instagram

async function deliver(body: unknown): Promise<Response> {
  const { ctx, flush } = makeCtx();
  const res = await worker.fetch(await signedRequest(body), env, ctx);
  await flush();
  return res;
}

async function jobs(): Promise<Job[]> {
  const { results } = await env.DB.prepare("SELECT * FROM jobs ORDER BY id").all<Job>();
  return results;
}

async function activity(): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT message FROM activity ORDER BY id").all<{ message: string }>();
  return results.map((r) => r.message);
}

// Mette in coda mentre il bot è in pausa, lascia passare `wait` ms, poi torna live ed elabora la coda.
async function queueWhilePaused(enqueue: (rules: Rule[]) => Promise<unknown>, wait = 0, maxJobs?: number) {
  const rules = await listRules(env.DB, true);
  await setMode(env.DB, "paused");
  await enqueue(rules);
  advance(wait);
  await setMode(env.DB, "live");
  return processQueue(env, maxJobs);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  env = makeEnv();
  fake = new FakeInstagram();
  vi.stubGlobal("fetch", fake.fetch);
  rng.random = () => 0; // sempre la prima risposta della lista
  await ensureInit(env); // started_at = T0, regola GUIDE, modalità prova
  await setMode(env.DB, "live");
  advance(MINUTE);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("commenti", () => {
  it("DM inviato: private reply con bottone (messaggio + secondo messaggio uniti) e risposta pubblica", async () => {
    const res = await deliver(commentEvent({ id: "c1", text: "Mi mandi la GUIDE? 🔥", username: "giulia", timeSec: nowSec() }));
    expect(res.status).toBe(200);

    const sends = fake.sends();
    expect(sends).toHaveLength(2);
    expect(sends[0].path).toBe(`${IG_ID}/messages`);
    expect(sends[0].body.recipient).toEqual({ comment_id: "c1" });
    const payload = sends[0].body.message.attachment.payload;
    expect(payload.template_type).toBe("button");
    expect(payload.text).toBe("Ciao! 👋 Ecco la guida che hai chiesto:\n\nSeguici per non perderti i prossimi contenuti 😉");
    expect(payload.buttons[0]).toEqual({ type: "web_url", url: "https://example.com", title: "Scarica la guida" });
    expect(sends[1]).toMatchObject({ path: "c1/replies", body: { message: "Inviato 📩" } });

    const [job] = await jobs();
    expect(job.status).toBe("done");
  });

  it("DM bloccato: riprova come testo, poi risposta pubblica di riserva con {username} e {keyword}", async () => {
    fake.once("POST", /\/messages$/, graphError(100, "This person isn't available right now", 400, 2534014));
    fake.once("POST", /\/messages$/, graphError(100, "This person isn't available right now", 400, 2534014));
    await deliver(commentEvent({ id: "c2", text: "guide", username: "marco", timeSec: nowSec() }));

    const sends = fake.sends();
    expect(sends).toHaveLength(3);
    expect(sends[1].body.message.text.split("\n").slice(0, 2)).toEqual(["Ciao! 👋 Ecco la guida che hai chiesto:", "https://example.com"]);
    expect(sends[2].path).toBe("c2/replies");
    expect(sends[2].body.message).toBe("@marco non riesco a scriverti in privato: mandami un DM con la parola GUIDE e te la invio subito 📩");
    expect((await jobs())[0].status).toBe("done");
  });

  it("bottone rifiutato ma testo accettato: il link non si perde", async () => {
    fake.once("POST", /\/messages$/, graphError(100, "Invalid template", 400));
    await deliver(commentEvent({ id: "c3", text: "GUIDE", timeSec: nowSec() }));
    const sends = fake.sends();
    expect(sends).toHaveLength(3);
    expect(sends[1].body.message.text).toContain("https://example.com");
    expect(sends[2].path).toBe("c3/replies");
    expect(sends[2].body.message).toBe("Inviato 📩");
  });

  it("errore temporaneo: nessuna risposta pubblica, nuovo tentativo più tardi", async () => {
    fake.once("POST", /\/messages$/, graphError(2, "Service temporarily unavailable", 503));
    await deliver(commentEvent({ id: "c4", text: "GUIDE", timeSec: nowSec() }));
    expect(fake.sends()).toHaveLength(1);
    let [job] = await jobs();
    expect(job).toMatchObject({ status: "pending", attempts: 1 });

    await processQueue(env); // troppo presto: non riprova
    expect(fake.sends()).toHaveLength(1);

    advance(2 * MINUTE);
    await processQueue(env);
    expect(fake.sends().map((s) => s.path)).toEqual([`${IG_ID}/messages`, `${IG_ID}/messages`, "c4/replies"]);
    [job] = await jobs();
    expect(job.status).toBe("done");
  });

  it("dopo 3 errori temporanei il lavoro è fallito, senza risposta pubblica", async () => {
    fake.always("POST", /\/messages$/, graphError(1, "Unknown error", 500));
    await deliver(commentEvent({ id: "c5", text: "GUIDE", timeSec: nowSec() }));
    for (let i = 0; i < 3; i++) {
      advance(20 * MINUTE);
      await processQueue(env);
    }
    const [job] = await jobs();
    expect(job.status).toBe("failed");
    expect(fake.replies()).toHaveLength(0);
  });

  it("nessun doppio invio: webhook ripetuto e controllo di riserva non duplicano", async () => {
    const event = commentEvent({ id: "c6", text: "GUIDE", timeSec: nowSec() });
    await deliver(event);
    await deliver(event);
    const rules = await listRules(env.DB, true);
    const again = await enqueueComment(env, { id: "c6", text: "GUIDE", userId: "1000000000000001", eventTime: Date.now() }, rules, T0);
    expect(again).toBe("duplicate");
    await processQueue(env);
    expect(fake.dms()).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
  });

  it("cooldown: stessa persona e stessa regola al massimo una volta ogni 24 ore", async () => {
    await deliver(commentEvent({ id: "c7", text: "GUIDE", timeSec: nowSec() }));
    advance(HOUR);
    await deliver(commentEvent({ id: "c8", text: "guide di nuovo", timeSec: nowSec() }));
    expect(fake.dms()).toHaveLength(1);
    expect((await jobs())[1]).toMatchObject({ status: "skipped" });

    advance(24 * HOUR);
    await deliver(commentEvent({ id: "c9", text: "GUIDE", timeSec: nowSec() }));
    expect(fake.dms()).toHaveLength(2);
  });

  it("i propri commenti vengono ignorati", async () => {
    await deliver(commentEvent({ id: "c10", text: "GUIDE", userId: IG_ID, username: "mio.account", timeSec: nowSec() }));
    expect(await jobs()).toHaveLength(0);
    expect(fake.calls).toHaveLength(0);
  });

  it("i commenti precedenti al primo avvio vengono ignorati", async () => {
    await deliver(commentEvent({ id: "c11", text: "GUIDE", timeSec: Math.floor(T0 / 1000) - 3600 }));
    expect(await jobs()).toHaveLength(0);
  });

  it("commento più vecchio di 7 giorni: niente private reply, subito la risposta pubblica di riserva", async () => {
    await queueWhilePaused((rules) => enqueueComment(env, { id: "c12", text: "GUIDE", userId: "u12", username: "luca", eventTime: Date.now() }, rules, T0), 8 * DAY);
    expect(fake.sends().map((s) => s.path)).toEqual(["c12/replies"]);
  });
});

describe("messaggi diretti", () => {
  it("risponde con bottone e poi manda il secondo messaggio a parte", async () => {
    await deliver(dmEvent({ mid: "m1", text: "Ciao, mi mandi la guide?", timeMs: Date.now() }));
    const sends = fake.sends();
    expect(sends).toHaveLength(2);
    expect(sends[0].body.recipient).toEqual({ id: "1000000000000001" });
    expect(sends[0].body.message.attachment.payload.text).toBe("Ciao! 👋 Ecco la guida che hai chiesto:");
    expect(sends[1].body.message).toEqual({ text: "Seguici per non perderti i prossimi contenuti 😉" });
  });

  it("cooldown DM: stessa persona e stessa regola al massimo una volta ogni 10 minuti", async () => {
    await deliver(dmEvent({ mid: "m2", text: "GUIDE", timeMs: Date.now() }));
    advance(5 * MINUTE);
    await deliver(dmEvent({ mid: "m3", text: "GUIDE", timeMs: Date.now() }));
    expect(fake.sends()).toHaveLength(2);
    advance(6 * MINUTE);
    await deliver(dmEvent({ mid: "m4", text: "GUIDE", timeMs: Date.now() }));
    expect(fake.sends()).toHaveLength(4);
  });

  it("anti-loop: al massimo 3 risposte automatiche in DM alla stessa persona in un'ora", async () => {
    for (let i = 0; i < 4; i++) {
      await deliver(dmEvent({ mid: `loop-${i}`, text: "GUIDE", timeMs: Date.now() }));
      advance(11 * MINUTE);
    }
    expect(fake.sends().filter((s) => s.body.message.attachment)).toHaveLength(3);
    expect((await jobs())[3].result).toContain("anti-loop");
  });

  it("ignora l'eco dei propri messaggi e i messaggi dall'account stesso", async () => {
    await deliver(dmEvent({ mid: "m5", text: "GUIDE", timeMs: Date.now(), isEcho: true }));
    await deliver(dmEvent({ mid: "m6", text: "GUIDE", senderId: IG_ID, timeMs: Date.now() }));
    expect(await jobs()).toHaveLength(0);
  });

  it("un DM più vecchio di 24 ore non riceve risposta", async () => {
    await queueWhilePaused((rules) => enqueueMessage(env, { id: "m7", text: "GUIDE", userId: "u7", eventTime: Date.now() }, rules, T0), 25 * HOUR);
    expect(fake.sends()).toHaveLength(0);
    expect((await jobs())[0].status).toBe("skipped");
  });

  it("i DM in coda passano prima dei commenti", async () => {
    await queueWhilePaused(async (rules) => {
      await enqueueComment(env, { id: "c20", text: "GUIDE", userId: "u20", eventTime: Date.now() }, rules, T0);
      advance(1000);
      await enqueueMessage(env, { id: "m20", text: "GUIDE", userId: "u21", eventTime: Date.now() }, rules, T0);
    }, 0, 1);
    expect(fake.sends()[0].body.recipient).toEqual({ id: "u21" });
  });
});

describe("limiti e sicurezza", () => {
  it("limite di Meta: il giro si ferma subito e gli altri restano in coda", async () => {
    fake.once("POST", /\/messages$/, graphError(4, "Application request limit reached", 400));
    const result = await queueWhilePaused(async (rules) => {
      for (const id of ["r1", "r2", "r3"]) await enqueueComment(env, { id, text: "GUIDE", userId: `u-${id}`, eventTime: Date.now() }, rules, T0);
    });
    expect(result.stopped).toContain("limite");
    expect(fake.sends()).toHaveLength(1);
    expect(Number(await getSetting(env.DB, "paused_until"))).toBeGreaterThan(Date.now());
    expect((await jobs()).map((j) => j.status)).toEqual(["pending", "pending", "pending"]);
    expect((await jobs())[0].attempts).toBe(0);

    await processQueue(env); // ancora in attesa: nessuna chiamata
    expect(fake.sends()).toHaveLength(1);
  });

  it("token scaduto: bot in pausa, nessuna risposta pubblica a pioggia", async () => {
    fake.always("POST", /\/messages$/, graphError(190, "Error validating access token", 401));
    await deliver(commentEvent({ id: "c30", text: "GUIDE", timeSec: nowSec() }));
    await deliver(commentEvent({ id: "c31", text: "GUIDE", userId: "altro", timeSec: nowSec() }));
    expect(await getMode(env.DB)).toBe("paused");
    expect(await getSetting(env.DB, "pause_reason")).toContain("configurazione");
    expect(fake.replies()).toHaveLength(0);
    expect((await jobs()).every((j) => j.status === "pending")).toBe(true);
  });

  it('errore "not the thread owner": bot in pausa', async () => {
    fake.once("POST", /\/messages$/, graphError(10, "The app is not the thread owner", 400, 2018300));
    await deliver(commentEvent({ id: "c32", text: "GUIDE", timeSec: nowSec() }));
    expect(await getMode(env.DB)).toBe("paused");
  });

  it("budget oltre il 90%: nessuna chiamata, e il registro lo dice", async () => {
    await setSetting(env.DB, "usage", JSON.stringify({ app: { pct: 95, at: Date.now() } }));
    await deliver(commentEvent({ id: "c33", text: "GUIDE", timeSec: nowSec() }));
    expect(fake.calls).toHaveLength(0);
    expect((await activity()).some((m) => m.startsWith("Inizio attesa"))).toBe(true);

    advance(11 * MINUTE); // la lettura invecchia: si riprova
    await processQueue(env);
    expect(fake.sends()).toHaveLength(2);
    expect((await activity()).some((m) => m.startsWith("Fine attesa"))).toBe(true);
  });

  it("oltre il 75% salta la risposta pubblica di conferma", async () => {
    fake.once("POST", /\/messages$/, json({ recipient_id: "1", message_id: "x" }, 200, { "x-app-usage": '{"call_count":80,"total_cputime":1,"total_time":1}' }));
    await deliver(commentEvent({ id: "c34", text: "GUIDE", timeSec: nowSec() }));
    expect(fake.sends().map((s) => s.path)).toEqual([`${IG_ID}/messages`]);
    expect((await jobs())[0].result).toContain("saltata");
  });

  it("modalità prova: nessun invio, solo registro", async () => {
    await setMode(env.DB, "dry_run");
    await deliver(commentEvent({ id: "c35", text: "GUIDE", username: "sara", timeSec: nowSec() }));
    expect(fake.calls).toHaveLength(0);
    expect((await jobs())[0]).toMatchObject({ status: "done", dry: 1 });
    expect((await activity()).some((m) => m.startsWith("[Prova] DM inviato a @sara"))).toBe(true);
  });

  it("un invio interrotto mentre partiva non viene ripetuto", async () => {
    const rules = await listRules(env.DB, true);
    await enqueueComment(env, { id: "c36", text: "GUIDE", userId: "u36", eventTime: Date.now() }, rules, T0);
    await env.DB.prepare("UPDATE jobs SET status = 'processing', locked_at = ?, sending_at = ?").bind(Date.now(), Date.now()).run();
    advance(10 * MINUTE);
    await processQueue(env);
    expect(fake.sends()).toHaveLength(0);
    expect((await jobs())[0].status).toBe("failed");
  });

  it("un lavoro preso in carico ma interrotto prima dell'invio viene ritentato", async () => {
    const rules = await listRules(env.DB, true);
    await enqueueComment(env, { id: "c36b", text: "GUIDE", userId: "u36b", eventTime: Date.now() }, rules, T0);
    await env.DB.prepare("UPDATE jobs SET status = 'processing', locked_at = ?").bind(Date.now()).run();
    advance(10 * MINUTE);
    await processQueue(env);
    expect(fake.sends().map((s) => s.path)).toEqual([`${IG_ID}/messages`, "c36b/replies"]);
  });

  it("un errore del database dopo un invio riuscito non fa ripartire il DM", async () => {
    const rules = await listRules(env.DB, true);
    await enqueueComment(env, { id: "c40", text: "GUIDE", userId: "u40", eventTime: Date.now() }, rules, T0);
    const realPrepare = env.DB.prepare.bind(env.DB);
    let broken = true;
    (env.DB as any).prepare = (sql: string) => {
      if (broken && /SET stage = \?/.test(sql)) {
        broken = false;
        throw new Error("D1_ERROR simulato");
      }
      return realPrepare(sql);
    };
    await processQueue(env);
    advance(30 * MINUTE);
    await processQueue(env);
    expect(fake.dms()).toHaveLength(1);
    expect((await jobs())[0].status).toBe("failed");
  });

  it("due commenti ravvicinati della stessa persona: un solo DM anche con elaborazioni in parallelo", async () => {
    fake.delayMs = 20;
    const a = makeCtx();
    const b = makeCtx();
    await Promise.all([
      worker.fetch(await signedRequest(commentEvent({ id: "p1", text: "GUIDE", userId: "u-par", timeSec: nowSec() })), env, a.ctx),
      worker.fetch(await signedRequest(commentEvent({ id: "p2", text: "GUIDE", userId: "u-par", timeSec: nowSec() })), env, b.ctx),
    ]);
    await Promise.all([a.flush(), b.flush()]);
    await processQueue(env); // il cron del minuto dopo
    expect(fake.dms()).toHaveLength(1);
    expect(fake.replies()).toHaveLength(1);
  });

  it("errore sconosciuto: nessuna risposta pubblica; tre di fila mettono in pausa", async () => {
    fake.always("POST", /\/messages$/, graphError(100, "Invalid parameter", 400));
    for (const id of ["u1", "u2", "u3"]) {
      await deliver(commentEvent({ id: `x-${id}`, text: "GUIDE", userId: id, timeSec: nowSec() }));
    }
    expect(fake.replies()).toHaveLength(0);
    expect((await jobs()).map((j) => j.status)).toEqual(["failed", "failed", "failed"]);
    expect(await getMode(env.DB)).toBe("paused");
  });

  it("commento cancellato prima dell'invio: saltato, nessuna risposta pubblica e nessuna pausa", async () => {
    fake.always("POST", /\/messages$/, graphError(100, "Unsupported post request. Object with ID 'x' does not exist", 400, 33));
    for (const id of ["u1", "u2", "u3", "u4"]) {
      await deliver(commentEvent({ id: `del-${id}`, text: "GUIDE", userId: id, timeSec: nowSec() }));
    }
    expect(fake.dms()).toHaveLength(4); // nessun nuovo tentativo come testo: l'oggetto non c'è più
    expect(fake.replies()).toHaveLength(0);
    const all = await jobs();
    expect(all.map((j) => j.status)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
    expect(all[0].result).toContain("non esiste più");
    expect(await getMode(env.DB)).toBe("live");
    expect(await getSetting(env.DB, "unknown_errors")).toBeNull();
  });

  it("tanti oggetti spariti di fila senza invii riusciti: pausa (probabile problema di permessi)", async () => {
    fake.always("POST", /\/messages$/, graphError(100, "Object with ID 'x' does not exist, cannot be loaded due to missing permissions", 400, 33));
    for (let i = 1; i <= 10; i++) {
      await deliver(commentEvent({ id: `perm-${i}`, text: "GUIDE", userId: `p${i}`, timeSec: nowSec() }));
    }
    expect(fake.replies()).toHaveLength(0);
    expect(await getMode(env.DB)).toBe("paused");
  });

  it("commento cancellato dopo il DM: niente risposta pubblica e il risultato lo dice", async () => {
    fake.once("POST", /\/replies$/, graphError(100, "Comment has been deleted", 400));
    await deliver(commentEvent({ id: "c45", text: "GUIDE", timeSec: nowSec() }));
    expect((await jobs())[0]).toMatchObject({ status: "skipped", stage: "public_success" });
    expect((await jobs())[0].result).toContain("DM inviato");
  });

  it("ripartire da Live dopo la pausa automatica azzera il conteggio degli errori non riconosciuti", async () => {
    fake.always("POST", /\/messages$/, graphError(100, "Invalid parameter", 400));
    for (const id of ["u1", "u2", "u3"]) await deliver(commentEvent({ id: `y-${id}`, text: "GUIDE", userId: id, timeSec: nowSec() }));
    expect(await getMode(env.DB)).toBe("paused");

    const { post, login } = browser(() => env);
    await post("/mode", { mode: "live" }, await login());
    expect(await getMode(env.DB)).toBe("live");
    expect(await getSetting(env.DB, "unknown_errors")).toBeNull();
    await deliver(commentEvent({ id: "y-u4", text: "GUIDE", userId: "u4", timeSec: nowSec() }));
    expect(await getMode(env.DB)).toBe("live"); // un solo errore dopo la ripresa non basta per la pausa
  });

  it('"già risposto" dopo un esito incerto conta come DM inviato', async () => {
    fake.once("POST", /\/messages$/, graphError(2, "Service temporarily unavailable", 503));
    await deliver(commentEvent({ id: "c41", text: "GUIDE", timeSec: nowSec() }));
    fake.once("POST", /\/messages$/, graphError(100, "A reply has already been sent to this comment", 400));
    advance(2 * MINUTE);
    await processQueue(env);
    expect(fake.sends().map((s) => s.path)).toEqual([`${IG_ID}/messages`, `${IG_ID}/messages`, "c41/replies"]);
    expect((await jobs())[0].result).toContain("Inviato");
  });

  it("dopo un esito incerto, un rifiuto non provoca la risposta pubblica di riserva", async () => {
    fake.once("POST", /\/messages$/, graphError(2, "Service temporarily unavailable", 503));
    await deliver(commentEvent({ id: "c42", text: "GUIDE", timeSec: nowSec() }));
    fake.once("POST", /\/messages$/, graphError(100, "This person isn't available right now", 400, 2534014));
    fake.once("POST", /\/messages$/, graphError(100, "This person isn't available right now", 400, 2534014));
    advance(2 * MINUTE);
    await processQueue(env);
    expect(fake.replies()).toHaveLength(0);
    expect((await jobs())[0].result).toContain("incerto");
  });

  it("commento rimasto in coda oltre 9 giorni: nessuna risposta (niente raffiche dopo una pausa lunga)", async () => {
    await queueWhilePaused((rules) => enqueueComment(env, { id: "c43", text: "GUIDE", userId: "u43", eventTime: Date.now() }, rules, T0), 10 * DAY);
    expect(fake.sends()).toHaveLength(0);
    expect((await jobs())[0].status).toBe("skipped");
  });

  it("il budget si controlla prima di ogni chiamata, anche a metà lavoro", async () => {
    // Il DM parte, ma la risposta di Meta chiede 30 minuti di attesa: la risposta pubblica aspetta.
    const buc = JSON.stringify({ "1": [{ type: "instagram", call_count: 10, total_cputime: 1, total_time: 1, estimated_time_to_regain_access: 30 }] });
    fake.once("POST", /\/messages$/, json({ recipient_id: "1", message_id: "x" }, 200, { "x-business-use-case-usage": buc }));
    await deliver(commentEvent({ id: "c44", text: "GUIDE", timeSec: nowSec() }));
    expect(fake.sends().map((s) => s.path)).toEqual([`${IG_ID}/messages`]);
    expect((await jobs())[0]).toMatchObject({ status: "pending", stage: "public_success", attempts: 0 });

    advance(31 * MINUTE);
    await processQueue(env);
    expect(fake.sends().map((s) => s.path)).toEqual([`${IG_ID}/messages`, "c44/replies"]); // nessun secondo DM
  });

});

describe("webhook", () => {
  it("firma non valida: 403 e niente in coda", async () => {
    const { ctx } = makeCtx();
    const res = await worker.fetch(await signedRequest(commentEvent({ id: "c37", text: "GUIDE", timeSec: nowSec() }), "segreto-falso"), env, ctx);
    expect(res.status).toBe(403);
    expect(await jobs()).toHaveLength(0);
  });

  it("verifica del webhook (GET)", async () => {
    const { ctx } = makeCtx();
    const ok = await worker.fetch(new Request("https://bot.example.com/webhook?hub.mode=subscribe&hub.verify_token=token-verifica&hub.challenge=42"), env, ctx);
    expect(await ok.text()).toBe("42");
    const ko = await worker.fetch(new Request("https://bot.example.com/webhook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42"), env, ctx);
    expect(ko.status).toBe(403);
  });

  it("orari dei webhook: secondi per i commenti, millisecondi per i DM", () => {
    expect(toMs(1700000000)).toBe(1700000000000);
    expect(toMs(1700000000000)).toBe(1700000000000);
  });

  it("della traccia di debug si salvano solo tipo e campi, mai il corpo con i testi", async () => {
    await deliver(commentEvent({ id: "c50", text: "GUIDE segreto", username: "privata", timeSec: nowSec() }));
    const row = await env.DB.prepare("SELECT object, fields, body FROM webhook_events").first<Record<string, unknown>>();
    expect(row).toEqual({ object: "instagram", fields: "comments", body: null });
  });

  it("un corpo più grande di 1 MB viene rifiutato prima di leggerlo", async () => {
    const { ctx } = makeCtx();
    const declared = new Request("https://bot.example.com/webhook", { method: "POST", headers: { "content-length": String(2 * 1024 * 1024) }, body: "{}" });
    expect((await worker.fetch(declared, env, ctx)).status).toBe(413);
    const real = await signedRequest({ object: "instagram", padding: "x".repeat(1024 * 1024) });
    expect((await worker.fetch(real, env, ctx)).status).toBe(413);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM webhook_events").first<{ n: number }>()).toEqual({ n: 0 });
  });
});

describe("controllo di riserva", () => {
  it("recupera commenti e DM persi dal webhook, senza duplicare quelli già visti", async () => {
    fake.always("GET", /\/media\?/, json({ data: [{ id: "P1", comments_count: 2, permalink: "https://instagram.com/p/x", timestamp: "2026-12-10T10:00:00+0000" }] }));
    fake.always("GET", /^P1\/comments/, json({
      data: [
        { id: "pc1", text: "GUIDE", username: "anna", timestamp: graphTime(), from: { id: "u-anna", username: "anna" } },
        { id: "pc0", text: "GUIDE", username: "vecchio", timestamp: "2026-12-01T10:00:00+0000", from: { id: "u-old", username: "vecchio" } },
      ],
    }));
    fake.always("GET", /\/conversations\?/, json({ data: [{ id: "CONV1", updated_time: graphTime() }] }));
    fake.always("GET", /^CONV1\?/, json({
      messages: { data: [{ id: "pm1", message: "guide pls", created_time: graphTime(), from: { id: "u-dm", username: "dm" } }] },
    }));

    const queued = await pollIfDue(env, true);
    expect(queued).toBe(2); // il commento precedente all'avvio è ignorato
    await processQueue(env);
    const recipients = fake.dms().map((s) => s.body.recipient);
    expect(recipients).toContainEqual({ comment_id: "pc1" });
    expect(recipients).toContainEqual({ id: "u-dm" });

    advance(6 * MINUTE);
    const before = fake.calls.length;
    expect(await pollIfDue(env)).toBe(0); // nulla di nuovo: niente download dei commenti
    expect(fake.calls.slice(before).some((c) => c.path.startsWith("P1/comments"))).toBe(false);
  });

  it("ignora i commenti più vecchi di 3 giorni (non tornano mai in coda dopo la pulizia)", async () => {
    const oldTs = graphTime();
    advance(4 * DAY);
    const newTs = graphTime();
    fake.always("GET", /\/media\?/, json({ data: [{ id: "P2", comments_count: 2 }] }));
    fake.always("GET", /^P2\/comments/, json({
      data: [
        { id: "new1", text: "GUIDE", timestamp: newTs, from: { id: "u-new", username: "nuovo" } },
        { id: "old1", text: "GUIDE", timestamp: oldTs, from: { id: "u-old2", username: "vecchio" } },
      ],
    }));
    expect(await pollIfDue(env, true)).toBe(1);
    expect((await jobs()).map((j) => j.source_id)).toEqual(["new1"]);
  });
});
