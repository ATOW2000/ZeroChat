// Pagine pubbliche richieste da Meta per pubblicare l'app (privacy e cancellazione dati).
// Il nome dell'account arriva dalla variabile IG_USERNAME di wrangler.jsonc.

import { esc } from "./util";

const STYLE = `<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;line-height:1.6;color:#1a1a1a}h1{font-size:1.6em}h2{font-size:1.15em;margin-top:1.6em}small{color:#666}</style>`;

export function privacyPage(username: string): string {
  const u = esc(username);
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Informativa privacy · ZeroChat</title>${STYLE}</head><body>
<h1>Informativa privacy</h1>
<p><small>Ultimo aggiornamento: 13 dicembre 2026</small></p>
<p>ZeroChat è lo strumento con cui l'account Instagram <strong>@${u}</strong> risponde automaticamente a commenti e messaggi diretti che contengono parole chiave.</p>
<h2>Quali dati trattiamo</h2>
<p>Quando commenti un post di @${u} o gli scrivi in direct, Meta ci invia tramite le API ufficiali di Instagram: il tuo ID e nome utente Instagram, il testo del commento o del messaggio, la data e l'ora.</p>
<h2>Perché</h2>
<p>Solo per inviarti la risposta che hai chiesto (per esempio un link) ed evitare di scriverti due volte. Non vendiamo i dati, non li usiamo per pubblicità e non creiamo profili.</p>
<h2>Per quanto tempo</h2>
<p>Al massimo 90 giorni, poi vengono cancellati.</p>
<h2>Dove</h2>
<p>I dati sono conservati sull'infrastruttura di Cloudflare.</p>
<h2>I tuoi diritti</h2>
<p>Puoi chiedere in qualsiasi momento di vedere o cancellare i tuoi dati: segui le istruzioni nella pagina <a href="/data-deletion">Cancellazione dei dati</a>.</p>
<h2>Contatti</h2>
<p>Scrivi un messaggio diretto a <strong>@${u}</strong> su Instagram.</p>
<hr>
<h2>Privacy policy (English)</h2>
<p>ZeroChat is the tool the Instagram account @${u} uses to automatically reply to comments and direct messages containing keywords. Through the official Instagram APIs, Meta sends us your Instagram ID and username, the text of your comment or message, and its date and time. We use them only to send the reply you asked for and to avoid duplicate messages. We never sell this data, use it for advertising or build profiles. Data is kept for at most 90 days on Cloudflare infrastructure. To access or delete your data, see <a href="/data-deletion">Data deletion</a>, or send a direct message to @${u}.</p>
</body></html>`;
}

export function deletionPage(username: string): string {
  const u = esc(username);
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cancellazione dei dati · ZeroChat</title>${STYLE}</head><body>
<h1>Cancellazione dei dati</h1>
<p>Per chiedere la cancellazione dei dati che ZeroChat conserva su di te, scrivi un messaggio diretto a <strong>@${u}</strong> su Instagram con la parola <strong>CANCELLA</strong>.</p>
<p>Cancelliamo tutti i tuoi dati entro 30 giorni e te lo confermiamo in direct. In ogni caso i dati vengono cancellati automaticamente dopo 90 giorni.</p>
<hr>
<h2>Data deletion (English)</h2>
<p>To request deletion of the data ZeroChat holds about you, send a direct message to <strong>@${u}</strong> on Instagram with the word <strong>DELETE</strong>. We delete all your data within 30 days and confirm by direct message. Data is deleted automatically after 90 days in any case.</p>
</body></html>`;
}
