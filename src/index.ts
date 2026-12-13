// ZeroChat: risposte automatiche su Instagram (commento → DM con link), su Cloudflare Workers.
//
// Pubblici:  /webhook (Meta), /privacy, /data-deletion, /health, /fonts/*, /login, /login/2fa
// Protetti:  tutto il resto (dashboard con password)
// Solo HTTPS: una richiesta in HTTP viene rimandata alla stessa pagina in HTTPS (tranne in locale).
//
// Cron:      ogni minuto svuota la coda e, ogni 5 minuti, fa il controllo di riserva;
//            ogni notte cancella i dati più vecchi di 90 giorni.

import type { Env } from "./types";
import { cleanup, ensureInit } from "./db";
import { forgetOldAttempts } from "./auth";
import { handleWebhook } from "./webhook";
import { processQueue } from "./queue";
import { pollIfDue } from "./poller";
import { handleDashboard } from "./dashboard";
import { deletionPage, privacyPage } from "./pages";
import { fontResponse } from "./fonts";
import { withTheme } from "./ui";

export const CLEANUP_CRON = "17 3 * * *";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]); // wrangler dev

function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    const { pathname } = url;
    switch (pathname) {
      case "/webhook":
        return handleWebhook(request, env, ctx);
      case "/privacy":
        return html(privacyPage(env.IG_USERNAME));
      case "/data-deletion":
        return html(deletionPage(env.IG_USERNAME));
      case "/health":
        return Response.json({ ok: true, service: "zerochat" });
      default:
        if (pathname.startsWith("/fonts/")) return fontResponse(pathname) ?? new Response("Not found", { status: 404 });
        return withTheme(await handleDashboard(request, env), env.DB);
    }
  },

  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    await ensureInit(env);
    if (event.cron === CLEANUP_CRON) {
      await cleanup(env.DB);
      await forgetOldAttempts(env.DB);
      return;
    }
    await processQueue(env, 20);
    if (await pollIfDue(env)) await processQueue(env, 10);
  },
} satisfies ExportedHandler<Env>;
