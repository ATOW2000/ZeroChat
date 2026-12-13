import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { CLEANUP_CRON } from "../src/index";
import { attemptKey, changePassword } from "../src/auth";
import { ensureInit, getSetting } from "../src/db";
import { base32Decode, base32Encode, hmacHex, hotp, randomBytes, TOTP_STEP_MS } from "../src/crypto";
import { DAY, MINUTE } from "../src/util";
import type { Env } from "../src/types";
import { browser, cookiesOf, FakeInstagram, makeEnv } from "./helpers";

const T0 = Date.parse("2026-12-12T21:00:10Z");
let env: Env;
const { call, post, login } = browser(() => env);
const from = (ip: string, password: string, cookie = "") => post("/login", { password }, cookie, { "cf-connecting-ip": ip });
const statuses = (responses: Response[]) => responses.map((r) => r.status).sort((a, b) => a - b);
const count = (list: number[], status: number) => list.filter((s) => s === status).length;

async function codeNow(secret: Uint8Array): Promise<string> {
  return hotp(secret, Math.floor(Date.now() / TOTP_STEP_MS));
}

async function enable2fa(cookie: string): Promise<{ secret: Uint8Array; recovery: string[]; cookie: string }> {
  const setup = await (await call("/security/2fa", { headers: { cookie } })).text();
  expect(setup).toContain("<svg");
  const key = setup.match(/letter-spacing:1px">([A-Z2-7 ]+)<\/code>/)![1];
  const secret = base32Decode(key);
  const res = await post("/security/2fa", { code: await codeNow(secret) }, cookie);
  expect(res.status).toBe(200);
  const html = await res.text();
  const recovery = html.slice(html.indexOf("<body>")).match(/[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}/g)!; // solo il corpo: il CSS contiene nomi di font simili
  return { secret, recovery, cookie: cookiesOf(res) };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  env = makeEnv();
  vi.stubGlobal("fetch", new FakeInstagram().fetch);
  await ensureInit(env);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("codici TOTP", () => {
  it("rispetta i vettori di prova dell'RFC 6238", async () => {
    const secret = new TextEncoder().encode("12345678901234567890");
    expect(await hotp(secret, Math.floor(59 / 30), 8)).toBe("94287082");
    expect(await hotp(secret, Math.floor(1111111109 / 30), 8)).toBe("07081804");
    expect(await hotp(secret, Math.floor(1234567890 / 30), 8)).toBe("89005924");
  });

  it("base32 andata e ritorno", () => {
    const bytes = randomBytes(20);
    expect([...base32Decode(base32Encode(bytes))]).toEqual([...bytes]);
    expect(base32Encode(new TextEncoder().encode("foobar"))).toBe("MZXW6YTBOI");
  });
});

describe("password", () => {
  it("si cambia dalla dashboard; la vecchia e le altre sessioni smettono di valere", async () => {
    const cookie = await login();
    expect((await (await call("/security", { headers: { cookie } })).text())).toContain("password iniziale");

    expect((await post("/security/password", { current: "sbagliata", new: "una-frase-lunga-nuova", confirm: "una-frase-lunga-nuova" }, cookie)).status).toBe(401);
    expect((await post("/security/password", { current: "password-dashboard", new: "corta", confirm: "corta" }, cookie)).status).toBe(400);
    expect((await post("/security/password", { current: "password-dashboard", new: "una-frase-lunga-nuova", confirm: "diversa-diversa-1" }, cookie)).status).toBe(400);

    const changed = await post("/security/password", { current: "password-dashboard", new: "una-frase-lunga-nuova", confirm: "una-frase-lunga-nuova" }, cookie);
    expect(changed.status).toBe(303);
    const newCookie = cookiesOf(changed);
    expect((await call("/", { headers: { cookie: newCookie } })).status).toBe(200);
    expect((await call("/", { headers: { cookie } })).status).toBe(303); // vecchia sessione chiusa

    expect((await post("/login", { password: "password-dashboard" })).status).toBe(401);
    expect((await post("/login", { password: "una-frase-lunga-nuova" })).status).toBe(303);

    const stored = await env.DB.prepare("SELECT value FROM settings WHERE key = 'password_hash'").first<{ value: string }>();
    expect(stored!.value).not.toContain("una-frase-lunga-nuova"); // solo l'impronta
  });
});

describe("verifica in due passaggi", () => {
  it("con un tema diverso dal predefinito la pagina dei codici tiene il cookie di sessione", async () => {
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('theme', 'glass')").run();
    const first = await login();
    const { recovery, cookie } = await enable2fa(first);
    expect(recovery).toHaveLength(8);
    expect(cookie).toContain("__Host-zc_session=");
    expect((await call("/", { headers: { cookie } })).status).toBe(200);
  });

  it("dopo l'attivazione serve il codice; un codice già usato non vale", async () => {
    const first = await login();
    const { secret, recovery } = await enable2fa(first);
    expect(recovery).toHaveLength(8);
    expect((await call("/", { headers: { cookie: first } })).status).toBe(303); // l'attivazione chiude le altre sessioni

    const pwOk = await post("/login", { password: "password-dashboard" });
    expect(pwOk.headers.get("location")).toBe("/login/2fa");
    const pending = cookiesOf(pwOk);
    expect((await call("/", { headers: { cookie: pending } })).status).toBe(303); // la sola password non basta

    expect((await post("/login/2fa", { code: "000000" }, pending)).status).toBe(401);
    // Il codice usato per attivare la 2FA non vale più (stesso passo di 30 secondi).
    expect((await post("/login/2fa", { code: await codeNow(secret) }, pending)).status).toBe(401);

    vi.setSystemTime(Date.now() + TOTP_STEP_MS);
    const ok = await post("/login/2fa", { code: await codeNow(secret) }, pending);
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/");
    expect((await call("/", { headers: { cookie: cookiesOf(ok) } })).status).toBe(200);
  });

  it("un codice di recupero funziona una volta sola", async () => {
    const first = await login();
    const { recovery } = await enable2fa(first);
    const pending = await login();
    expect((await post("/login/2fa", { code: recovery[0].toUpperCase() }, pending)).status).toBe(303);
    const pending2 = await login();
    expect((await post("/login/2fa", { code: recovery[0] }, pending2)).status).toBe(401);
  });

  it("si disattiva solo con password e codice", async () => {
    const first = await login();
    const { secret, cookie } = await enable2fa(first);
    vi.setSystemTime(Date.now() + TOTP_STEP_MS);
    expect((await post("/security/2fa/disable", { password: "sbagliata", code: await codeNow(secret) }, cookie)).status).toBe(401);
    vi.setSystemTime(Date.now() + TOTP_STEP_MS);
    const off = await post("/security/2fa/disable", { password: "password-dashboard", code: await codeNow(secret) }, cookie);
    expect(off.status).toBe(303);
    expect((await post("/login", { password: "password-dashboard" })).headers.get("location")).toBe("/");
  });

  it("i codici sbagliati contano per il blocco dei tentativi", async () => {
    const first = await login();
    await enable2fa(first);
    const pending = await login();
    for (let i = 0; i < 10; i++) await post("/login/2fa", { code: "111111" }, pending);
    expect((await post("/login/2fa", { code: "222222" }, pending)).status).toBe(429);
  });

  it("due richieste simultanee con lo stesso codice: ne passa una sola", async () => {
    const { secret, recovery } = await enable2fa(await login());
    vi.setSystemTime(Date.now() + TOTP_STEP_MS);
    const pending = await login();
    const code = await codeNow(secret);
    expect(statuses(await Promise.all([post("/login/2fa", { code }, pending), post("/login/2fa", { code }, pending)]))).toEqual([303, 401]);
    const both = await Promise.all([post("/login/2fa", { code: recovery[1] }, pending), post("/login/2fa", { code: recovery[1] }, pending)]);
    expect(statuses(both)).toEqual([303, 401]);
    expect(JSON.parse((await getSetting(env.DB, "recovery_codes"))!)).toHaveLength(7);
  });
});

describe("accesso", () => {
  it("le pagine protette hanno le intestazioni di sicurezza; i cookie sono __Host-, HttpOnly e Strict", async () => {
    const res = await call("/login");
    expect(res.headers.get("strict-transport-security")).toContain("max-age");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    const [session, device] = (await post("/login", { password: "password-dashboard" })).headers.getSetCookie();
    expect(session).toMatch(/^__Host-zc_session=.*; Path=\/; HttpOnly; Secure; SameSite=Strict/);
    expect(device).toMatch(/^__Host-zc_device=.*; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000$/);
  });

  it("tentativi sbagliati in parallelo dallo stesso IP: se ne verificano al massimo 10", async () => {
    const results = statuses(await Promise.all(Array.from({ length: 30 }, () => from("5.5.5.5", "sbagliata"))));
    expect(count(results, 401)).toBe(10);
    expect(count(results, 429)).toBe(20);
    expect((await from("5.5.5.5", "password-dashboard")).status).toBe(429);
  });

  it("tentativi sbagliati in parallelo da molti IP: se ne verificano al massimo 100 in totale", async () => {
    const results = statuses(await Promise.all(Array.from({ length: 130 }, (_, i) => from(`10.0.${i >> 4}.${i & 15}`, "sbagliata"))));
    expect(count(results, 401)).toBe(100);
    expect((await from("6.6.6.6", "password-dashboard")).status).toBe(429);
  });

  it("codici 2FA sbagliati in parallelo: se ne verificano al massimo 10", async () => {
    await enable2fa(await login());
    const pending = await login();
    const results = statuses(await Promise.all(Array.from({ length: 25 }, (_, i) => post("/login/2fa", { code: String(100000 + i) }, pending))));
    expect(count(results, 401)).toBe(10);
    expect(count(results, 429)).toBe(15);
  });

  it("IPv6: il limite per IP vale per tutta la rete /64", async () => {
    expect(attemptKey("2001:db8:1:2::1")).toBe("ip:2001:db8:1:2::/64");
    expect(attemptKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).toBe("ip:2001:db8:1:2::/64");
    expect(attemptKey("2001:db8::")).toBe("ip:2001:db8:0:0::/64");
    expect(attemptKey("::ffff:203.0.113.7")).toBe("ip:203.0.113.7");
    expect(attemptKey("203.0.113.7")).toBe("ip:203.0.113.7");
    for (let i = 1; i <= 10; i++) await from(`2001:db8:1:2:${i.toString(16)}::${i}`, "sbagliata");
    expect((await from("2001:db8:1:2:ffff::9", "password-dashboard")).status).toBe(429);
    expect((await from("2001:db8:1:3::1", "password-dashboard")).status).toBe(303);
  });

  it("il cookie del dispositivo noto esenta dal limite totale, mai da quello per IP", async () => {
    const device = (await login("password-dashboard", { "cf-connecting-ip": "9.9.9.9" })).split("; ").find((c) => c.startsWith("__Host-zc_device="))!;
    expect(device).toBeTruthy();
    for (let i = 0; i < 100; i++) expect((await from(`10.1.${i >> 4}.${i & 15}`, "sbagliata")).status).toBe(401);

    expect((await from("8.8.8.8", "password-dashboard")).status).toBe(429); // senza cookie: blocco totale
    expect((await from("8.8.8.8", "password-dashboard", device)).status).toBe(303);
    expect((await from("8.8.4.4", "password-dashboard", device.slice(0, -1) + (device.endsWith("0") ? "1" : "0"))).status).toBe(429); // firma falsa

    for (let i = 0; i < 10; i++) await from("7.7.7.7", "sbagliata", device);
    expect((await from("7.7.7.7", "password-dashboard", device)).status).toBe(429); // il limite per IP resta
  });

  it("un cookie firmato senza il pepe o con una scadenza troppo lontana non vale", async () => {
    await login();
    const secret = (await getSetting(env.DB, "session_secret"))!;
    const tag = (await hmacHex("pw", "password-dashboard")).slice(0, 16);
    const key = await hmacHex(env.AUTH_PEPPER!, `session-key:${secret}`);
    const forge = async (signingKey: string, kind: string, exp: number, name: string) =>
      `${name}=${exp}.${await hmacHex(signingKey, `${kind}:${exp}:1:${tag}`)}`;
    const home = async (cookie: string) => (await call("/", { headers: { cookie } })).status;

    const soon = Date.now() + DAY;
    expect(await home(await forge(key, "session", soon, "__Host-zc_session"))).toBe(200); // controllo: la chiave giusta funziona
    expect(await home(await forge(secret, "session", soon, "__Host-zc_session"))).toBe(303); // solo il database, senza pepe
    expect(await home(await forge(key, "session", Date.now() + 3650 * DAY, "__Host-zc_session"))).toBe(303); // fra dieci anni

    const pending = async (exp: number) => (await call("/login/2fa", { headers: { cookie: await forge(key, "pending-2fa", exp, "__Host-zc_2fa") } })).status;
    expect(await pending(Date.now() + 4 * MINUTE)).toBe(200);
    expect(await pending(Date.now() + 60 * MINUTE)).toBe(303);

    const farDevice = `__Host-zc_device=${Date.now() + 3650 * DAY}.${await hmacHex(key, `device:${Date.now() + 3650 * DAY}`)}`;
    for (let i = 0; i < 100; i++) await from(`10.2.${i >> 4}.${i & 15}`, "sbagliata");
    expect((await from("8.8.8.8", "password-dashboard", farDevice)).status).toBe(429);
  });

  it("nel registro solo il primo errore di un IP e il blocco, non ogni tentativo", async () => {
    for (let i = 0; i < 15; i++) await from("4.4.4.4", "sbagliata");
    const { results } = await env.DB.prepare("SELECT message FROM activity WHERE message LIKE 'Accesso%' ORDER BY id").all<{ message: string }>();
    expect(results.map((r) => r.message)).toEqual([
      "Accesso: password sbagliata (IP 4.4.4.x)",
      "Accesso: troppi tentativi sbagliati dall'IP 4.4.4.x, bloccato per 15 minuti",
    ]);
  });

  it("la pulizia notturna cancella i contatori dei tentativi scaduti", async () => {
    for (let i = 0; i < 3; i++) await from("1.1.1.1", "sbagliata");
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    await from("2.2.2.2", "sbagliata");
    await worker.scheduled({ cron: CLEANUP_CRON, scheduledTime: Date.now(), noRetry() {} } as ScheduledController, env);
    const { results } = await env.DB.prepare("SELECT key FROM login_attempts ORDER BY key").all<{ key: string }>();
    expect(results.map((r) => r.key)).toEqual(["global", "ip:2.2.2.2"]);
  });

  it("la password iniziale troppo corta non vale; dopo il cambio conta solo la nuova", async () => {
    env = makeEnv({ DASHBOARD_PASSWORD: "corta-123" });
    const res = await post("/login", { password: "corta-123" });
    expect(res.status).toBe(503);
    const html = await res.text();
    expect(html).toContain("almeno 12 caratteri");
    expect(html).toContain(".dev.vars");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts").first<{ n: number }>()).toEqual({ n: 0 });

    await changePassword(env, "una-frase-lunga-nuova");
    expect((await post("/login", { password: "corta-123" })).status).toBe(401);
    expect((await post("/login", { password: "una-frase-lunga-nuova" })).status).toBe(303);
  });
});
