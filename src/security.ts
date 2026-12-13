// Login, verifica in due passaggi e pagina Sicurezza della dashboard.
import { renderSVG } from "uqr";
import type { Env } from "./types";
import { log } from "./db";
import {
  attemptFailed,
  attemptSucceeded,
  beginAttempt,
  changePassword,
  clearPendingCookie,
  clientIp,
  confirmTotpSetup,
  createDeviceCookie,
  createPendingCookie,
  createSessionCookie,
  disableTotp,
  hasPendingLogin,
  initialPasswordTooShort,
  INITIAL_PASSWORD_TOO_SHORT,
  isAuthenticated,
  isSameOrigin,
  maskIp,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  newRecoveryCodes,
  pendingTotpSecret,
  pepper,
  RECOVERY_CODES,
  recoveryCodesLeft,
  SESSION_MS,
  startTotpSetup,
  TOO_MANY_ATTEMPTS,
  TOTP_SETUP_MS,
  totpEnabled,
  usingInitialPassword,
  verifyPassword,
  verifySecondFactor,
  type Attempt,
} from "./auth";
import { otpauthUri } from "./crypto";
import { APP_NAME, errorBanner, flashBanner, layout, page, redirect } from "./ui";
import { DAY, esc, fmtDateTime, MINUTE } from "./util";

const AUTH_APP = "la tua app di autenticazione (per esempio Google Authenticator o 2FAS)";

async function formValue(request: Request, key: string): Promise<string> {
  return String((await request.formData()).get(key) ?? "");
}

// ---------- Login ----------

function loginPage(error?: string): string {
  return layout(
    "Accesso",
    `<div class="auth"><div class="card">
<h1>Accedi alla dashboard</h1>
${error ? `<div class="banner err">${esc(error)}</div>` : ""}
<form method="post" action="/login">
<label for="password">Password</label>
<input type="password" id="password" name="password" autocomplete="current-password" required autofocus>
<p><button class="primary" style="width:100%">Entra</button></p>
</form></div></div>`
  );
}

function secondFactorPage(error?: string): string {
  return layout(
    "Verifica in due passaggi",
    `<div class="auth"><div class="card">
<h1>Codice di verifica</h1>
${error ? `<div class="banner err">${esc(error)}</div>` : ""}
<p>Apri sul telefono ${AUTH_APP} e scrivi il codice a 6 cifre di <b>${APP_NAME}</b>.</p>
<form method="post" action="/login/2fa">
<label for="code">Codice</label>
<input type="text" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="20" required autofocus placeholder="123456" style="font-size:22px;letter-spacing:4px;text-align:center">
<p><button class="primary" style="width:100%">Verifica</button></p>
</form>
<p class="muted" style="font-size:14px">Telefono perso? Scrivi nello stesso campo uno dei codici di recupero (tipo <code>abcd-efgh-jkmn</code>). Ogni codice vale una volta sola.</p>
</div></div>`
  );
}

// Accesso completo (password e, se attiva, 2FA): sessione e cookie "dispositivo noto".
async function loginComplete(env: Env, attempt: Attempt, how: "password" | "totp" | "recovery", cookies: string[] = []): Promise<Response> {
  const db = env.DB;
  await attemptSucceeded(db, attempt, true);
  const extra = how === "recovery" ? ` con un codice di recupero (ne restano ${await recoveryCodesLeft(db)})` : "";
  await log(db, how === "recovery" ? "warn" : "info", `Accesso riuscito${extra} (IP ${maskIp(attempt.ip)})`);
  return redirect("/", [await createSessionCookie(env), await createDeviceCookie(env), ...cookies]);
}

// Rotte pubbliche: /login e /login/2fa.
export async function handleLoginRoutes(request: Request, env: Env, path: string): Promise<Response | null> {
  const db = env.DB;
  const method = request.method;

  if (path === "/login") {
    if (method === "GET") return (await isAuthenticated(request, env)) ? redirect("/") : page(loginPage());
    if (method !== "POST") return null;
    if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
    if (await initialPasswordTooShort(env)) return page(loginPage(INITIAL_PASSWORD_TOO_SHORT), 503);
    const attempt = await beginAttempt(env, request);
    if (attempt.blocked) return page(loginPage(TOO_MANY_ATTEMPTS), 429);
    if (!(await verifyPassword(env, await formValue(request, "password")))) {
      await attemptFailed(db, attempt, "password sbagliata");
      return page(loginPage("Password sbagliata."), 401);
    }
    if (!(await totpEnabled(db))) return loginComplete(env, attempt, "password");
    await attemptSucceeded(db, attempt);
    return redirect("/login/2fa", [await createPendingCookie(env)]);
  }

  if (path === "/login/2fa") {
    if (!(await hasPendingLogin(request, env))) return redirect("/login");
    if (method === "GET") return page(secondFactorPage());
    if (method !== "POST") return null;
    if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
    const attempt = await beginAttempt(env, request);
    if (attempt.blocked) return page(secondFactorPage(TOO_MANY_ATTEMPTS), 429);
    const how = await verifySecondFactor(env, await formValue(request, "code"));
    if (!how) {
      await attemptFailed(db, attempt, "codice di verifica sbagliato");
      return page(secondFactorPage("Codice sbagliato o già usato. Aspetta il prossimo e riprova."), 401);
    }
    return loginComplete(env, attempt, how, [clearPendingCookie()]);
  }

  return null;
}

// ---------- Pagina Sicurezza (richiede accesso) ----------

export async function securityWarnings(env: Env): Promise<string> {
  const out: string[] = [];
  if (await usingInitialPassword(env.DB)) out.push(`<div class="banner warn">Stai usando la password iniziale. <a href="/security">Cambiala in Sicurezza</a>.</div>`);
  if (!(await totpEnabled(env.DB))) out.push(`<div class="banner warn">La verifica in due passaggi non è attiva. <a href="/security">Attivala in Sicurezza</a>.</div>`);
  return out.join("");
}

async function securityPage(env: Env, banner = ""): Promise<string> {
  const db = env.DB;
  const twoFa = await totpEnabled(db);
  const initial = await usingInitialPassword(db);
  const left = twoFa ? await recoveryCodesLeft(db) : 0;
  const { results: events } = await db
    .prepare("SELECT at, level, message FROM activity WHERE message LIKE 'Accesso%' OR message LIKE 'Sicurezza%' ORDER BY id DESC LIMIT 15")
    .all<{ at: number; level: string; message: string }>();
  const noPepper = !pepper(env)
    ? `<div class="banner err">Manca il segreto <code>AUTH_PEPPER</code>: cambio password e verifica in due passaggi non sono disponibili.</div>`
    : "";
  const codeField = twoFa
    ? `<label for="code">Codice dell'app di autenticazione</label><input type="text" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="20" required>`
    : "";

  return layout(
    "Sicurezza",
    `<h1>Sicurezza</h1>
${banner}${noPepper}

<div class="card"><h2>Password</h2>
<p class="muted">${initial ? "Stai usando la password iniziale: cambiala con una tua." : "Password personale impostata."} Almeno ${MIN_PASSWORD_LENGTH} caratteri; meglio una frase di 4 parole.</p>
<form method="post" action="/security/password">
<label for="current">Password attuale</label><input type="password" id="current" name="current" autocomplete="current-password" required>
<label for="new">Nuova password</label><input type="password" id="new" name="new" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required>
<label for="confirm">Ripeti la nuova password</label><input type="password" id="confirm" name="confirm" autocomplete="new-password" minlength="${MIN_PASSWORD_LENGTH}" required>
${codeField}
<p><button class="primary">Cambia password</button></p>
</form></div>

<div class="card"><h2>Verifica in due passaggi</h2>
${
  twoFa
    ? `<div class="banner ok">Attiva. Codici di recupero rimasti: ${left} su ${RECOVERY_CODES}.</div>
<details><summary>Genera nuovi codici di recupero</summary>
<form method="post" action="/security/recovery"><p class="muted">I vecchi codici smettono di valere.</p>
<label for="rcode">Codice dell'app</label><input type="text" id="rcode" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
<p><button>Genera nuovi codici</button></p></form></details>
<details style="margin-top:12px"><summary>Disattiva la verifica in due passaggi</summary>
<form method="post" action="/security/2fa/disable">
<label for="dpass">Password</label><input type="password" id="dpass" name="password" autocomplete="current-password" required>
<label for="dcode">Codice dell'app</label><input type="text" id="dcode" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="20" required>
<p><button class="danger">Disattiva</button></p></form></details>`
    : `<p>Dopo la password ti verrà chiesto un codice a 6 cifre generato sul telefono da ${AUTH_APP}. Anche con la password, senza il telefono non si entra.</p>
<p><a class="btn primary" href="/security/2fa">Attiva la verifica in due passaggi</a></p>`
}</div>

<div class="card"><h2>Sessioni</h2>
<p class="muted">Una sessione dura ${SESSION_MS / DAY} giorni. "Esci" chiude la sessione su tutti i dispositivi.</p>
<form method="post" action="/logout"><button>Esci da tutti i dispositivi</button></form></div>

<div class="card"><h2>Ultimi accessi e modifiche</h2>
<ul class="log">${events.map((e) => `<li class="l-${e.level}"><time>${esc(fmtDateTime(e.at))}</time>${esc(e.message)}</li>`).join("") || `<li class="muted">Nessun evento</li>`}</ul></div>`,
    true
  );
}

function setupPage(username: string, secretB32: string, error?: string): string {
  const qr = renderSVG(otpauthUri(secretB32, username), { ecc: "M", border: 2 });
  const grouped = secretB32.match(/.{1,4}/g)!.join(" ");
  return layout(
    "Attiva la verifica in due passaggi",
    `<p><a href="/security">← Sicurezza</a></p><h1>Attiva la verifica in due passaggi</h1>
${error ? `<div class="banner err">${esc(error)}</div>` : ""}
<div class="card">
<ol>
<li>Apri ${AUTH_APP} e aggiungi un nuovo account.</li>
<li>Inquadra il codice QR. In alternativa inserisci a mano la chiave qui sotto.</li>
<li>Scrivi il codice a 6 cifre che l'app mostra per <b>${APP_NAME}</b>.</li>
</ol>
<div style="max-width:240px;margin:16px auto;background:#fff;padding:8px;border-radius:12px;border:1px solid var(--line)">${qr}</div>
<p style="text-align:center"><small class="muted">Chiave (inserimento manuale, tipo TOTP, 6 cifre, 30 secondi)</small><br><code style="font-size:16px;letter-spacing:1px">${esc(grouped)}</code></p>
<form method="post" action="/security/2fa">
<label for="code">Codice a 6 cifre</label>
<input type="text" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus style="font-size:22px;letter-spacing:4px;text-align:center">
<p><button class="primary">Conferma e attiva</button></p>
</form>
<p class="muted" style="font-size:14px">La chiave vale ${TOTP_SETUP_MS / MINUTE} minuti: se scade, ricarica la pagina per averne una nuova.</p>
</div>`,
    true
  );
}

function recoveryPage(codes: string[], title: string): string {
  return layout(
    title,
    `<h1>${esc(title)}</h1>
<div class="banner warn">Salva questi codici adesso: non li vedrai più. Servono per entrare se perdi il telefono, e ognuno vale una volta sola.</div>
<div class="card"><ul style="font-family:ui-monospace,Menlo,monospace;font-size:18px;columns:2;list-style:none;padding:0;margin:0">${codes
      .map((c) => `<li style="padding:6px 0">${esc(c)}</li>`)
      .join("")}</ul></div>
<p class="muted">Consiglio: copiali nel gestore di password o stampali. Non tenerli nello stesso telefono dell'app di autenticazione.</p>
<p><a class="btn primary" href="/security">Li ho salvati</a></p>`,
    true
  );
}

export async function handleSecurityRoutes(request: Request, env: Env, path: string): Promise<Response | null> {
  if (!path.startsWith("/security")) return null;
  const db = env.DB;
  const method = request.method;
  const url = new URL(request.url);

  if (path === "/security" && method === "GET") return page(await securityPage(env, flashBanner(url.searchParams.get("ok"))));

  const fail = async (text: string, status: number) => page(await securityPage(env, errorBanner(text)), status);
  if (!pepper(env) && method === "POST") return fail("Manca il segreto AUTH_PEPPER.", 503);

  if (path === "/security/password" && method === "POST") {
    const form = await request.formData();
    const current = String(form.get("current") ?? "");
    const next = String(form.get("new") ?? "");
    const confirm = String(form.get("confirm") ?? "");
    const attempt = await beginAttempt(env, request);
    if (attempt.blocked) return fail(TOO_MANY_ATTEMPTS, 429);
    if (!(await verifyPassword(env, current))) {
      await attemptFailed(db, attempt, "password attuale sbagliata nel cambio password");
      return fail("La password attuale non è corretta.", 401);
    }
    if ((await totpEnabled(db)) && !(await verifySecondFactor(env, String(form.get("code") ?? "")))) {
      await attemptFailed(db, attempt, "codice di verifica sbagliato nel cambio password");
      return fail("Il codice di verifica non è corretto.", 401);
    }
    await attemptSucceeded(db, attempt);
    if (next.length < MIN_PASSWORD_LENGTH) return fail(`La nuova password deve avere almeno ${MIN_PASSWORD_LENGTH} caratteri.`, 400);
    if (next.length > MAX_PASSWORD_LENGTH) return fail(`La nuova password può avere al massimo ${MAX_PASSWORD_LENGTH} caratteri.`, 400);
    if (next !== confirm) return fail("Le due nuove password non coincidono.", 400);
    if (next === current) return fail("La nuova password deve essere diversa da quella attuale.", 400);
    await changePassword(env, next);
    await log(db, "info", `Sicurezza: password cambiata (IP ${maskIp(clientIp(request))})`);
    return redirect("/security?ok=password", [await createSessionCookie(env)]);
  }

  if (path === "/security/2fa" && method === "GET") {
    if (await totpEnabled(db)) return redirect("/security");
    return page(setupPage(env.IG_USERNAME, await startTotpSetup(env)));
  }

  if (path === "/security/2fa" && method === "POST") {
    if (await totpEnabled(db)) return redirect("/security");
    const attempt = await beginAttempt(env, request);
    if (attempt.blocked) return fail(TOO_MANY_ATTEMPTS, 429);
    const codes = await confirmTotpSetup(env, await formValue(request, "code"));
    if (!codes) {
      await attemptFailed(db, attempt, "codice sbagliato nell'attivazione della verifica in due passaggi");
      const secret = await pendingTotpSecret(env);
      return secret
        ? page(setupPage(env.IG_USERNAME, secret, "Codice non corretto. Controlla che l'orario del telefono sia automatico e riprova."), 400)
        : redirect("/security/2fa");
    }
    await attemptSucceeded(db, attempt);
    await log(db, "info", `Sicurezza: verifica in due passaggi attivata (IP ${maskIp(clientIp(request))})`);
    return page(recoveryPage(codes, "Verifica in due passaggi attiva"), 200, [await createSessionCookie(env)]);
  }

  if (path === "/security/2fa/disable" && method === "POST") {
    const form = await request.formData();
    const attempt = await beginAttempt(env, request);
    if (attempt.blocked) return fail(TOO_MANY_ATTEMPTS, 429);
    if (!(await verifyPassword(env, String(form.get("password") ?? ""))) || !(await verifySecondFactor(env, String(form.get("code") ?? "")))) {
      await attemptFailed(db, attempt, "password o codice sbagliati nella disattivazione della verifica in due passaggi");
      return fail("Password o codice non corretti.", 401);
    }
    await attemptSucceeded(db, attempt);
    await disableTotp(env);
    await log(db, "warn", `Sicurezza: verifica in due passaggi disattivata (IP ${maskIp(clientIp(request))})`);
    return redirect("/security?ok=2fa-off", [await createSessionCookie(env)]);
  }

  if (path === "/security/recovery" && method === "POST") {
    const attempt = await beginAttempt(env, request);
    if (attempt.blocked) return fail(TOO_MANY_ATTEMPTS, 429);
    if (!(await totpEnabled(db)) || (await verifySecondFactor(env, await formValue(request, "code"))) !== "totp") {
      await attemptFailed(db, attempt, "codice sbagliato nella generazione dei codici di recupero");
      return fail("Codice non corretto.", 401);
    }
    await attemptSucceeded(db, attempt);
    await log(db, "info", `Sicurezza: nuovi codici di recupero generati (IP ${maskIp(clientIp(request))})`);
    return page(recoveryPage(await newRecoveryCodes(env), "Nuovi codici di recupero"));
  }

  return null;
}
