// Elementi grafici e intestazioni di sicurezza condivisi da tutte le pagine protette.
import { getSetting } from "./db";
import { esc } from "./util";

const SECURITY_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src 'self'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  // same-origin: l'origine arriva al bot nei moduli, ma non viene mai mandata a siti esterni.
  "referrer-policy": "same-origin",
  "cache-control": "no-store",
  "strict-transport-security": "max-age=31536000",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-frame-options": "DENY",
};

export function page(body: string, status = 200, cookies: string[] = []): Response {
  const headers = new Headers(SECURITY_HEADERS);
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(body, { status, headers });
}

export function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ location, "cache-control": "no-store", "strict-transport-security": "max-age=31536000" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
}

// Messaggi di conferma: la pagina li riceve come ?ok=<chiave>.
const FLASH: Record<string, string> = {
  saved: "Regola salvata.",
  deleted: "Regola eliminata.",
  toggled: "Regola aggiornata.",
  mode: "Modalità aggiornata.",
  theme: "Aspetto aggiornato.",
  media: "Elenco dei post aggiornato.",
  imported: "Regole importate.",
  password: "Password cambiata. Le altre sessioni sono state chiuse.",
  "2fa-off": "Verifica in due passaggi disattivata.",
  "media-error": "Non sono riuscito ad aggiornare i post: controlla il registro attività.",
  "import-error": "Il testo incollato non è un elenco di regole valido.",
};

export function flashBanner(ok: string | null | undefined): string {
  if (!ok || !Object.hasOwn(FLASH, ok)) return "";
  return `<div class="banner ${ok.endsWith("error") ? "err" : "ok"}">${esc(FLASH[ok])}</div>`;
}

export function errorBanner(text: string): string {
  return `<div class="banner err">${esc(text)}</div>`;
}

// Nome mostrato nella dashboard.
const APP_NAME_PARTS: [string, string] = ["Zero", "Chat"]; // la seconda parte è in arancio
export const APP_NAME = APP_NAME_PARTS.join("");

// Font serviti dal bot (vedi src/fonts.ts). Tomorrow serve al logo in tutti i temi.
const FONTS_CSS = `
@font-face{font-family:"Tomorrow";font-style:italic;font-weight:900;font-display:swap;src:url(/fonts/tomorrow-900i.woff2) format("woff2")}
@font-face{font-family:"Tomorrow";font-style:italic;font-weight:800;font-display:swap;src:url(/fonts/tomorrow-800i.woff2) format("woff2")}
@font-face{font-family:"Share Tech Mono";font-style:normal;font-weight:400;font-display:swap;src:url(/fonts/share-tech-mono.woff2) format("woff2")}`;

// Logo: identico in tutti i temi (colori fissi, non le variabili del tema).
const LOGO_CSS = `
.brand{display:flex;align-items:center;gap:10px;text-decoration:none}
.brand b{font-family:"Tomorrow","Arial Black",system-ui,sans-serif;font-style:italic;font-weight:900;font-size:22px;letter-spacing:.01em;text-transform:uppercase;line-height:1;color:#fff}.brand b span{color:#FF7A1A}
.barre{display:flex;gap:4px}.barre i{width:12px;height:7px;background:#FF7A1A;transform:skewX(-30deg)}.barre i:nth-child(2){opacity:.75}.barre i:nth-child(3){opacity:.5}
footer .barre i{width:18px;height:8px;opacity:1}
@media (max-width:600px){.brand b{font-size:19px}}`;

// Temi della dashboard, scelti nella card "Aspetto". Cambiano solo la grafica.
export const THEMES = {
  // "The Orange Way": fondo scuro caldo, arancio e ciano, titoli Tomorrow corsivo, testo Share Tech Mono.
  orange: { label: "Orange Way", css: `
:root{--fondo:#0a0a0d;--o:#FF7A1A;--o-soft:rgba(255,122,26,.12);--o-line:rgba(255,122,26,.5);--c:#22D3EE;--c-soft:rgba(34,211,238,.08);--c-line:rgba(34,211,238,.45);
--ink:#F3EEE7;--mut:#a39b92;--line:rgba(243,238,231,.12);--panel:rgba(14,12,14,.78);--field:rgba(255,255,255,.035);
--ok:#4ade80;--warn:#fbbf24;--err:#ff6b6b;--dark:#0a0e1a;
--mono:"Share Tech Mono",ui-monospace,"SF Mono",Menlo,monospace;--titolo:"Tomorrow","Arial Black",system-ui,sans-serif;color-scheme:dark;accent-color:var(--o)}
*{box-sizing:border-box}html{background:var(--fondo)}
body{margin:0;min-height:100vh;font-family:var(--mono);font-size:15px;line-height:1.55;color:var(--ink);
background:repeating-linear-gradient(0deg,rgba(255,255,255,.018) 0 1px,transparent 1px 4px),radial-gradient(ellipse 90% 40% at 50% 0%,#2a1608 0%,#120b07 55%,var(--fondo) 100%) fixed}
a{color:var(--c)}a:hover{color:var(--ink)}
::selection{background:var(--o);color:var(--dark)}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:rgba(10,10,13,.82);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border-bottom:1.5px solid var(--o-line)}
header nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap}header nav form{margin:0}
main{max-width:980px;margin:0 auto;padding:22px 16px 8px}
h1{font-family:var(--titolo);font-style:italic;font-weight:900;font-size:28px;line-height:1.1;letter-spacing:.01em;text-transform:uppercase;margin:6px 0 18px}
h2{font-family:var(--mono);font-weight:400;font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:var(--c);margin:0 0 14px}h2::after{content:">";margin-left:2px}
h3{font-family:var(--titolo);font-style:italic;font-weight:800;text-transform:uppercase}
b,strong{font-weight:400;color:var(--o)}
.card{background:var(--panel);border:1.5px solid var(--o-line);border-radius:4px;padding:18px;margin-bottom:18px}
.cardhead{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.cardhead h2{margin:0}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.stat{background:var(--panel);border:1.5px solid var(--c-line);border-radius:4px;padding:14px 16px;box-shadow:-4px 4px 0 rgba(255,122,26,.55)}
.stat>small:first-child{display:block;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--c)}
.stat b{display:block;font-family:var(--titolo);font-style:italic;font-weight:900;font-size:30px;line-height:1.15;margin:4px 0;color:var(--o)}
.stat small{color:var(--mut);font-size:12.5px}
.banner{border:1.5px solid;border-left-width:5px;border-radius:4px;padding:12px 14px;margin-bottom:16px;background:var(--panel)}
.banner.info{border-color:var(--c-line);border-left-color:var(--c);color:var(--ink)}.banner.ok{border-color:rgba(74,222,128,.4);border-left-color:var(--ok);color:var(--ok)}
.banner.warn{border-color:rgba(251,191,36,.4);border-left-color:var(--warn);color:var(--warn)}.banner.err{border-color:rgba(255,107,107,.45);border-left-color:var(--err);color:var(--err)}
.modes{display:flex;gap:10px;flex-wrap:wrap}.modes button{flex:1;min-width:110px;padding:14px}
button,.btn{appearance:none;display:inline-block;border:1.5px solid var(--o-line);border-radius:4px;background:rgba(10,10,13,.6);color:var(--ink);padding:10px 16px;font:inherit;font-size:14px;letter-spacing:.08em;text-transform:uppercase;text-align:center;text-decoration:none;cursor:pointer;transition:background .15s,border-color .15s,transform .15s}
button:hover,.btn:hover,button:focus-visible,.btn:focus-visible{background:var(--o-soft);border-color:var(--o);color:var(--ink);transform:translateY(-1px);outline:none}
button.primary,.btn.primary,button.active{background:linear-gradient(100deg,#FF7A1A,#ff9a3d);border-color:var(--o);color:var(--dark);box-shadow:-4px 4px 0 var(--c)}
button.primary:hover,.btn.primary:hover,button.active:hover{background:linear-gradient(100deg,#ff8a30,#ffab55);color:var(--dark)}
button.danger{color:var(--err);border-color:rgba(255,107,107,.5)}button.danger:hover{background:rgba(255,107,107,.1);border-color:var(--err)}
button.small,.btn.small{padding:6px 12px;font-size:12.5px}
.rule{border:1.5px solid var(--line);border-left:4px solid var(--o);border-radius:4px;padding:14px 16px;margin-bottom:12px;background:rgba(10,10,13,.5)}.rule.off{opacity:.5;border-left-color:var(--mut)}
.rule h3{margin:0 0 8px;font-size:19px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.chip{border:1px solid var(--o-line);background:var(--o-soft);color:var(--o);border-radius:2px;padding:1px 9px;font-family:var(--mono);font-style:normal;font-size:13px;letter-spacing:.06em;text-transform:uppercase}
.chip.grey{border-color:var(--c-line);background:var(--c-soft);color:var(--c)}.rule.off .chip.grey{border-color:var(--line);background:none;color:var(--mut)}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.actions form{margin:0}
label{display:block;margin:16px 0 6px;color:var(--ink)}label small{color:var(--mut)}
input[type=text],input[type=url],input[type=password],textarea{width:100%;padding:11px 12px;border:1.5px solid var(--line);border-radius:4px;background:var(--field);color:var(--ink);font:inherit}
input::placeholder,textarea::placeholder{color:#6f6860}
input:focus,textarea:focus{outline:none;border-color:var(--o);box-shadow:0 0 0 3px var(--o-soft)}
textarea{min-height:96px;resize:vertical}
.check{display:flex;gap:8px;align-items:center;margin:8px 0}.check input{width:18px;height:18px;margin:0}
.counter{font-size:12px;color:var(--mut);text-align:right}
.posts{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px;margin-top:8px}
.post{display:block;margin:0;border:1.5px solid var(--line);border-radius:4px;overflow:hidden;cursor:pointer;font-size:12px;background:rgba(10,10,13,.6)}
.post img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#1a1512}.post span{display:block;padding:4px 6px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.post input{display:none}.post:has(input:checked){border-color:var(--o);box-shadow:-3px 3px 0 var(--c)}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--c);font-weight:400;font-size:12px;letter-spacing:.12em;text-transform:uppercase;border-bottom:1.5px solid var(--c-line)}
td b{color:var(--ink)}
.log{font-size:14px;margin:0;padding:0;list-style:none}.log li{padding:7px 0;border-bottom:1px solid var(--line)}.log li:last-child{border-bottom:0}
.log time{color:var(--c);margin-right:10px;font-variant-numeric:tabular-nums;opacity:.85}
.l-warn{color:var(--warn)}.l-error{color:var(--err)}
.preview{background:#1d1a1f;border:1px solid var(--line);border-radius:4px 14px 14px 14px;padding:12px 14px;white-space:pre-wrap;max-width:520px}
.preview .btnprev{display:inline-block;margin-top:10px;border:1.5px solid var(--c-line);color:var(--c);border-radius:4px;padding:6px 12px;letter-spacing:.06em}
.errors{border:1.5px solid rgba(255,107,107,.45);border-left:5px solid var(--err);color:var(--err);border-radius:4px;padding:10px 14px}.errors li{margin:4px 0}
.muted{color:var(--mut)}code{background:rgba(255,122,26,.1);color:var(--o);padding:1px 6px;border-radius:2px}
details summary{cursor:pointer;color:var(--c);letter-spacing:.06em}
footer{max-width:980px;margin:0 auto;padding:18px 16px 30px;display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--mut);font-size:12px;letter-spacing:.12em;text-transform:uppercase}
.auth{max-width:440px;margin:48px auto 0}.auth .card{box-shadow:-6px 6px 0 rgba(34,211,238,.5)}
@media (max-width:600px){main{padding:16px 12px 4px}h1{font-size:24px}.hide-sm{display:none}header{padding:10px 12px}.modes button{min-width:0;padding:12px 6px;letter-spacing:.04em}}
` },
  // Tema chiaro. La barra in alto resta scura per tenere il logo uguale.
  classic: { label: "Classico", css: `
:root{--o:#ff6a00;--o2:#fff1e6;--ink:#1d1d1f;--mut:#6e6e73;--line:#e5e5ea;--ok:#1f9d55;--warn:#b45309;--err:#c0392b;--bg:#f6f6f7}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink);line-height:1.5}
header{background:#0a0a0d;border-bottom:1.5px solid rgba(255,122,26,.5);padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;position:sticky;top:0;z-index:5}
main{max-width:960px;margin:0 auto;padding:16px}
h1{font-size:22px;margin:8px 0 16px}h2{font-size:17px;margin:0 0 12px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:16px}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.stat{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px}.stat b{display:block;font-size:22px}.stat small{color:var(--mut)}
.banner{border-radius:12px;padding:12px 14px;margin-bottom:16px;font-weight:500}
.banner.info{background:#e8f1fd;color:#1a4f8b}.banner.warn{background:#fef3c7;color:var(--warn)}.banner.err{background:#fde8e6;color:var(--err)}.banner.ok{background:#e6f6ec;color:var(--ok)}
.modes{display:flex;gap:8px;flex-wrap:wrap}.modes button{flex:1;min-width:90px}
button,.btn{appearance:none;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:10px;padding:10px 14px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none;display:inline-block;text-align:center}
button.primary,.btn.primary{background:var(--o);border-color:var(--o);color:#fff}button.active{background:var(--ink);color:#fff;border-color:var(--ink)}
button.danger{color:var(--err)}button.small,.btn.small{padding:6px 10px;font-size:14px}
.rule{border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:10px}.rule.off{opacity:.55}
.rule h3{margin:0 0 6px;font-size:16px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.chip{background:var(--o2);color:#a34400;border-radius:999px;padding:2px 10px;font-size:13px;font-weight:600}
.chip.grey{background:#f0f0f2;color:var(--mut)}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.actions form{margin:0}
label{display:block;font-weight:600;margin:14px 0 6px}label small{font-weight:400;color:var(--mut)}
input[type=text],input[type=url],input[type=password],textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font:inherit;background:#fff}
textarea{min-height:90px;resize:vertical}.check{display:flex;gap:8px;align-items:center;font-weight:500;margin:8px 0}.check input{width:18px;height:18px}
.counter{font-size:12px;color:var(--mut);text-align:right}
.posts{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;margin-top:8px}
.post{border:2px solid var(--line);border-radius:10px;overflow:hidden;cursor:pointer;font-size:12px;background:#fff;display:block;margin:0;font-weight:400}
.post img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#eee}.post span{display:block;padding:4px 6px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.post input{display:none}.post:has(input:checked){border-color:var(--o);box-shadow:0 0 0 2px var(--o2)}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--mut);font-weight:600}
.log{font-size:14px;margin:0;padding:0;list-style:none}.log li{padding:6px 0;border-bottom:1px solid var(--line)}.log time{color:var(--mut);margin-right:8px;font-variant-numeric:tabular-nums}
.l-warn{color:var(--warn)}.l-error{color:var(--err)}
.preview{background:var(--o2);border-radius:12px;padding:12px;white-space:pre-wrap}.preview .btnprev{display:inline-block;margin-top:8px;background:#fff;border:1px solid #f5c49c;border-radius:8px;padding:6px 12px;font-weight:600}
.errors{background:#fde8e6;color:var(--err);border-radius:12px;padding:10px 14px}.errors li{margin:4px 0}
.muted{color:var(--mut)}code{background:#f0f0f2;padding:1px 6px;border-radius:6px}details summary{cursor:pointer;font-weight:600}
@media (max-width:600px){main{padding:12px}.hide-sm{display:none}}
header nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap}header nav form{margin:0}
header .btn,header button{background:transparent;color:#F3EEE7;border-color:rgba(243,238,231,.25)}header .btn:hover,header button:hover{border-color:#FF7A1A;color:#fff}
.cardhead{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px}.cardhead h2{margin:0}
.auth{max-width:420px;margin:40px auto 0}
footer{max-width:960px;margin:0 auto;padding:16px 16px 28px;display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--mut);font-size:12px;letter-spacing:.12em;text-transform:uppercase}
` },
  // Vetro smerigliato in stile Apple: pannelli traslucidi e sfocati su uno sfondo con luci colorate.
  glass: { label: "Vetro", css: `
:root{--o:#FF7A1A;--o2:#ffb27a;--ink:#f5f5f7;--mut:rgba(235,235,245,.62);--line:rgba(255,255,255,.12);--glass:rgba(255,255,255,.07);--ok:#30d158;--warn:#ffd60a;--err:#ff453a;--blue:#64d2ff;--r:20px;
--font:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display","Helvetica Neue",system-ui,sans-serif;color-scheme:dark;accent-color:var(--o)}
*{box-sizing:border-box}html{background:#07070b}
body{margin:0;min-height:100vh;font-family:var(--font);font-size:15px;line-height:1.5;color:var(--ink);-webkit-font-smoothing:antialiased;
background:radial-gradient(42vw 42vw at 6% 0%,rgba(255,122,26,.38),transparent 70%),radial-gradient(46vw 46vw at 100% 18%,rgba(34,211,238,.22),transparent 70%),radial-gradient(52vw 40vw at 40% 100%,rgba(139,92,246,.28),transparent 70%),#07070b;background-attachment:fixed}
a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
::selection{background:rgba(255,122,26,.45)}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;background:rgba(18,18,24,.55);backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);border-bottom:1px solid var(--line)}
header nav{display:flex;gap:6px;align-items:center;flex-wrap:wrap}header nav form{margin:0}
main{max-width:980px;margin:0 auto;padding:28px 18px 8px}
h1{font-size:34px;font-weight:700;letter-spacing:-.02em;line-height:1.1;margin:4px 0 20px}
h2{font-size:19px;font-weight:600;letter-spacing:-.01em;margin:0 0 14px}
h3{font-weight:600}b,strong{font-weight:600}
.card,.stat,.banner{backdrop-filter:blur(30px) saturate(170%);-webkit-backdrop-filter:blur(30px) saturate(170%)}
.card{background:var(--glass);border:1px solid var(--line);border-radius:var(--r);padding:20px;margin-bottom:18px;box-shadow:0 10px 40px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.1)}
.cardhead{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.cardhead h2{margin:0}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.stat{background:var(--glass);border:1px solid var(--line);border-radius:var(--r);padding:16px 18px;box-shadow:0 10px 40px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.1)}
.stat>small:first-child{display:block;font-size:13px;font-weight:500;color:var(--mut)}
.stat b{display:block;font-size:30px;font-weight:700;letter-spacing:-.02em;margin:2px 0}
.stat small{color:var(--mut);font-size:12.5px}
.banner{border:1px solid var(--line);border-radius:16px;padding:12px 16px;margin-bottom:16px;background:var(--glass)}
.banner.info{background:rgba(100,210,255,.12);border-color:rgba(100,210,255,.3)}.banner.ok{background:rgba(48,209,88,.13);border-color:rgba(48,209,88,.35)}
.banner.warn{background:rgba(255,214,10,.12);border-color:rgba(255,214,10,.32)}.banner.err{background:rgba(255,69,58,.14);border-color:rgba(255,69,58,.38)}
button,.btn{appearance:none;display:inline-block;border:1px solid rgba(255,255,255,.16);border-radius:999px;background:rgba(255,255,255,.1);color:var(--ink);padding:9px 18px;font:inherit;font-weight:500;text-align:center;text-decoration:none;cursor:pointer;transition:background .2s,transform .15s}
button:hover,.btn:hover{background:rgba(255,255,255,.18);color:var(--ink);text-decoration:none}button:active,.btn:active{transform:scale(.97)}
button.primary,.btn.primary{background:var(--o);border-color:transparent;color:#fff;box-shadow:0 6px 20px rgba(255,122,26,.35)}button.primary:hover,.btn.primary:hover{background:#ff8d3a}
button.danger{color:var(--err)}button.danger:hover{background:rgba(255,69,58,.15)}
button.small,.btn.small{padding:6px 14px;font-size:13.5px}
.modes{display:flex;gap:4px;flex-wrap:wrap;padding:4px;background:rgba(0,0,0,.28);border:1px solid var(--line);border-radius:14px}
.modes button{flex:1;min-width:100px;border:0;border-radius:10px;background:transparent;padding:10px}
.modes button.active{background:rgba(255,255,255,.2);color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.18)}
.rule{background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:16px;padding:14px 16px;margin-bottom:10px}.rule.off{opacity:.5}
.rule h3{margin:0 0 6px;font-size:17px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.chip{background:rgba(255,122,26,.18);color:var(--o2);border-radius:999px;padding:2px 11px;font-size:13px;font-weight:600}.chip.grey{background:rgba(255,255,255,.1);color:var(--mut)}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.actions form{margin:0}
label{display:block;font-weight:500;margin:16px 0 6px}label small{font-weight:400;color:var(--mut)}
input[type=text],input[type=url],input[type=password],textarea{width:100%;padding:11px 14px;border:1px solid var(--line);border-radius:12px;background:rgba(0,0,0,.28);color:var(--ink);font:inherit}
input::placeholder,textarea::placeholder{color:rgba(235,235,245,.35)}
input:focus,textarea:focus{outline:none;border-color:rgba(255,122,26,.7);box-shadow:0 0 0 4px rgba(255,122,26,.25)}
textarea{min-height:96px;resize:vertical}
.check{display:flex;gap:8px;align-items:center;margin:8px 0;font-weight:400}.check input{width:18px;height:18px;margin:0}
.counter{font-size:12px;color:var(--mut);text-align:right}
.posts{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px;margin-top:8px}
.post{display:block;margin:0;border:2px solid transparent;border-radius:14px;overflow:hidden;cursor:pointer;font-size:12px;font-weight:400;background:rgba(255,255,255,.06)}
.post img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:rgba(255,255,255,.05)}.post span{display:block;padding:4px 8px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.post input{display:none}.post:has(input:checked){border-color:var(--o);box-shadow:0 0 0 4px rgba(255,122,26,.25)}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--mut);font-weight:500;font-size:13px}tr:last-child td{border-bottom:0}
.log{font-size:14px;margin:0;padding:0;list-style:none}.log li{padding:8px 0;border-bottom:1px solid var(--line)}.log li:last-child{border-bottom:0}
.log time{color:var(--mut);margin-right:10px;font-variant-numeric:tabular-nums}
.l-warn{color:var(--warn)}.l-error{color:var(--err)}
.preview{background:rgba(255,255,255,.12);border-radius:20px 20px 20px 6px;padding:10px 14px;white-space:pre-wrap;max-width:480px}
.preview .btnprev{display:inline-block;margin-top:10px;background:rgba(255,255,255,.14);border-radius:12px;padding:7px 14px;font-weight:600;color:var(--blue)}
.errors{background:rgba(255,69,58,.14);border:1px solid rgba(255,69,58,.38);color:#ffb4ae;border-radius:16px;padding:10px 16px}.errors li{margin:4px 0}
.muted{color:var(--mut)}code{background:rgba(255,255,255,.1);padding:2px 7px;border-radius:7px;font-family:ui-monospace,"SF Mono",Menlo,monospace;font-size:.9em}
details summary{cursor:pointer;font-weight:500;color:var(--blue)}
footer{max-width:980px;margin:0 auto;padding:18px 16px 30px;display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--mut);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.auth{max-width:420px;margin:56px auto 0}.auth .card{padding:28px}
@media (max-width:600px){main{padding:18px 12px 4px}h1{font-size:28px}.hide-sm{display:none}header{padding:10px 12px}}
` },
} as const;

type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as ThemeId[];
export const DEFAULT_THEME: ThemeId = "orange";

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as string[]).includes(value);
}

const themeTag = (id: ThemeId) => `<style id="tema">${THEMES[id].css}</style>`;

// Applica il tema scelto a una pagina HTML della dashboard (le pagine nascono col tema predefinito).
export async function withTheme(res: Response, db: D1Database): Promise<Response> {
  if (!(res.headers.get("content-type") ?? "").startsWith("text/html")) return res;
  const saved = await getSetting(db, "theme");
  const theme = isThemeId(saved) ? saved : DEFAULT_THEME;
  if (theme === DEFAULT_THEME) return res;
  const html = (await res.text()).replace(themeTag(DEFAULT_THEME), themeTag(theme));
  return new Response(html, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) });
}


const BARRE = `<span class="barre" aria-hidden="true"><i></i><i></i><i></i></span>`;

export function layout(title: string, body: string, loggedIn = false): string {
  const [first, rest] = APP_NAME_PARTS;
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="theme-color" content="#0a0a0d"><title>${esc(title)} · ${esc(APP_NAME)}</title>${themeTag(DEFAULT_THEME)}<style>${FONTS_CSS}${LOGO_CSS}</style></head><body>
<header><a class="brand" href="/">${BARRE}<b>${esc(first)}<span>${esc(rest)}</span></b></a>${
    loggedIn
      ? `<nav><a class="btn small hide-sm" href="/">Dashboard</a><a class="btn small" href="/security">Sicurezza</a><form method="post" action="/logout"><button class="small" title="Chiude la sessione su tutti i dispositivi">Esci</button></form></nav>`
      : ""
  }</header><main>${body}</main>
<footer><span class="barre" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>${esc(APP_NAME)}</footer></body></html>`;
}
