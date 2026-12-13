# ZeroChat

**Chi commenta un tuo post o ti scrive in DM una parola chiave riceve subito un messaggio privato con il tuo link.** Gratis e open source, per account Instagram professionali.

- **Per chi è:** creator e piccole attività. Non devi saper programmare: la [guida passo passo](GUIDA.md) spiega ogni clic (da una a due ore).
- **Dove gira:** sul tuo account Cloudflare, con il piano gratuito, su un sottodominio tuo. Nessun abbonamento.
- **Quanto costa:** 0 euro al mese: il piano gratuito basta per un account normale (fino a 100.000 richieste al giorno). L'unica spesa è il dominio, circa 10 euro l'anno, se non ne hai già uno.

**[→ Inizia dalla guida all'installazione](GUIDA.md)**

![La dashboard di ZeroChat con il tema Orange Way](docs/screenshots/orange-desktop.webp)

Un'alternativa a strumenti come ManyChat per questa funzione. Progetto indipendente, non affiliato a Meta né a ManyChat. I nomi e i marchi citati appartengono ai rispettivi proprietari. Usalo a tuo rischio: se Meta cambia le regole, il bot può smettere di funzionare.

## Cosa ti serve

| Cosa | A cosa serve | Costo |
| --- | --- | --- |
| [Account Instagram professionale](https://help.instagram.com/502981923235522) (Business o Creator) | È l'account che risponderà in automatico. Con un account personale non funziona. Il passaggio si fa dall'app in un minuto. | Gratis |
| Account Facebook personale | Serve per entrare nei due siti di Meta qui sotto. | Gratis |
| [Portfolio business di Meta](https://business.facebook.com) | Il "contenitore" in cui Meta tiene insieme il tuo account Instagram e la chiave che usa il bot. | Gratis |
| [Account Meta for Developers](https://developers.facebook.com) | Qui crei la tua "app": la scheda con cui Meta autorizza il bot a leggere commenti e messaggi. La usi solo tu. | Gratis |
| [Account Cloudflare](https://dash.cloudflare.com/sign-up) | Il servizio dove gira il bot, sempre acceso. Basta il piano gratuito, senza carta di credito. | Gratis |
| Un dominio gestito da Cloudflare | L'indirizzo del bot, per esempio `bot.example.com`. Se ne hai già uno puoi usarlo. Altrimenti si compra da [Cloudflare](https://developers.cloudflare.com/registrar/get-started/register-domain/). | Circa 10 euro l'anno |
| Un computer con macOS, Windows 11 o Linux | L'installazione si fa da computer, con qualche comando da copiare e incollare. Dal telefono non si può. | — |
| [Node.js](https://nodejs.org) (versione LTS, 22.19 o più recente) | Il programma che fa funzionare gli strumenti di installazione. | Gratis |
| [Visual Studio Code](https://code.visualstudio.com) | Per aprire i file del progetto e scrivere i comandi. Va bene anche un altro editor di testo. | Gratis |
| Un'app di autenticazione sul telefono, per esempio [Google Authenticator](https://support.google.com/accounts/answer/1066447) o [2FAS](https://2fas.com) | Protegge l'accesso alla dashboard con un codice che cambia ogni 30 secondi. | Gratis |

Cose che di solito **non** servono:

- **Un account GitHub.** Il progetto si scarica come file ZIP dal pulsante verde **Code** → **Download ZIP**.
- **Una Pagina Facebook.** La documentazione di Meta per questo tipo di collegamento non la indica come obbligatoria. Se Meta te la chiede lo stesso, si crea gratis in due minuti.

Sul dominio: è la strada provata e consigliata. L'indirizzo gratuito `workers.dev` di Cloudflare potrebbe bastare, ma non è stato provato: la [guida](GUIDA.md#52-il-dominio) spiega i limiti.

## Come appare

Tre temi, si cambiano dalla dashboard nella sezione **Aspetto**. Screenshot con dati di esempio.

| Orange Way | Classico | Vetro |
| --- | --- | --- |
| ![Dashboard con il tema Orange Way](docs/screenshots/orange-desktop.webp) | ![Dashboard con il tema Classico](docs/screenshots/classic-desktop.webp) | ![Dashboard con il tema Vetro](docs/screenshots/glass-desktop.webp) |
| ![Tema Orange Way su telefono](docs/screenshots/orange-mobile.webp) | ![Tema Classico su telefono](docs/screenshots/classic-mobile.webp) | ![Tema Vetro su telefono](docs/screenshots/glass-mobile.webp) |

## Cosa fa

1. Qualcuno commenta una parola chiave sotto un post (anche vecchio) → riceve un DM con il messaggio e un bottone col link.
2. Se il DM non può arrivare (impostazioni privacy, commento più vecchio di 7 giorni) → risposta pubblica che lo invita a scrivere la parola in DM.
3. Dopo un DM riuscito → breve risposta pubblica sotto il commento ("Inviato 📩"), scelta a caso da una lista.
4. Qualcuno scrive la parola chiave in DM → risposta in DM, poi un eventuale secondo messaggio.
5. Non risponde mai ai tuoi commenti o messaggi, né a nulla di precedente al primo avvio.

## Come funziona

```
Instagram ──avviso firmato (webhook)──► /webhook ─► coda nel database ─► invio ─► Instagram
          ◄──── controllo di riserva ogni 5 minuti (cron) ─────────────────┘
```

- **Webhook:** Meta avvisa il bot in circa un secondo. La firma viene verificata; se è falsa la richiesta è rifiutata (403).
- **Coda persistente:** ogni commento o messaggio che corrisponde a una regola viene salvato prima di provare a inviare. Un riavvio non perde nessuno.
- **Mai due volte:** ogni commento e messaggio ha un ID unico nel database e viene "prenotato" prima dell'invio.
- **Controllo di riserva:** ogni 5 minuti guarda i 25 post più recenti e le ultime conversazioni, nel caso il webhook avesse perso qualcosa.
- **Budget API:** legge i consumi che Meta riporta in ogni risposta. Oltre il 75% salta le risposte "Inviato 📩", oltre il 90% si ferma e aspetta. Al primo limite superato ferma tutto il giro.
- **Errori di configurazione** (token non valido, permessi mancanti, un altro strumento collegato): il bot va in pausa e lo segnala in dashboard. Non risponde mai in pubblico a pioggia.
- **Cooldown:** la stessa persona riceve la stessa regola al massimo una volta ogni 24 ore dai commenti e ogni 10 minuti dai DM.
- **Anti-loop:** al massimo 3 risposte automatiche in DM alla stessa persona ogni ora, utile se dall'altra parte c'è un altro bot.

## Dashboard

Sul tuo sottodominio, per esempio `https://bot.example.com`, protetta da password:

- **Modalità:** *Live* risponde davvero, *Prova* scrive solo nel registro cosa farebbe, *Pausa* mette in coda senza rispondere.
- **Regole:** crea, modifica, spegni ed elimina le regole delle parole chiave. Per ogni regola scegli parole chiave, messaggio, bottone e link, secondo messaggio, risposte pubbliche e su quali post funziona. Ogni campo è spiegato nella [guida, sezione 11.1](GUIDA.md#111-sistema-la-regola).
- **Prova un commento:** scrivi un testo e vedi quale regola risponde e cosa verrebbe inviato, senza inviare niente.
- **Ultimi commenti e messaggi gestiti** e **Registro attività:** cosa ha fatto il bot e perché.
- **Esporta / importa:** le regole in formato JSON (vedi `rules.example.json`).

## Sicurezza dell'accesso

- **Password:** la prima è il segreto `DASHBOARD_PASSWORD`, di almeno 12 caratteri. Si cambia dalla pagina **Sicurezza** e da quel momento vale solo la nuova, salvata come impronta (PBKDF2) con un "pepe" segreto, `AUTH_PEPPER`, che sta su Cloudflare e non nel database. Non cambiare `AUTH_PEPPER`: password salvata e 2FA smetterebbero di funzionare.
- **Verifica in due passaggi:** in **Sicurezza** → **Attiva la verifica in due passaggi**. Si inquadra il QR con un'app di autenticazione (per esempio Google Authenticator, 2FAS o Microsoft Authenticator). Nascono 8 codici di recupero monouso.
- **Blocco dei tentativi:** 10 errori dallo stesso indirizzo IP, oppure 100 in totale, nell'arco di 15 minuti bloccano l'accesso per 15 minuti. Vale per password e codici. Con IPv6 conta l'intera rete (il blocco /64), non il singolo indirizzo. Un browser da cui sei già entrato una volta resta riconosciuto: il limite dei 100 non lo ferma, quello dei 10 sì.
- **Sessioni:** durano al massimo 7 giorni. Il pulsante **Esci da tutti i dispositivi**, in **Sicurezza**, le chiude ovunque; lo stesso succede cambiando password o attivando la 2FA.

Telefono e codici di recupero persi: vedi [la guida](GUIDA.md#ho-perso-il-telefono-e-i-codici-di-recupero).

## Limiti di Instagram di cui il bot tiene conto

- Risposta privata a un commento: un solo messaggio, entro 7 giorni dal commento.
- Risposta a un DM: entro 24 ore dal messaggio della persona. In coda i DM passano prima dei commenti.
- Se Instagram rifiuta il bottone, il messaggio viene rimandato come testo con il link su una riga a sé.
- Un solo strumento di messaggistica collegato all'account: con due, gli invii falliscono ("not the thread owner").

## Installazione

La guida passo passo, per chi non programma, è in [GUIDA.md](GUIDA.md) (da una a due ore). Contiene anche [Se qualcosa non va](GUIDA.md#parte-12--se-qualcosa-non-va) e [Aggiornare](GUIDA.md#parte-13--aggiornare-a-una-nuova-versione).

## Segnalazioni

Hai trovato un errore nel programma o nella guida? Apri una segnalazione nella scheda **Issues** e compila il modulo. **Non incollare mai token, chiavi, il contenuto di `.dev.vars` o export del database.**

ZeroChat è condiviso così com'è: si accettano segnalazioni, non modifiche al codice proposte da altri (pull request). Per i problemi di sicurezza leggi [SECURITY.md](SECURITY.md).

## Comandi

```bash
npm install                                    # strumenti di sviluppo
npm test                                       # test offline con un finto Instagram
npm run typecheck                              # controllo dei tipi
npx wrangler d1 migrations apply DB --remote   # aggiorna il database su Cloudflare
npx wrangler deploy                            # pubblica il bot
npx wrangler tail                              # log in diretta
```

Segreti su Cloudflare (mai nel codice): `META_APP_SECRET`, `WEBHOOK_VERIFY_TOKEN`, `IG_ACCESS_TOKEN`, `DASHBOARD_PASSWORD`, `AUTH_PEPPER`. In locale stanno in `.dev.vars` (permessi 600, escluso da git; modello in `.dev.vars.example`). I dati del tuo account stanno in `wrangler.jsonc`, anche lui escluso da git (modello in `wrangler.example.jsonc`).

## Struttura

| File | Ruolo |
| --- | --- |
| `src/index.ts` | Indirizzi pubblici e cron |
| `src/webhook.ts` | Verifica firma e lettura degli avvisi di Meta |
| `src/queue.ts` | Coda, invii, cooldown, anti-loop |
| `src/poller.ts` | Controllo di riserva ogni 5 minuti |
| `src/instagram.ts` | Chiamate all'API Instagram e classificazione degli errori |
| `src/budget.ts` | Consumo API e attese |
| `src/match.ts` | Riconoscimento delle parole chiave |
| `src/rules.ts` | Regola di esempio e validazione |
| `src/db.ts` | Database: impostazioni, regole, registro, pulizia |
| `src/dashboard.ts` | Dashboard: modalità, regole, tester, registro |
| `src/security.ts` | Pagine di accesso, verifica in due passaggi e Sicurezza |
| `src/auth.ts`, `src/crypto.ts` | Password, sessioni, 2FA, blocco dei tentativi, crittografia |
| `src/ui.ts`, `src/fonts.ts` | Grafica comune, temi, intestazioni di sicurezza, font |
| `src/util.ts`, `src/types.ts` | Utilità e tipi condivisi |
| `src/pages.ts` | Pagine pubbliche privacy e cancellazione dati |
| `rules.example.json` | Esempio di regole da importare |
| `wrangler.example.jsonc`, `.dev.vars.example` | Modelli di configurazione e segreti |
| `GUIDA.md` | Guida all'installazione passo passo |
| `SECURITY.md` | Come segnalare un problema di sicurezza |
| `migrations/` | Schema del database |
| `test/` | Test offline |
| `docs/screenshots/`, `licenses/` | Screenshot del README e licenze dei font |
| `.github/` | Test automatici su GitHub e modulo per le segnalazioni |

## Privacy

Il bot salva solo i commenti e i messaggi che contengono una parola chiave. Di questi conserva l'ID di chi scrive, il nome utente (per i commenti) e il testo, nella coda e nel registro attività, per al massimo 90 giorni; poi un cron notturno li cancella. Degli avvisi di Meta (webhook) tiene solo il tipo di evento, senza testi né nomi, per 14 giorni. Per cancellare prima i dati di una persona vedi [la guida](GUIDA.md#qualcuno-mi-chiede-di-cancellare-i-suoi-dati).

Le pagine pubbliche `/privacy` e `/data-deletion` (richieste da Meta per pubblicare l'app) usano il nome account di `IG_USERNAME`: rileggile e adattale al tuo caso, non sono una consulenza legale.

## Licenza

MIT, vedi [LICENSE](LICENSE). I font della dashboard (Tomorrow e Share Tech Mono) hanno licenza SIL Open Font License 1.1: i testi sono nella cartella [licenses](licenses/).
