// Strumenti per i test offline: database D1 in memoria (node:sqlite) e un finto Instagram.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index";
import type { Env } from "../src/types";
import { hmacHex } from "../src/crypto";
import { resetInitCache } from "../src/db";

export const IG_ID = "17841400000000001";
const SECRET = "chiave-segreta-di-prova";

// ---------- D1 in memoria ----------

function createD1(): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0001_init.sql"), "utf8"));
  const norm = (params: unknown[]) =>
    params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p)) as any[];
  const statement = (sql: string, params: unknown[] = []): any => ({
    bind: (...args: unknown[]) => statement(sql, args),
    async first() {
      const row = sqlite.prepare(sql).get(...norm(params)) as Record<string, unknown> | undefined;
      return row ? { ...row } : null;
    },
    async all() {
      const rows = sqlite.prepare(sql).all(...norm(params)) as Record<string, unknown>[];
      return { results: rows.map((r) => ({ ...r })), success: true, meta: {} };
    },
    async run() {
      const r = sqlite.prepare(sql).run(...norm(params));
      return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database;
}

export function makeEnv(overrides: Partial<Env> = {}): Env {
  resetInitCache();
  return {
    DB: createD1(),
    META_APP_SECRET: SECRET,
    WEBHOOK_VERIFY_TOKEN: "token-verifica",
    IG_ACCESS_TOKEN: "token-instagram-di-prova",
    DASHBOARD_PASSWORD: "password-dashboard",
    AUTH_PEPPER: "pepe-di-prova-lungo-almeno-trentadue-caratteri",
    IG_ACCOUNT_ID: IG_ID,
    IG_USERNAME: "mio.account",
    GRAPH_API_VERSION: "v27.0",
    ...overrides,
  };
}

export function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  return { ctx, flush: async () => { await Promise.all(pending.splice(0)); } };
}

// ---------- Browser finto per dashboard e login ----------

export const BASE = "https://bot.example.com";

export function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");
}

// `getEnv` restituisce l'ambiente del test in corso (ogni test ne crea uno nuovo).
export function browser(getEnv: () => Env) {
  const call = (path: string, init: RequestInit = {}): Promise<Response> => {
    const { ctx } = makeCtx();
    const url = path.startsWith("http") ? path : BASE + path;
    return worker.fetch(new Request(url, { redirect: "manual", ...init }), getEnv(), ctx);
  };
  const post = (path: string, data: Record<string, string | string[]>, cookie = "", headers: Record<string, string> = {}) => {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(data)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
    return call(path, { method: "POST", headers: { origin: BASE, cookie, ...headers }, body });
  };
  // Accesso con la password iniziale dei test: restituisce i cookie ricevuti (sessione o attesa del codice).
  const login = async (password = "password-dashboard", headers: Record<string, string> = {}): Promise<string> => {
    const res = await post("/login", { password }, "", headers);
    if (res.status !== 303) throw new Error(`Accesso non riuscito: ${res.status}`);
    return cookiesOf(res);
  };
  return { call, post, login };
}

// ---------- Finto Instagram ----------

interface Call {
  method: string;
  path: string;
  body?: any;
}

type Responder = (call: Call) => Response;

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
}

export function graphError(code: number, message: string, status = 400, subcode?: number): Response {
  return json({ error: { code, message, type: "OAuthException", ...(subcode ? { error_subcode: subcode } : {}) } }, status);
}

export class FakeInstagram {
  calls: Call[] = [];
  delayMs = 0; // latenza simulata (timer reali)
  private scripted: Array<{ method: string; pattern: RegExp; respond: Responder }> = [];
  private defaults: Array<{ method: string; pattern: RegExp; respond: Responder }> = [
    { method: "POST", pattern: /\/messages$/, respond: () => json({ recipient_id: "123", message_id: `mid-${this.calls.length}` }) },
    { method: "POST", pattern: /\/replies$/, respond: () => json({ id: `reply-${this.calls.length}` }) },
    { method: "GET", pattern: /\/media\?/, respond: () => json({ data: [] }) },
    { method: "GET", pattern: /\/conversations\?/, respond: () => json({ data: [] }) },
  ];

  // Risposta una tantum, consumata alla prima chiamata che corrisponde.
  once(method: string, pattern: RegExp, respond: Responder | Response) {
    this.scripted.push({ method, pattern, respond: typeof respond === "function" ? respond : () => respond.clone() });
    return this;
  }

  // Risposta fissa per tutte le chiamate che corrispondono.
  always(method: string, pattern: RegExp, respond: Responder | Response) {
    this.defaults.unshift({ method, pattern, respond: typeof respond === "function" ? respond : () => respond.clone() });
    return this;
  }

  sends(): Call[] {
    return this.calls.filter((c) => c.method === "POST");
  }

  // Messaggi privati: DM e risposte private ai commenti.
  dms(): Call[] {
    return this.sends().filter((s) => s.path.endsWith("/messages"));
  }

  // Risposte pubbliche sotto i commenti.
  replies(): Call[] {
    return this.sends().filter((s) => s.path.endsWith("/replies"));
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== "graph.facebook.com") throw new Error(`Chiamata inattesa a ${url.hostname}`);
    const auth = new Headers(init?.headers).get("authorization");
    if (auth !== "Bearer token-instagram-di-prova") return graphError(190, "token mancante", 401);
    const call: Call = {
      method: init?.method ?? "GET",
      path: url.pathname.replace(/^\/v\d+\.\d+\//, "") + url.search,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    this.calls.push(call);
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const i = this.scripted.findIndex((s) => s.method === call.method && s.pattern.test(call.path));
    if (i >= 0) return this.scripted.splice(i, 1)[0].respond(call);
    const d = this.defaults.find((s) => s.method === call.method && s.pattern.test(call.path));
    return d ? d.respond(call) : graphError(100, `Percorso non simulato: ${call.method} ${call.path}`);
  };
}

// ---------- Eventi webhook ----------

export function commentEvent(opts: { id: string; text: string; userId?: string; username?: string; mediaId?: string; timeSec: number }) {
  return {
    object: "instagram",
    entry: [
      {
        id: IG_ID,
        time: opts.timeSec,
        changes: [
          {
            field: "comments",
            value: {
              id: opts.id,
              text: opts.text,
              from: { id: opts.userId ?? "1000000000000001", username: opts.username ?? "follower" },
              media: { id: opts.mediaId ?? "18000000000000001", media_product_type: "FEED" },
            },
          },
        ],
      },
    ],
  };
}

export function dmEvent(opts: { mid: string; text: string; senderId?: string; timeMs: number; isEcho?: boolean }) {
  return {
    object: "instagram",
    entry: [
      {
        id: IG_ID,
        time: opts.timeMs + 100,
        messaging: [
          {
            sender: { id: opts.senderId ?? "1000000000000001" },
            recipient: { id: IG_ID },
            timestamp: opts.timeMs,
            message: { mid: opts.mid, text: opts.text, ...(opts.isEcho ? { is_echo: true } : {}) },
          },
        ],
      },
    ],
  };
}

export async function signedRequest(body: unknown, secret = SECRET): Promise<Request> {
  const raw = JSON.stringify(body);
  const sig = await hmacHex(secret, raw);
  return new Request("https://bot.example.com/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${sig}` },
    body: raw,
  });
}
