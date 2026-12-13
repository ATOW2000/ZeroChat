import type { Env, Job, Mode, Rule, RuleInput } from "./types";
import {
  deleteRule,
  ensureInit,
  getMode,
  getRule,
  getSetting,
  listMedia,
  listRules,
  log,
  recentActivity,
  saveRule,
  setMode,
  setSetting,
  toggleRule,
  type MediaRow,
} from "./db";
import { explainNoMatch, findRule } from "./match";
import { commentDmText } from "./queue";
import { readUsage, usagePercent, BUDGET_STOP } from "./budget";
import { POLL_EVERY, refreshMedia } from "./poller";
import { LIMITS, NEW_RULE_DEFAULTS, ruleFromForm, validateRule, type RuleFormValues } from "./rules";
import { isAuthenticated, isSameOrigin, logoutEverywhere } from "./auth";
import { handleLoginRoutes, handleSecurityRoutes, securityWarnings } from "./security";
import { DEFAULT_THEME, flashBanner, isThemeId, layout, page, redirect, THEME_IDS, THEMES } from "./ui";
import { clock, esc, fill, fmtDateTime, fmtTime, MINUTE, truncate } from "./util";

// ---------- Router ----------

export async function handleDashboard(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === "/login" || path === "/login/2fa") {
    await ensureInit(env);
    const res = await handleLoginRoutes(request, env, path);
    if (res) return res;
  }

  if (!(await isAuthenticated(request, env))) {
    return method === "GET" ? redirect("/login") : new Response("Unauthorized", { status: 401 });
  }
  if (method === "POST" && !isSameOrigin(request)) return new Response("Forbidden", { status: 403 });

  await ensureInit(env);
  const db = env.DB;

  if (path === "/logout" && method === "POST") return redirect("/login", [await logoutEverywhere(env)]);

  if (path === "/" && method === "GET") return page(await homePage(env, url));

  const security = await handleSecurityRoutes(request, env, path);
  if (security) return security;

  if (path === "/mode" && method === "POST") {
    const value = String((await request.formData()).get("mode") ?? "");
    if (value === "live" || value === "dry_run" || value === "paused") {
      await setMode(db, value, value === "paused" ? "Messo in pausa dalla dashboard." : undefined);
      await log(db, "info", `Modalità cambiata dalla dashboard: ${MODE_LABEL[value]}`);
    }
    return redirect("/?ok=mode");
  }

  if (path === "/theme" && method === "POST") {
    const value = String((await request.formData()).get("theme") ?? "");
    if (isThemeId(value)) {
      await setSetting(db, "theme", value);
      await log(db, "info", `Aspetto della dashboard: ${THEMES[value].label}`);
    }
    return redirect("/?ok=theme");
  }

  if (path === "/rules/export" && method === "GET") {
    const rules = (await listRules(db)).map(({ id, position, ...rest }) => rest);
    return new Response(JSON.stringify(rules, null, 2), {
      headers: { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="zerochat-regole.json"' },
    });
  }

  if (path === "/rules/import" && method === "POST") {
    try {
      const parsed = JSON.parse(String((await request.formData()).get("json") ?? ""));
      if (!Array.isArray(parsed)) throw new Error("non è un elenco");
      const rules = parsed.map((r: any) =>
        ruleFromForm({
          ...r,
          keywords: (r.keywords ?? []).join("\n"),
          success_replies: (r.success_replies ?? []).join("\n"),
          fallback_replies: (r.fallback_replies ?? []).join("\n"),
          posts: r.posts ?? [],
        })
      );
      if (rules.some((r) => validateRule(r).length)) throw new Error("regola non valida");
      for (const r of rules) await saveRule(db, r);
      await log(db, "info", `Importate ${rules.length} regole dalla dashboard`);
      return redirect("/?ok=imported");
    } catch {
      return redirect("/?ok=import-error");
    }
  }

  if (path === "/media/refresh" && method === "POST") {
    const back = String((await request.formData()).get("back") ?? "/");
    const target = /^\/rules\/(new|\d+)$/.test(back) ? back : "/";
    try {
      const n = await refreshMedia(env);
      await log(db, "info", `Elenco post aggiornato dalla dashboard (${n} post)`);
      return redirect(`${target}?ok=media`);
    } catch (e) {
      await log(db, "warn", `Aggiornamento elenco post non riuscito: ${(e as Error).message}`);
      return redirect(`${target}?ok=media-error`);
    }
  }

  const ruleMatch = path.match(/^\/rules\/(new|\d+)(?:\/(toggle|delete))?$/);
  if (ruleMatch) {
    const id = ruleMatch[1] === "new" ? undefined : Number(ruleMatch[1]);
    const action = ruleMatch[2];
    if (action === "toggle" && method === "POST" && id) {
      await toggleRule(db, id);
      return redirect("/?ok=toggled");
    }
    if (action === "delete" && method === "POST" && id) {
      const rule = await getRule(db, id);
      await deleteRule(db, id);
      if (rule) await log(db, "info", `Regola eliminata: "${rule.name}"`);
      return redirect("/?ok=deleted");
    }
    if (!action && method === "GET") {
      const rule = id ? await getRule(db, id) : null;
      if (id && !rule) return redirect("/");
      return page(ruleFormPage(rule ?? null, await listMedia(db), [], url.searchParams.get("ok")));
    }
    if (!action && method === "POST") {
      const form = await request.formData();
      const values: RuleFormValues = Object.fromEntries([...form.keys()].map((k) => [k, form.get(k)]));
      values.posts = form.getAll("posts");
      const input = ruleFromForm(values);
      const errors = validateRule(input);
      if (errors.length) return page(ruleFormPage({ ...input, id }, await listMedia(db), errors), 422);
      const savedId = await saveRule(db, input, id);
      await log(db, "info", `Regola ${id ? "modificata" : "creata"}: "${input.name}"`);
      return redirect(`/?ok=saved#regola-${savedId}`);
    }
  }

  return page(layout("Pagina non trovata", `<div class="card"><p>Pagina non trovata. <a href="/">Torna alla dashboard</a></p></div>`), 404);
}

// ---------- Pagine ----------

const MODE_LABEL: Record<Mode, string> = { live: "Live", dry_run: "Prova", paused: "Pausa" };

type JobRow = Pick<Job, "kind" | "username" | "user_id" | "text" | "status" | "result" | "updated_at" | "dry">;

const STATUS_LABEL: Record<string, string> = {
  pending: "In attesa",
  processing: "In invio",
  done: "Fatto",
  skipped: "Saltato",
  failed: "Fallito",
};

async function homePage(env: Env, url: URL): Promise<string> {
  const db = env.DB;
  const [mode, pauseReason, pausedUntil, startedAt, lastPoll, usage, pct, rules, activity, savedTheme] = await Promise.all([
    getMode(db),
    getSetting(db, "pause_reason"),
    getSetting(db, "paused_until"),
    getSetting(db, "started_at"),
    getSetting(db, "last_poll_at"),
    readUsage(db),
    usagePercent(db),
    listRules(db),
    recentActivity(db, 40),
    getSetting(db, "theme"),
  ]);
  const theme = isThemeId(savedTheme) ? savedTheme : DEFAULT_THEME;
  const { results: counts } = await db.prepare("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status").all<{ status: string; n: number }>();
  const count = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
  const { results: jobs } = await db
    .prepare("SELECT kind, username, user_id, text, status, result, updated_at, dry FROM jobs ORDER BY updated_at DESC LIMIT 15")
    .all<JobRow>();

  const banners: string[] = [];
  const ok = url.searchParams.get("ok");
  banners.push(await securityWarnings(env));
  banners.push(flashBanner(ok));
  if (mode === "paused") banners.push(`<div class="banner err">Bot in pausa. ${esc(pauseReason ?? "")}</div>`);
  if (mode === "dry_run") banners.push(`<div class="banner info">Modalità prova: il bot non invia nulla, scrive solo nel registro cosa farebbe.</div>`);
  if (Number(pausedUntil) > clock.now()) banners.push(`<div class="banner warn">Limite di Meta raggiunto: invii fermi fino alle ${esc(fmtTime(Number(pausedUntil)))}.</div>`);

  const usageAge = (r?: { at: number }) => (r ? `${Math.round((clock.now() - r.at) / MINUTE)} min fa` : "mai");
  const modeButton = (m: Mode) =>
    `<button name="mode" value="${m}" class="${mode === m ? "active" : ""}"${
      m === "live" && mode !== "live" ? ` onclick="return confirm('Il bot inizierà a rispondere davvero su Instagram. Confermi?')"` : ""
    }>${MODE_LABEL[m]}</button>`;

  return layout(
    "Dashboard",
    `${banners.join("")}
<div class="card"><h2>Modalità</h2>
<form method="post" action="/mode" class="modes">${modeButton("live")}${modeButton("dry_run")}${modeButton("paused")}</form>
<p class="muted" style="margin:10px 0 0">Live risponde davvero. Prova scrive solo nel registro cosa farebbe. Pausa mette in coda senza rispondere.</p></div>

<div class="grid" style="margin-bottom:16px">
<div class="stat"><small>Budget API</small><b${pct >= BUDGET_STOP ? ` style="color:var(--err)"` : ""}>${pct}%</b><small>messaggi ${usage.app?.pct ?? 0}% (${usageAge(usage.app)}) · commenti ${usage.buc?.pct ?? 0}% (${usageAge(usage.buc)})</small></div>
<div class="stat"><small>Coda</small><b>${count("pending") + count("processing")}</b><small>in attesa · ${count("failed")} falliti · ${count("done")} fatti</small></div>
<div class="stat"><small>Attivo dal</small><b style="font-size:17px">${esc(fmtDateTime(Number(startedAt)))}</b><small>ignora tutto ciò che è precedente</small></div>
<div class="stat"><small>Ultimo controllo di riserva</small><b style="font-size:17px">${esc(fmtDateTime(Number(lastPoll)))}</b><small>ogni ${POLL_EVERY / MINUTE} minuti</small></div>
</div>

<div class="card"><div class="cardhead"><h2>Regole</h2><a class="btn primary small" href="/rules/new">+ Nuova regola</a></div>
${rules.length ? rules.map(ruleCard).join("") : `<p class="muted">Nessuna regola. Creane una con “Nuova regola”.</p>`}
<details style="margin-top:12px"><summary>Esporta o importa le regole</summary>
<p><a class="btn small" href="/rules/export">Scarica le regole (JSON)</a></p>
<form method="post" action="/rules/import"><label for="json">Incolla qui un file di regole esportato</label>
<textarea id="json" name="json" placeholder='[{"name": "...", "keywords": ["GUIDE"], ...}]'></textarea>
<p><button class="small">Importa (si aggiungono a quelle esistenti)</button></p></form></details></div>

${testerCard(rules, url)}

<div class="card"><h2>Ultimi commenti e messaggi gestiti</h2>
${
  jobs.length
    ? `<table><tr><th>Quando</th><th>Tipo</th><th>Chi</th><th class="hide-sm">Testo</th><th>Esito</th></tr>${jobs
        .map(
          (j) => `<tr><td>${esc(fmtDateTime(j.updated_at))}</td><td>${j.kind === "dm" ? "DM" : "Commento"}${j.dry ? " · prova" : ""}</td>
<td>${esc(j.username ? "@" + j.username : j.user_id)}</td><td class="hide-sm">${esc(truncate(j.text ?? "", 60))}</td>
<td><b>${esc(STATUS_LABEL[j.status] ?? j.status)}</b><br><small class="muted">${esc(j.result ?? "")}</small></td></tr>`
        )
        .join("")}</table>`
    : `<p class="muted">Ancora niente. Quando qualcuno commenta o scrive una parola chiave, compare qui.</p>`
}</div>

<div class="card"><h2>Registro attività</h2>
<ul class="log">${activity
      .map((a) => `<li class="l-${a.level}"><time>${esc(fmtDateTime(a.at))}</time>${esc(a.message)}</li>`)
      .join("") || `<li class="muted">Vuoto</li>`}</ul></div>

<div class="card"><h2>Aspetto</h2>
<form method="post" action="/theme" class="modes">${THEME_IDS.map(
      (id) => `<button name="theme" value="${id}" class="${theme === id ? "active" : ""}">${esc(THEMES[id].label)}</button>`
    ).join("")}</form>
<p class="muted" style="margin:10px 0 0">Cambia solo la grafica della dashboard, il bot funziona allo stesso modo.</p></div>`,
    true
  );
}

function ruleCard(rule: Rule): string {
  const channels = [rule.comments ? "Commenti" : "", rule.dms ? "DM" : ""].filter(Boolean).join(" + ");
  return `<div class="rule ${rule.enabled ? "" : "off"}" id="regola-${rule.id}">
<h3><span>${esc(rule.name)}</span><span class="chip grey">${rule.enabled ? "Attiva" : "Spenta"}</span></h3>
<div class="chips">${rule.keywords.map((k) => `<span class="chip">${esc(k)}</span>`).join("")}</div>
<div class="muted" style="font-size:14px">${esc(channels)} · ${rule.match_type === "exact" ? "parola esatta" : "contiene la parola"} · ${
    rule.posts.length ? `${rule.posts.length} post scelti` : "tutti i post"
  }${rule.button_url ? ` · bottone “${esc(rule.button_title)}”` : ""}</div>
<div class="actions">
<a class="btn small" href="/rules/${rule.id}">Modifica</a>
<form method="post" action="/rules/${rule.id}/toggle"><button class="small">${rule.enabled ? "Spegni" : "Accendi"}</button></form>
<form method="post" action="/rules/${rule.id}/delete" onsubmit="return confirm('Eliminare questa regola? Non si può annullare.')"><button class="small danger">Elimina</button></form>
</div></div>`;
}

function testerCard(rules: Rule[], url: URL): string {
  const text = url.searchParams.get("test") ?? "";
  const channel = url.searchParams.get("channel") === "dm" ? "dm" : "comment";
  let result = "";
  if (text) {
    const m = findRule(rules, text, channel, null, { ignorePosts: true });
    if (!m) {
      const reasons = explainNoMatch(rules, text, channel);
      result = `<div class="banner warn" style="margin-top:12px">Nessuna regola attiva risponde a questo ${channel === "dm" ? "messaggio" : "commento"}.</div>${
        reasons.length ? `<p class="muted">Perché:</p><ul>${reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""
      }`;
    } else {
      const vars = { username: "nomeutente", keyword: m.keyword };
      const dm = channel === "comment" ? commentDmText(m.rule, vars) : fill(m.rule.message, vars);
      const button = m.rule.button_url ? `<br><span class="btnprev">${esc(m.rule.button_title)} ↗</span>` : "";
      const followUp = channel === "dm" && m.rule.follow_up ? `<p class="muted">Poi, come secondo messaggio:</p><div class="preview">${esc(fill(m.rule.follow_up, vars))}</div>` : "";
      const pub = channel === "comment" && m.rule.success_replies.length
        ? `<p class="muted">Risposta pubblica (una a caso), per esempio:</p><div class="preview">${esc(fill(m.rule.success_replies[0], vars))}</div>` : "";
      const postsNote = channel === "comment" && m.rule.posts.length
        ? `<div class="banner info">Attenzione: questa regola vale solo sui ${m.rule.posts.length} post scelti. Sugli altri post il commento viene ignorato.</div>` : "";
      result = `<div class="banner ok" style="margin-top:12px">Risponde la regola “${esc(m.rule.name)}” (parola chiave “${esc(m.keyword)}”).</div>${postsNote}
<p class="muted">DM che verrebbe inviato:</p><div class="preview">${esc(dm)}${button}</div>${followUp}${pub}`;
    }
  }
  return `<div class="card"><h2>Prova un commento</h2>
<form method="get" action="/"><label for="test">Scrivi un commento o un messaggio di prova</label>
<input type="text" id="test" name="test" value="${esc(text)}" placeholder="es. Mi mandi la GUIDE? 🔥">
<div class="check"><label class="check" style="margin:0"><input type="radio" name="channel" value="comment" ${channel === "comment" ? "checked" : ""}> Commento</label>
<label class="check" style="margin:0"><input type="radio" name="channel" value="dm" ${channel === "dm" ? "checked" : ""}> DM</label></div>
<button>Prova</button></form>${result}<p class="muted" style="margin-bottom:0">Non invia nulla: mostra solo cosa succederebbe.</p></div>`;
}

function ruleFormPage(rule: (RuleInput & { id?: number }) | null, media: MediaRow[], errors: string[], ok?: string | null): string {
  const r: RuleInput & { id?: number } = rule ?? NEW_RULE_DEFAULTS;
  const id = r.id || undefined;
  const action = id ? `/rules/${id}` : "/rules/new";
  const allPosts = r.posts.length === 0;
  const flash = flashBanner(ok);

  const posts = media.length
    ? `<div class="posts">${media
        .map(
          (m) => `<label class="post"><input type="checkbox" name="posts" value="${esc(m.id)}" ${r.posts.includes(m.id) ? "checked" : ""}>
${m.thumbnail_url ? `<img src="${esc(m.thumbnail_url)}" alt="" loading="lazy">` : `<img alt="">`}<span>${esc(truncate(m.caption ?? m.permalink ?? m.id, 40))}</span></label>`
        )
        .join("")}</div>`
    : `<p class="muted">Nessun post caricato: usa “Aggiorna elenco post”.</p>`;

  return layout(
    id ? "Modifica regola" : "Nuova regola",
    `<p><a href="/">← Torna alla dashboard</a></p><h1>${id ? "Modifica regola" : "Nuova regola"}</h1>${flash}
${errors.length ? `<ul class="errors">${errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}
<form method="post" action="${action}" class="card" id="rule-form">
<label for="name">Nome della regola <small>(solo per te)</small></label>
<input type="text" id="name" name="name" value="${esc(r.name)}" maxlength="${LIMITS.name}" required placeholder="es. Guida gratuita">

<label for="keywords">Parole chiave <small>(separate da virgola o una per riga; maiuscole, accenti ed emoji non contano)</small></label>
<textarea id="keywords" name="keywords" required placeholder="GUIDE&#10;GUIDA">${esc(r.keywords.join("\n"))}</textarea>

<label>Come deve comparire la parola</label>
<label class="check"><input type="radio" name="match_type" value="contains" ${r.match_type === "contains" ? "checked" : ""}> Contiene la parola <small class="muted">(“mi mandi la guide?” va bene)</small></label>
<label class="check"><input type="radio" name="match_type" value="exact" ${r.match_type === "exact" ? "checked" : ""}> Solo la parola esatta <small class="muted">(il commento deve essere solo “guide”)</small></label>

<label>Dove risponde</label>
<label class="check"><input type="checkbox" name="comments" ${r.comments ? "checked" : ""}> Ai commenti</label>
<label class="check"><input type="checkbox" name="dms" ${r.dms ? "checked" : ""}> Ai messaggi diretti (DM)</label>

<label>Su quali post <small>(solo per i commenti)</small></label>
<p class="muted" style="margin:0">Nessun post selezionato = la regola vale su <b>tutti</b> i post, anche quelli vecchi. Selezionane uno o più per limitarla solo a quelli.</p>
<p id="posts-count" style="font-weight:600;margin:6px 0">${allPosts ? "Vale su tutti i post" : `Vale solo su ${r.posts.length} post scelti`}</p>
${posts}

<label for="message">Messaggio in DM <small>(max ${LIMITS.message} caratteri)</small></label>
<textarea id="message" name="message" maxlength="${LIMITS.message}" required data-counter>${esc(r.message)}</textarea><div class="counter"></div>

<label for="button_title">Testo del bottone <small>(facoltativo, max ${LIMITS.buttonTitle} caratteri)</small></label>
<input type="text" id="button_title" name="button_title" value="${esc(r.button_title)}" maxlength="${LIMITS.buttonTitle}" placeholder="es. Scarica la guida">
<label for="button_url">Link del bottone <small>(facoltativo, inizia con https://)</small></label>
<input type="url" id="button_url" name="button_url" value="${esc(r.button_url)}" placeholder="https://...">

<label for="follow_up">Secondo messaggio <small>(facoltativo; per i commenti viene unito al primo in un solo DM)</small></label>
<textarea id="follow_up" name="follow_up" maxlength="${LIMITS.followUp}" placeholder="es. Seguici per non perderti i prossimi contenuti 😉">${esc(r.follow_up)}</textarea>

<label for="success_replies">Risposte pubbliche dopo il DM <small>(una per riga, ne viene scelta una a caso; vuoto = nessuna)</small></label>
<textarea id="success_replies" name="success_replies">${esc(r.success_replies.join("\n"))}</textarea>

<label for="fallback_replies">Risposte pubbliche se il DM non arriva <small>(una per riga; puoi usare {username} e {keyword})</small></label>
<textarea id="fallback_replies" name="fallback_replies">${esc(r.fallback_replies.join("\n"))}</textarea>

<label class="check" style="margin-top:18px"><input type="checkbox" name="enabled" ${r.enabled ? "checked" : ""}> Regola attiva</label>
<p><button class="primary">Salva la regola</button></p>
</form>
<form method="post" action="/media/refresh" class="card"><input type="hidden" name="back" value="${esc(id ? `/rules/${id}` : "/rules/new")}">
<p style="margin-top:0">I post si caricano da Instagram. Le modifiche non salvate al modulo qui sopra andranno perse.</p>
<button class="small">Aggiorna elenco post</button></form>
<script>(function(){var c=document.getElementById('posts-count');function u(){var n=document.querySelectorAll('input[name=posts]:checked').length;c.textContent=n?('Vale solo su '+n+' post scelti'):'Vale su tutti i post'}document.querySelectorAll('input[name=posts]').forEach(function(i){i.addEventListener('change',u)})})();
document.querySelectorAll('[data-counter]').forEach(function(t){var c=t.nextElementSibling;function u(){c.textContent=t.value.length+' / '+t.maxLength}t.addEventListener('input',u);u()})</script>`,
    true
  );
}
