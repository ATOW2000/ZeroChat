import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureInit, getMode, listRules, saveRule } from "../src/db";
import { EXAMPLE_RULE } from "../src/rules";
import type { Env } from "../src/types";
import { browser, FakeInstagram, makeEnv } from "./helpers";

let env: Env;
const { call, post, login } = browser(() => env);

beforeEach(async () => {
  env = makeEnv();
  vi.stubGlobal("fetch", new FakeInstagram().fetch);
  await ensureInit(env);
});

afterEach(() => vi.unstubAllGlobals());

describe("dashboard", () => {
  it("senza accesso rimanda al login; webhook e privacy restano pubblici", async () => {
    expect((await call("/")).status).toBe(303);
    expect((await call("/")).headers.get("location")).toBe("/login");
    expect((await call("/privacy")).status).toBe(200);
    expect((await call("/data-deletion")).status).toBe(200);
  });

  it("l'aspetto si sceglie tra tre temi e vale anche per il login", async () => {
    const cookie = await login();
    const home = await (await call("/", { headers: { cookie } })).text();
    expect(home).toContain('name="theme" value="orange" class="active"');
    expect(home).toContain("Share Tech Mono\",ui-monospace"); // tema Orange Way

    for (const [id, marker] of [["glass", "backdrop-filter:blur(30px)"], ["classic", "--o:#ff6a00"]] as const) {
      const res = await post("/theme", { theme: id }, cookie);
      expect(res.headers.get("location")).toBe("/?ok=theme");
      const page = await (await call("/", { headers: { cookie } })).text();
      expect(page).toContain(marker);
      expect(page).toContain(`name="theme" value="${id}" class="active"`);
      expect(page).toContain("Zero<span>Chat</span>"); // il logo resta
      expect(await (await call("/login")).text()).toContain(marker);
    }

    await post("/theme", { theme: "<script>" }, cookie);
    expect(await (await call("/", { headers: { cookie } })).text()).toContain("--o:#ff6a00"); // valore non valido: resta il tema scelto
    expect((await call("/theme", { method: "POST", headers: { cookie, origin: "https://evil.example" }, body: new URLSearchParams({ theme: "glass" }) })).status).toBe(403);
  });

  it("i font della dashboard sono serviti dal bot, senza login", async () => {
    for (const name of ["tomorrow-900i", "tomorrow-800i", "share-tech-mono"]) {
      const res = await call(`/fonts/${name}.woff2`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("font/woff2");
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("wOF2");
    }
    expect((await call("/fonts/nope.woff2")).status).toBe(404);
    expect((await call("/fonts/constructor")).status).toBe(404);
  });

  it("le pagine pubbliche usano il nome account di IG_USERNAME (escapato)", async () => {
    env = { ...env, IG_USERNAME: "altro.account<x>" };
    for (const path of ["/privacy", "/data-deletion"]) {
      const body = await (await call(path)).text();
      expect(body).toContain("@altro.account&lt;x&gt;");
      expect(body).not.toContain("mio.account");
      expect(body).not.toContain("<x>");
    }
  });

  it("password sbagliata: 401; giusta: dashboard con la regola GUIDE", async () => {
    const bad = await post("/login", { password: "no" });
    expect(bad.status).toBe(401);
    const cookie = await login();
    const home = await call("/", { headers: { cookie } });
    expect(home.status).toBe(200);
    const html = await home.text();
    expect(html).toContain("Guida gratuita");
    expect(html).toContain("Modalità prova");
  });

  it("blocca il login dopo 10 tentativi sbagliati", async () => {
    for (let i = 0; i < 10; i++) await post("/login", { password: "no" });
    const blocked = await post("/login", { password: "password-dashboard" });
    expect(blocked.status).toBe(429);
  });

  it("rifiuta le modifiche che non arrivano dalla dashboard (CSRF)", async () => {
    const cookie = await login();
    const res = await call("/mode", { method: "POST", headers: { cookie, origin: "https://sito-cattivo.example" }, body: new URLSearchParams({ mode: "live" }) });
    expect(res.status).toBe(403);
    expect(await getMode(env.DB)).toBe("dry_run");
  });

  it("crea, valida, modifica, spegne ed elimina una regola", async () => {
    const cookie = await login();
    const invalid = await post("/rules/new", { name: "", keywords: "", message: "", button_title: "Titolo troppo lungo per il bottone" }, cookie);
    expect(invalid.status).toBe(422);
    expect(await invalid.text()).toContain("Inserisci almeno una parola chiave");

    const created = await post("/rules/new", {
      name: "Corso SEO",
      keywords: "AI SEO, seo",
      match_type: "contains",
      comments: "on",
      message: "Ecco il corso:",
      button_title: "Apri il corso",
      button_url: "https://example.com/seo",
      success_replies: "Inviato 📩\nGuarda i DM",
      fallback_replies: "@{username} scrivimi {keyword} in DM",
      enabled: "on",
    }, cookie);
    expect(created.status).toBe(303);
    let rules = await listRules(env.DB);
    const seo = rules.find((r) => r.name === "Corso SEO")!;
    expect(seo).toMatchObject({ keywords: ["AI SEO", "seo"], comments: true, dms: false, posts: [], success_replies: ["Inviato 📩", "Guarda i DM"] });

    await post(`/rules/${seo.id}/toggle`, {}, cookie);
    expect((await listRules(env.DB)).find((r) => r.id === seo.id)!.enabled).toBe(false);

    await post(`/rules/${seo.id}/delete`, {}, cookie);
    rules = await listRules(env.DB);
    expect(rules.find((r) => r.id === seo.id)).toBeUndefined();
  });

  it("il tester mostra quale regola risponde e cosa verrebbe inviato", async () => {
    const cookie = await login();
    const html = await (await call("/?test=Mi+mandi+la+GUIDE%3F&channel=comment", { headers: { cookie } })).text();
    expect(html).toContain("Risponde la regola “Guida gratuita”");
    expect(html).toContain("Ecco la guida che hai chiesto");
    const none = await (await call("/?test=ciao&channel=comment", { headers: { cookie } })).text();
    expect(none).toContain("Nessuna regola attiva");
  });

  it("il tester spiega perché una regola non risponde", async () => {
    const cookie = await login();
    await post("/rules/new", { name: "Info", keywords: "INFO", match_type: "exact", dms: "on", message: "ciao", enabled: "on" }, cookie);
    const asComment = await (await call("/?test=INFO&channel=comment", { headers: { cookie } })).text();
    expect(asComment).toContain("risponde solo ai DM");
    const loose = await (await call("/?test=voglio+info&channel=dm", { headers: { cookie } })).text();
    expect(loose).toContain("solo la parola esatta");
    const ok = await (await call("/?test=info!&channel=dm", { headers: { cookie } })).text();
    expect(ok).toContain("Risponde la regola “Info”");
  });

  it("selezionare dei post limita la regola a quei post, e il tester lo segnala", async () => {
    const cookie = await login();
    await post("/rules/new", { name: "Solo un post", keywords: "PROMO", comments: "on", message: "ciao", posts: ["POST-1"], enabled: "on" }, cookie);
    const rule = (await listRules(env.DB)).find((r) => r.name === "Solo un post")!;
    expect(rule.posts).toEqual(["POST-1"]);
    const html = await (await call("/?test=PROMO&channel=comment", { headers: { cookie } })).text();
    expect(html).toContain("Risponde la regola “Solo un post”");
    expect(html).toContain("vale solo sui 1 post scelti");

    await post("/rules/new", { name: "Tutti", keywords: "ALTRO", comments: "on", message: "ciao", enabled: "on" }, cookie);
    expect((await listRules(env.DB)).find((r) => r.name === "Tutti")!.posts).toEqual([]);
  });

  it("i testi inseriti vengono mostrati in modo sicuro (niente HTML eseguibile)", async () => {
    const cookie = await login();
    await post("/rules/new", { name: "<script>alert(1)</script>", keywords: "x", comments: "on", message: "ciao", enabled: "on" }, cookie);
    const html = await (await call("/", { headers: { cookie } })).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("la conferma di eliminazione non contiene il nome della regola (niente script iniettabili)", async () => {
    const cookie = await login();
    await post("/rules/new", { name: "x');alert(1);('", keywords: "x", comments: "on", message: "ciao", enabled: "on" }, cookie);
    const html = await (await call("/", { headers: { cookie } })).text();
    const handlers = html.match(/onsubmit="[^"]*"/g) ?? [];
    expect(handlers.length).toBeGreaterThan(0);
    expect(handlers.some((h) => h.includes("alert"))).toBe(false);
  });

  it('"Esci" chiude la sessione: il vecchio cookie non vale più', async () => {
    const cookie = await login();
    expect((await call("/", { headers: { cookie } })).status).toBe(200);
    await post("/logout", {}, cookie);
    expect((await call("/", { headers: { cookie } })).status).toBe(303);
  });

  it("il blocco del login vale per indirizzo IP", async () => {
    const from = (ip: string, password: string) => post("/login", { password }, "", { "cf-connecting-ip": ip });
    for (let i = 0; i < 10; i++) await from("1.1.1.1", "no");
    expect((await from("1.1.1.1", "password-dashboard")).status).toBe(429);
    expect((await from("2.2.2.2", "password-dashboard")).status).toBe(303);
  });

  it('login da un browser che manda Origin "null": vale Sec-Fetch-Site', async () => {
    const asBrowser = (site: string) =>
      call("/login", {
        method: "POST",
        headers: { origin: "null", "sec-fetch-site": site },
        body: new URLSearchParams({ password: "password-dashboard" }),
      });
    expect((await asBrowser("same-origin")).status).toBe(303);
    expect((await asBrowser("cross-site")).status).toBe(403);
  });

  it("cambia modalità", async () => {
    const cookie = await login();
    await post("/mode", { mode: "live" }, cookie);
    expect(await getMode(env.DB)).toBe("live");
  });

  it("in HTTP rimanda alla stessa pagina in HTTPS, tranne in locale", async () => {
    const res = await call("http://bot.example.com/login?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://bot.example.com/login?x=1");
    expect((await call("http://bot.example.com/webhook", { method: "POST", body: "{}" })).status).toBe(301);
    expect((await call("http://localhost:8787/health")).status).toBe(200);
    expect((await call("http://127.0.0.1:8787/health")).status).toBe(200);
  });
});

describe("limiti delle regole", () => {
  const base = { name: "Limiti", message: "ciao", enabled: "on" };

  it("si controllano quando si salva o si importa una regola", async () => {
    const cookie = await login();
    const many = Array.from({ length: 51 }, (_, i) => `parola${i}`);
    const tooManyKeywords = await post("/rules/new", { ...base, comments: "on", keywords: many.join("\n") }, cookie);
    expect(tooManyKeywords.status).toBe(422);
    expect(await tooManyKeywords.text()).toContain("al massimo 50 parole chiave");

    // Solo DM: il limite dei 640 caratteri insieme al messaggio non vale, quello del secondo messaggio sì.
    const longFollowUp = await post("/rules/new", { ...base, dms: "on", keywords: "INFO", follow_up: "x".repeat(1001) }, cookie);
    expect(longFollowUp.status).toBe(422);
    expect(await longFollowUp.text()).toContain("al massimo 1000 caratteri");
    expect((await post("/rules/new", { ...base, dms: "on", keywords: "INFO", follow_up: "x".repeat(1000) }, cookie)).status).toBe(303);

    const replies = Array.from({ length: 21 }, (_, i) => `Inviato ${i}`).join("\n");
    const tooManyReplies = await post("/rules/new", { ...base, comments: "on", keywords: "X", success_replies: replies }, cookie);
    expect(tooManyReplies.status).toBe(422);
    expect(await tooManyReplies.text()).toContain("contenerne al massimo 20");

    const before = (await listRules(env.DB)).length;
    const json = JSON.stringify([{ ...EXAMPLE_RULE, keywords: many }]);
    expect((await post("/rules/import", { json }, cookie)).headers.get("location")).toBe("/?ok=import-error");
    expect(await listRules(env.DB)).toHaveLength(before);
  });

  it("una regola già salvata che li supera si carica e si vede lo stesso", async () => {
    const cookie = await login();
    const keywords = Array.from({ length: 60 }, (_, i) => `vecchia${i}`);
    const id = await saveRule(env.DB, { ...EXAMPLE_RULE, name: "Regola vecchia", keywords, follow_up: "y".repeat(1500), dms: true, comments: false });
    expect((await listRules(env.DB)).find((r) => r.id === id)!.keywords).toHaveLength(60);
    expect(await (await call("/", { headers: { cookie } })).text()).toContain("Regola vecchia");
    expect((await call(`/rules/${id}`, { headers: { cookie } })).status).toBe(200);
  });
});
