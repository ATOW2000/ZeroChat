import type { Env } from "./types";

// Come reagire a un errore di Instagram:
// - rate_limit: fermare tutto e aspettare (ogni altro tentativo allunga l'attesa)
// - temporary:  riprovare più tardi (al massimo 3 tentativi in tutto)
// - config:     token scaduto, permessi mancanti, altro strumento collegato -> bot in pausa
// - recipient:  errore NOTO che riguarda solo questa persona -> risposta pubblica di riserva
// - gone:       il commento o il messaggio non esiste più (per esempio cancellato) -> lavoro saltato,
//               nessuna risposta pubblica, non conta per la pausa automatica
// - unknown:    tutto il resto -> quell'invio fallisce, MAI risposta pubblica;
//               tre di fila mettono il bot in pausa
type ErrorClass = "rate_limit" | "temporary" | "config" | "recipient" | "gone" | "unknown";

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80002, 80006]);
const TEMPORARY_CODES = new Set([1, 2]);
const CONFIG_CODES = new Set([3, 10, 102, 190, 368]);
// Errori che riguardano la singola persona (non raggiungibile, fuori finestra, nessun utente).
const RECIPIENT_CODES = new Set([551]);
const RECIPIENT_SUBCODES = new Set([2534014, 2534022, 2018001, 2018108, 2018278]);
const RECIPIENT_MESSAGE =
  /isn't available|not available right now|no matching user|outside (?:of )?(?:the )?allowed window|can(?:not|'t) (?:be )?messag|has blocked|not accepting messages/i;
// Oggetto sparito: codice 100 con sottocodice 33 ("Object ... does not exist"), o un messaggio simile.
const GONE_MESSAGE = /does not exist|deleted/i;

function classifyError(status: number, code?: number, subcode?: number, message = ""): ErrorClass {
  if (status === 429 || (code !== undefined && RATE_LIMIT_CODES.has(code))) return "rate_limit";
  if (status === 0 || status >= 500 || (code !== undefined && TEMPORARY_CODES.has(code))) return "temporary";
  if (/thread owner/i.test(message)) return "config";
  if (
    (code !== undefined && RECIPIENT_CODES.has(code)) ||
    (subcode !== undefined && RECIPIENT_SUBCODES.has(subcode)) ||
    RECIPIENT_MESSAGE.test(message)
  )
    return "recipient";
  if (status === 401 || status === 403) return "config";
  if (code !== undefined && (CONFIG_CODES.has(code) || (code >= 200 && code < 300))) return "config";
  // Dopo i controlli di configurazione: un token revocato non deve mai passare per "oggetto sparito".
  if ((code === 100 && subcode === 33) || GONE_MESSAGE.test(message)) return "gone";
  return "unknown";
}

// "Hai già risposto a questo commento": la private reply era partita davvero.
export function isAlreadyReplied(e: GraphApiError): boolean {
  return /already/i.test(e.message);
}

// Lanciato PRIMA di una chiamata quando il budget non lo permette: nessuna chiamata spesa.
export class BudgetWaitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetWaitError";
  }
}

export class GraphApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    readonly subcode: number | undefined,
    message: string,
    readonly cls: ErrorClass,
    readonly regainMinutes = 0
  ) {
    super(message);
    this.name = "GraphApiError";
  }
}

// Percentuali di consumo riportate da Meta negli header delle risposte.
// I messaggi usano X-App-Usage, i commenti X-Business-Use-Case-Usage.
export interface Usage {
  app?: number;
  buc?: number;
  regainMinutes?: number;
}

function parseUsage(headers: Headers): Usage {
  const usage: Usage = {};
  const app = headers.get("x-app-usage");
  if (app) {
    try {
      const j = JSON.parse(app);
      usage.app = Math.max(Number(j.call_count) || 0, Number(j.total_cputime) || 0, Number(j.total_time) || 0);
    } catch {
      /* header illeggibile: ignorato */
    }
  }
  const buc = headers.get("x-business-use-case-usage");
  if (buc) {
    try {
      const j = JSON.parse(buc) as Record<string, Array<Record<string, number>>>;
      let max = 0;
      let regain = 0;
      for (const list of Object.values(j)) {
        for (const e of list ?? []) {
          max = Math.max(max, Number(e.call_count) || 0, Number(e.total_cputime) || 0, Number(e.total_time) || 0);
          regain = Math.max(regain, Number(e.estimated_time_to_regain_access) || 0);
        }
      }
      usage.buc = max;
      usage.regainMinutes = regain;
    } catch {
      /* header illeggibile: ignorato */
    }
  }
  return usage;
}

export interface MessagePayload {
  text?: string;
  attachment?: unknown;
}

export function buttonMessage(text: string, title: string, url: string): MessagePayload {
  return {
    attachment: {
      type: "template",
      payload: { template_type: "button", text, buttons: [{ type: "web_url", url, title }] },
    },
  };
}

export interface GraphMedia {
  id: string;
  permalink?: string;
  comments_count?: number;
  timestamp?: string;
  caption?: string;
  media_type?: string;
  thumbnail_url?: string;
  media_url?: string;
}

interface GraphComment {
  id: string;
  text?: string;
  username?: string;
  timestamp?: string;
  from?: { id?: string; username?: string };
}

interface GraphMessage {
  id: string;
  message?: string;
  created_time?: string;
  from?: { id?: string; username?: string };
}

// Client per l'API Instagram con accesso unificato (graph.facebook.com).
export class InstagramClient {
  constructor(
    private env: Pick<Env, "IG_ACCESS_TOKEN" | "IG_ACCOUNT_ID" | "GRAPH_API_VERSION">,
    private onUsage: (u: Usage) => Promise<void>,
    // Controllo del budget prima di OGNI chiamata (non solo una volta per lavoro).
    private gate: () => Promise<{ ok: boolean; reason?: string }>
  ) {}

  private get base(): string {
    return `https://graph.facebook.com/${this.env.GRAPH_API_VERSION || "v27.0"}`;
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const gate = await this.gate();
    if (!gate.ok) throw new BudgetWaitError(gate.reason ?? "budget API esaurito");
    let res: Response;
    try {
      res = await fetch(`${this.base}/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.env.IG_ACCESS_TOKEN}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new GraphApiError(0, undefined, undefined, `Errore di rete: ${(e as Error).message}`, "temporary");
    }

    const usage = parseUsage(res.headers);
    if (usage.app !== undefined || usage.buc !== undefined) {
      // Salvare il consumo non deve mai far sembrare fallito un invio riuscito.
      try {
        await this.onUsage(usage);
      } catch {
        /* ignorato */
      }
    }

    const raw = await res.text();
    let data: any = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = {};
    }
    if (!res.ok || data?.error) {
      const err = data?.error ?? {};
      const code = typeof err.code === "number" ? err.code : undefined;
      const subcode = typeof err.error_subcode === "number" ? err.error_subcode : undefined;
      const message = String(err.message ?? `HTTP ${res.status}`);
      throw new GraphApiError(res.status, code, subcode, message, classifyError(res.status, code, subcode, message), usage.regainMinutes ?? 0);
    }
    return data as T;
  }

  listMedia(limit = 25) {
    const fields = "id,permalink,comments_count,timestamp,caption,media_type,thumbnail_url,media_url";
    return this.call<{ data?: GraphMedia[] }>("GET", `${this.env.IG_ACCOUNT_ID}/media?fields=${fields}&limit=${limit}`);
  }

  listComments(mediaId: string, limit = 50) {
    return this.call<{ data?: GraphComment[] }>(
      "GET",
      `${mediaId}/comments?fields=id,text,username,timestamp,from&limit=${limit}`
    );
  }

  listConversations(limit = 10) {
    return this.call<{ data?: Array<{ id: string; updated_time: string }> }>(
      "GET",
      `${this.env.IG_ACCOUNT_ID}/conversations?platform=instagram&fields=id,updated_time&limit=${limit}`
    );
  }

  conversationMessages(conversationId: string, limit = 5) {
    const fields = encodeURIComponent(`messages.limit(${limit}){id,message,from,created_time}`);
    return this.call<{ messages?: { data?: GraphMessage[] } }>("GET", `${conversationId}?fields=${fields}`);
  }

  // Risposta privata a un commento: UN solo messaggio, entro 7 giorni.
  sendPrivateReply(commentId: string, message: MessagePayload) {
    return this.call("POST", `${this.env.IG_ACCOUNT_ID}/messages`, { recipient: { comment_id: commentId }, message });
  }

  // DM a chi ci ha scritto (entro 24 ore dal suo ultimo messaggio).
  sendDm(userId: string, message: MessagePayload) {
    return this.call("POST", `${this.env.IG_ACCOUNT_ID}/messages`, { recipient: { id: userId }, message });
  }

  // Risposta pubblica sotto il commento.
  replyToComment(commentId: string, text: string) {
    return this.call<{ id: string }>("POST", `${commentId}/replies`, { message: text });
  }
}
