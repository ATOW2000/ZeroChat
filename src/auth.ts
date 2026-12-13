import type { Env } from "./types";
import { deleteSetting, getJsonSetting, getSetting, log, parseJson, setSetting } from "./db";
import { clock, DAY, MINUTE, timingSafeEqual } from "./util";
import {
  base32Decode,
  base32Encode,
  checkPasswordRecord,
  decryptText,
  encryptText,
  hashPassword,
  hashRecoveryCode,
  hmacHex,
  newRecoveryCode,
  randomBytes,
  toHex,
  verifyTotp,
  type PasswordRecord,
} from "./crypto";

export const SESSION_MS = 7 * DAY;
const PENDING_MS = 5 * MINUTE;
const DEVICE_MS = 365 * DAY;
const CLOCK_MARGIN = MINUTE; // orologi dei server di Cloudflare non perfettamente allineati
export const TOTP_SETUP_MS = 10 * MINUTE;
const WINDOW = 15 * MINUTE;
const MAX_PER_IP = 10;
const MAX_GLOBAL = 100;
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 200;
export const RECOVERY_CODES = 8;

export const TOO_MANY_ATTEMPTS = `Troppi tentativi sbagliati: riprova tra ${WINDOW / MINUTE} minuti.`;
export const INITIAL_PASSWORD_TOO_SHORT =
  `La password iniziale (DASHBOARD_PASSWORD) è troppo corta: deve avere almeno ${MIN_PASSWORD_LENGTH} caratteri. ` +
  "Scrivi in .dev.vars un valore più lungo e ricarica i segreti con npx wrangler secret bulk .dev.vars, poi riprova.";

// Il "pepe" è un segreto di Cloudflare (AUTH_PEPPER), mai nel database.
export function pepper(env: Env): string | null {
  return env.AUTH_PEPPER && env.AUTH_PEPPER.length >= 32 ? env.AUTH_PEPPER : null;
}

// ---------- Password ----------
// Finché non la cambi vale la password iniziale (segreto DASHBOARD_PASSWORD), se è lunga abbastanza.
// Dopo il cambio vale solo l'impronta salvata nel database.

function passwordRecord(db: D1Database): Promise<PasswordRecord | null> {
  return getJsonSetting<PasswordRecord | null>(db, "password_hash", null);
}

export async function usingInitialPassword(db: D1Database): Promise<boolean> {
  return !(await passwordRecord(db));
}

// Password iniziale in uso ma più corta del minimo: l'accesso resta chiuso finché non la allunghi.
export async function initialPasswordTooShort(env: Env): Promise<boolean> {
  const initial = env.DASHBOARD_PASSWORD ?? "";
  return initial.length > 0 && initial.length < MIN_PASSWORD_LENGTH && (await usingInitialPassword(env.DB));
}

export async function verifyPassword(env: Env, password: string): Promise<boolean> {
  const record = await passwordRecord(env.DB);
  const pep = pepper(env);
  if (record && pep) return checkPasswordRecord(pep, password, record);
  if (record) return false; // impronta presente ma pepe mancante: meglio chiuso che aperto
  if (!env.DASHBOARD_PASSWORD || env.DASHBOARD_PASSWORD.length < MIN_PASSWORD_LENGTH) return false;
  return timingSafeEqual(await hmacHex("login", password), await hmacHex("login", env.DASHBOARD_PASSWORD));
}

export async function changePassword(env: Env, newPassword: string): Promise<void> {
  const pep = pepper(env);
  if (!pep) throw new Error("Manca il segreto AUTH_PEPPER");
  await setSetting(env.DB, "password_hash", JSON.stringify(await hashPassword(pep, newPassword)));
  await bumpSessionVersion(env.DB); // chiude tutte le altre sessioni
}

async function passwordTag(env: Env): Promise<string> {
  const record = await passwordRecord(env.DB);
  return record ? record.hash.slice(0, 16) : (await hmacHex("pw", env.DASHBOARD_PASSWORD ?? "")).slice(0, 16);
}

// ---------- Cookie firmati ----------
// Prefisso __Host-: il cookie vale solo per questo indirizzo esatto, solo in HTTPS,
// e nessun sottodominio può sovrascriverlo.
// - session: la sessione della dashboard. Dentro la firma: scadenza, versione delle sessioni e impronta
//   della password. "Esci" o il cambio password aumentano la versione: tutte le sessioni decadono.
// - pending-2fa: dopo la password giusta, se la 2FA è attiva; dà diritto solo a inserire il codice.
// - device: "dispositivo noto", rilasciato dopo un accesso completo. Esenta solo dal limite totale dei
//   tentativi (mai da quello per IP). Non dipende da versione e password apposta: dopo "Esci" il
//   proprietario deve poter rientrare anche mentre qualcuno tiene occupato il limite totale.
const COOKIES = {
  session: { name: "__Host-zc_session", ms: SESSION_MS },
  "pending-2fa": { name: "__Host-zc_2fa", ms: PENDING_MS },
  device: { name: "__Host-zc_device", ms: DEVICE_MS },
} as const;
type CookieKind = keyof typeof COOKIES;

async function sessionSecret(db: D1Database): Promise<string> {
  const existing = await getSetting(db, "session_secret");
  if (existing) return existing;
  const secret = toHex(randomBytes(32));
  await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('session_secret', ?)").bind(secret).run();
  return (await getSetting(db, "session_secret")) ?? secret;
}

// Chiave di firma: dal segreto nel database E dal pepe, così una copia del database non basta per firmare.
async function signingKey(env: Env): Promise<string> {
  const secret = await sessionSecret(env.DB);
  const pep = pepper(env);
  return pep ? hmacHex(pep, `session-key:${secret}`) : secret;
}

async function sessionVersion(db: D1Database): Promise<string> {
  return (await getSetting(db, "session_version")) ?? "1";
}

async function bumpSessionVersion(db: D1Database): Promise<void> {
  await setSetting(db, "session_version", String(Number(await sessionVersion(db)) + 1));
}

async function sign(env: Env, kind: CookieKind, exp: number): Promise<string> {
  const payload = kind === "device" ? `device:${exp}` : `${kind}:${exp}:${await sessionVersion(env.DB)}:${await passwordTag(env)}`;
  return hmacHex(await signingKey(env), payload);
}

function cookie(name: string, value: string, maxAgeMs: number): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

async function signedCookie(env: Env, kind: CookieKind): Promise<string> {
  const { name, ms } = COOKIES[kind];
  const exp = clock.now() + ms;
  return cookie(name, `${exp}.${await sign(env, kind, exp)}`, ms);
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

async function verifySigned(request: Request, env: Env, kind: CookieKind): Promise<boolean> {
  const { name, ms } = COOKIES[kind];
  const value = readCookie(request, name);
  if (!value) return false;
  const [exp, sig] = value.split(".");
  const now = clock.now();
  // La scadenza deve essere nel futuro, ma mai oltre la durata massima del cookie.
  if (!/^\d+$/.test(exp ?? "") || !sig || Number(exp) <= now || Number(exp) > now + ms + CLOCK_MARGIN) return false;
  return timingSafeEqual(sig, await sign(env, kind, Number(exp)));
}

export function createSessionCookie(env: Env): Promise<string> {
  return signedCookie(env, "session");
}

export async function isAuthenticated(request: Request, env: Env): Promise<boolean> {
  if (!env.DASHBOARD_PASSWORD && (await usingInitialPassword(env.DB))) return false;
  return verifySigned(request, env, "session");
}

export async function logoutEverywhere(env: Env): Promise<string> {
  await bumpSessionVersion(env.DB);
  return cookie(COOKIES.session.name, "", 0);
}

export function createPendingCookie(env: Env): Promise<string> {
  return signedCookie(env, "pending-2fa");
}

export function clearPendingCookie(): string {
  return cookie(COOKIES["pending-2fa"].name, "", 0);
}

export function hasPendingLogin(request: Request, env: Env): Promise<boolean> {
  return verifySigned(request, env, "pending-2fa");
}

export function createDeviceCookie(env: Env): Promise<string> {
  return signedCookie(env, "device");
}

// Protezione CSRF: le richieste che modificano qualcosa devono arrivare dalla dashboard stessa.
// Se il browser manda Origin "null" si usa Sec-Fetch-Site, che una pagina non può falsificare.
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin !== "null") return origin === new URL(request.url).origin;
  return request.headers.get("sec-fetch-site") === "same-origin";
}

// ---------- Verifica in due passaggi (TOTP) ----------

export async function totpEnabled(db: D1Database): Promise<boolean> {
  return !!(await getSetting(db, "totp_secret"));
}

async function readSecret(env: Env, key: string): Promise<Uint8Array | null> {
  const pep = pepper(env);
  const stored = await getSetting(env.DB, key);
  if (!pep || !stored) return null;
  const plain = await decryptText(pep, stored);
  return plain ? base32Decode(plain) : null;
}

// Nuova chiave in attesa di conferma (TOTP_SETUP_MS). Restituisce la chiave in base32 da mostrare.
export async function startTotpSetup(env: Env): Promise<string> {
  const pep = pepper(env);
  if (!pep) throw new Error("Manca il segreto AUTH_PEPPER");
  const b32 = base32Encode(randomBytes(20));
  await setSetting(env.DB, "totp_pending", await encryptText(pep, b32));
  await setSetting(env.DB, "totp_pending_until", String(clock.now() + TOTP_SETUP_MS));
  return b32;
}

// La chiave in attesa, se non è scaduta.
async function pendingSecretBytes(env: Env): Promise<Uint8Array | null> {
  const until = Number((await getSetting(env.DB, "totp_pending_until")) ?? 0);
  return until >= clock.now() ? readSecret(env, "totp_pending") : null;
}

export async function pendingTotpSecret(env: Env): Promise<string | null> {
  const secret = await pendingSecretBytes(env);
  return secret ? base32Encode(secret) : null;
}

// Conferma con il primo codice: la 2FA si attiva e nascono i codici di recupero (mostrati una volta).
export async function confirmTotpSetup(env: Env, code: string): Promise<string[] | null> {
  const db = env.DB;
  const pep = pepper(env)!;
  const secret = await pendingSecretBytes(env);
  if (!secret) return null;
  const step = await verifyTotp(secret, code, clock.now(), 0);
  if (step === null) return null;
  await setSetting(db, "totp_secret", (await getSetting(db, "totp_pending"))!);
  await setSetting(db, "totp_last_step", String(step));
  await deleteSetting(db, "totp_pending");
  await deleteSetting(db, "totp_pending_until");
  const codes = await regenerateRecoveryCodes(env, pep);
  await bumpSessionVersion(db); // da ora ogni dispositivo deve passare dal codice
  return codes;
}

async function regenerateRecoveryCodes(env: Env, pep: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
  const hashes = await Promise.all(codes.map((c) => hashRecoveryCode(pep, c)));
  await setSetting(env.DB, "recovery_codes", JSON.stringify(hashes));
  return codes;
}

export async function newRecoveryCodes(env: Env): Promise<string[]> {
  return regenerateRecoveryCodes(env, pepper(env)!);
}

export async function recoveryCodesLeft(db: D1Database): Promise<number> {
  return (await getJsonSetting<string[]>(db, "recovery_codes", [])).length;
}

// Codice a 6 cifre dall'app (una volta sola) oppure codice di recupero (si consuma).
// Le scritture sono condizionate: due richieste simultanee con lo stesso codice non passano entrambe.
export async function verifySecondFactor(env: Env, code: string): Promise<"totp" | "recovery" | null> {
  const db = env.DB;
  const secret = await readSecret(env, "totp_secret");
  if (!secret) return null;
  const lastStep = Number((await getSetting(db, "totp_last_step")) ?? 0);
  const step = await verifyTotp(secret, code, clock.now(), lastStep);
  if (step !== null) {
    // Vale solo se nessun'altra richiesta ha già usato questo passo o uno successivo.
    // (Se la riga mancasse viene creata: la 2FA non resta mai bloccata.)
    const res = await db
      .prepare(
        `INSERT INTO settings (key, value) VALUES ('totp_last_step', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(settings.value AS INTEGER) < CAST(excluded.value AS INTEGER)`
      )
      .bind(String(step))
      .run();
    return res.meta.changes === 1 ? "totp" : null;
  }
  const pep = pepper(env);
  if (!pep || !/[a-z]/i.test(code)) return null;
  const hash = await hashRecoveryCode(pep, code);
  const raw = await getSetting(db, "recovery_codes");
  const hashes = parseJson<string[]>(raw, []);
  const idx = hashes.findIndex((h) => timingSafeEqual(h, hash));
  if (idx < 0) return null;
  // Si toglie il codice solo se l'elenco è ancora quello letto: un codice vale una volta sola anche in parallelo.
  const res = await db
    .prepare("UPDATE settings SET value = ? WHERE key = 'recovery_codes' AND value = ?")
    .bind(JSON.stringify(hashes.filter((_, i) => i !== idx)), raw)
    .run();
  return res.meta.changes === 1 ? "recovery" : null;
}

export async function disableTotp(env: Env): Promise<void> {
  for (const key of ["totp_secret", "totp_last_step", "recovery_codes", "totp_pending", "totp_pending_until"]) await deleteSetting(env.DB, key);
  await bumpSessionVersion(env.DB);
}

// ---------- Blocco dei tentativi ----------
// Ogni tentativo (password o codice 2FA) si conta PRIMA di verificarlo, con una sola istruzione atomica
// che restituisce il nuovo totale: anche richieste in parallelo si fermano al limite.
// Limiti nella finestra WINDOW: MAX_PER_IP per indirizzo (per IPv6 l'intera rete /64) e MAX_GLOBAL in totale.
// Una verifica riuscita restituisce il tentativo: si contano solo gli errori.
// Il blocco dura WINDOW dall'ultimo tentativo contato.

const GLOBAL_KEY = "global";

export interface Attempt {
  ip: string;
  key: string; // contatore dell'IP (o della rete /64)
  n: number; // tentativi dell'IP nella finestra, compreso questo
  global: number; // tentativi totali nella finestra; 0 = non contato (dispositivo noto)
  blocked: boolean;
}

export function clientIp(request: Request): string {
  return request.headers.get("cf-connecting-ip") ?? "sconosciuto";
}

// Chiave del contatore: l'indirizzo IPv4, oppure il prefisso /64 per IPv6
// (chi ha un /64, cioè qualsiasi server, dispone di miliardi di indirizzi).
export function attemptKey(ip: string): string {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return `ip:${mapped[1]}`;
  if (!ip.includes(":")) return `ip:${ip}`;
  const [head, tail] = ip.toLowerCase().split("%")[0].split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(8 - h.length - t.length, 0)).fill("0"), ...t];
  const prefix = groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16));
  return `ip:${prefix.join(":")}::/64`;
}

export function maskIp(ip: string): string {
  if (ip.includes(".")) return ip.split(".").slice(0, 3).join(".") + ".x";
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":") + ":…";
  return ip;
}

async function failures(db: D1Database, key: string): Promise<number> {
  const row = await db
    .prepare("SELECT n FROM login_attempts WHERE key = ? AND last > ?")
    .bind(key, clock.now() - WINDOW)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

async function bump(db: D1Database, key: string): Promise<number> {
  const now = clock.now();
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (key, n, last) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET n = CASE WHEN last < ? THEN 1 ELSE n + 1 END, last = excluded.last
       RETURNING n`
    )
    .bind(key, now, now - WINDOW)
    .first<{ n: number }>();
  return row?.n ?? 1;
}

// Da chiamare prima di verificare password o codice. Se `blocked`, non verificare nulla.
export async function beginAttempt(env: Env, request: Request): Promise<Attempt> {
  const db = env.DB;
  const ip = clientIp(request);
  const attempt: Attempt = { ip, key: attemptKey(ip), n: 0, global: 0, blocked: true };
  const knownDevice = await verifySigned(request, env, "device");
  // Lettura preliminare: con il limite già raggiunto si risponde senza scrivere nulla.
  if ((await failures(db, attempt.key)) >= MAX_PER_IP) return attempt;
  if (!knownDevice && (await failures(db, GLOBAL_KEY)) >= MAX_GLOBAL) return attempt;
  attempt.n = await bump(db, attempt.key);
  if (attempt.n > MAX_PER_IP) return attempt;
  if (!knownDevice) {
    attempt.global = await bump(db, GLOBAL_KEY);
    if (attempt.global > MAX_GLOBAL) return attempt;
  }
  attempt.blocked = false;
  return attempt;
}

// Registro: solo il primo errore di ogni IP nella finestra e i momenti del blocco, non ogni errore.
export async function attemptFailed(db: D1Database, attempt: Attempt, what: string): Promise<void> {
  const ip = maskIp(attempt.ip);
  const minutes = WINDOW / MINUTE;
  if (attempt.n === 1) await log(db, "warn", `Accesso: ${what} (IP ${ip})`);
  if (attempt.n === MAX_PER_IP) await log(db, "warn", `Accesso: troppi tentativi sbagliati dall'IP ${ip}, bloccato per ${minutes} minuti`);
  if (attempt.global === MAX_GLOBAL)
    await log(db, "warn", `Accesso: troppi tentativi sbagliati in totale, accesso bloccato per ${minutes} minuti (tranne dai dispositivi già usati per entrare)`);
}

// Verifica riuscita: il tentativo non conta. Ad accesso completato si azzera il contatore dell'IP.
export async function attemptSucceeded(db: D1Database, attempt: Attempt, loginComplete = false): Promise<void> {
  if (loginComplete) await db.prepare("DELETE FROM login_attempts WHERE key = ?").bind(attempt.key).run();
  else await db.prepare("UPDATE login_attempts SET n = n - 1 WHERE key = ? AND n > 0").bind(attempt.key).run();
  if (attempt.global) await db.prepare("UPDATE login_attempts SET n = n - 1 WHERE key = ? AND n > 0").bind(GLOBAL_KEY).run();
}

// Pulizia notturna: i contatori fuori dalla finestra non servono più.
export async function forgetOldAttempts(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM login_attempts WHERE last < ?").bind(clock.now() - WINDOW).run();
}
