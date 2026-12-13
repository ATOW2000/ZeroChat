# Guida all'installazione di ZeroChat

Questa guida ti porta da zero a un bot che funziona. È scritta per chi non è programmatore.

- **Tempo:** da una a due ore, con calma.
- **Costo:** il programma è gratis. La strada descritta qui usa un dominio tuo (circa 10 euro l'anno). Vedi la [Parte 5](#parte-5--cloudflare-account-e-dominio).
- **Controllata a dicembre 2026.** Meta cambia spesso nomi e posizione dei pulsanti. Se una schermata è diversa da quella descritta, cerca la voce con il nome più simile.

Ogni passo dice cosa fare e quasi sempre finisce con una riga **Ha funzionato se**, così sai quando puoi andare avanti.

## Tre regole di sicurezza, prima di cominciare

1. **Il token non si condivide mai.** Il token è una lunga chiave che permette di usare il tuo account Instagram. Non incollarlo in chat, email, screenshot o video. Chi lo ha può scrivere a nome tuo.
2. **Il file `.dev.vars` resta privato.** È il file dove terrai i tuoi segreti. Sta solo sul tuo computer. Non caricarlo su GitHub, non mandarlo a nessuno.
3. **Certe cose non si mostrano mai sullo schermo:** il file `.dev.vars` aperto nell'editor, i segreti che generi nel terminale (Parte 7), il codice QR della verifica in due passaggi e i codici di recupero. Mentre sono visibili, niente dirette, niente registrazioni dello schermo, niente foto.

Se pensi che un segreto sia finito in mani sbagliate, vai a [Una chiave è stata vista da altri](#una-chiave-è-stata-vista-da-altri).

## Le parole che incontrerai

| Parola | Cosa vuol dire |
| --- | --- |
| **Terminale** | Una finestra dove scrivi comandi invece di cliccare. Scrivi il comando, premi Invio, aspetti la risposta. |
| **Worker** | Il "computer in affitto" di Cloudflare dove gira il bot. È sempre acceso e nel piano gratuito non costa nulla. |
| **Database** | L'archivio dove il bot salva regole e registro. Qui si chiama D1 ed è di Cloudflare. |
| **Token** | La chiave che permette al bot di usare il tuo account Instagram. |
| **Segreto** | Una chiave o password che il bot deve conoscere ma nessun altro deve vedere. I segreti stanno nel file `.dev.vars`. |
| **Webhook** | L'avviso che Meta manda al bot quando arriva un commento o un messaggio. |
| **DM** | Messaggio diretto (privato) su Instagram. Nella dashboard lo trovi sempre come "DM". |
| **Dashboard** | La pagina del bot, sul tuo indirizzo, dove gestisci regole e modalità. |
| **Sottodominio** | Un indirizzo ricavato dal tuo dominio. Se il dominio è `example.com`, un sottodominio è `bot.example.com`. |
| **Pubblicare (deploy)** | Mandare il programma su Cloudflare e accenderlo. |
| **Verifica in due passaggi (2FA)** | Oltre alla password serve un codice a 6 cifre che cambia ogni 30 secondi, mostrato da un'app sul telefono. |

In questa guida gli esempi usano valori finti: `example.com`, `bot.example.com`, `YOUR_IG_ACCOUNT_ID`. Tu metti i tuoi.

## Indice

1. [Instagram: account professionale](#parte-1--instagram-account-professionale)
2. [Meta: il portfolio business](#parte-2--meta-il-portfolio-business)
3. [Meta: l'app](#parte-3--meta-lapp)
4. [Meta: utente di sistema e token](#parte-4--meta-utente-di-sistema-e-token)
5. [Cloudflare: account e dominio](#parte-5--cloudflare-account-e-dominio)
6. [Il tuo computer: Node.js e il progetto](#parte-6--il-tuo-computer-nodejs-e-il-progetto)
7. [I tuoi dati nei due file di configurazione](#parte-7--i-tuoi-dati-nei-due-file-di-configurazione)
8. [Pubblicare il bot su Cloudflare](#parte-8--pubblicare-il-bot-su-cloudflare)
9. [Collegare Meta al bot (webhook)](#parte-9--collegare-meta-al-bot-webhook)
10. [Primo accesso, password e verifica in due passaggi](#parte-10--primo-accesso-password-e-verifica-in-due-passaggi)
11. [Prova con un commento vero](#parte-11--prova-con-un-commento-vero)
12. [Se qualcosa non va](#parte-12--se-qualcosa-non-va)
13. [Aggiornare a una nuova versione](#parte-13--aggiornare-a-una-nuova-versione)

In fondo: [Segnalare un problema](#segnalare-un-problema).

---

## Parte 1 — Instagram: account professionale

Il bot funziona solo con un account Instagram **professionale** (Business o Creator). Con un account personale Meta rifiuta le richieste.

1. Apri Instagram sul telefono. Vai su **Impostazioni** → **Tipo di account e strumenti** → **Passa a un account per professionisti**. Scegli Business o Creator: vanno bene tutti e due. Guida ufficiale: <https://help.instagram.com/502981923235522>
2. Sempre in Instagram, permetti ai programmi collegati di leggere i messaggi: **Impostazioni** → **Messaggi e risposte alle storie** → **Controlli dei messaggi** → **Strumenti collegati** → accendi **Consenti l'accesso ai messaggi**.
3. Controlla di avere anche un account Facebook personale. Serve per entrare nei siti di Meta usati più avanti.

**Ha funzionato se:** nel profilo Instagram vedi il pulsante **Dashboard per professionisti** e l'interruttore dei messaggi è acceso.

> **Pagina Facebook.** La documentazione di Meta per il tipo di collegamento usato da ZeroChat non la indica come obbligatoria. Se durante i passi successivi Meta te la chiede, creane una gratis da <https://www.facebook.com/pages/create> e collegala al profilo Instagram (in Instagram: **Modifica profilo** → **Pagina**).

## Parte 2 — Meta: il portfolio business

Il portfolio business è il "contenitore" in cui Meta tiene insieme il tuo account Instagram, la tua app e le chiavi. È gratis.

1. Vai su <https://business.facebook.com> ed entra con il tuo account Facebook.
2. Se non hai ancora un portfolio, clicca **Crea un portfolio business** e inserisci nome, il tuo nome e la tua email. Conferma l'email che ti arriva.
3. Apri le **Impostazioni** del portfolio (icona a ingranaggio): <https://business.facebook.com/latest/settings>
4. Nel menu a sinistra vai su **Account** → **Account Instagram** → **Aggiungi**. Entra con il tuo account Instagram quando te lo chiede.

**Ha funzionato se:** in **Account Instagram** vedi il tuo profilo nell'elenco.

## Parte 3 — Meta: l'app

Per parlare con Instagram, Meta vuole che tu abbia una tua "app". Non è un'app da telefono: è solo una scheda con un nome e delle chiavi. La usi solo tu.

### 3.1 Diventa sviluppatore (gratis)

1. Vai su <https://developers.facebook.com> e clicca **Inizia** (in inglese **Get Started**) in alto a destra.
2. Accetta le condizioni e conferma il numero di telefono e l'email.

**Ha funzionato se:** in alto vedi la voce **Le mie app** (**My Apps**).

### 3.2 Crea l'app

1. Vai su <https://developers.facebook.com/apps/> e clicca **Crea un'app** (**Create App**).
2. **Dettagli dell'app:** scrivi un nome a piacere (per esempio "Risposte automatiche") e la tua email. Non usare le parole "Instagram", "Facebook" o "Meta" nel nome: Meta le rifiuta. Clicca **Avanti**.
3. **Casi d'uso:** scegli **Manage messaging & content on Instagram** (in italiano qualcosa come "Gestisci messaggi e contenuti su Instagram"). Clicca **Avanti**.
4. **Business:** scegli il portfolio creato nella Parte 2. Questo passaggio è importante: senza portfolio la parte necessaria non compare. Clicca **Avanti**.
5. **Requisiti** e **Panoramica:** clicca **Avanti** e poi **Vai alla dashboard**.

**Ha funzionato se:** si apre la pagina della tua app, con il suo nome in alto a sinistra.

### 3.3 Scegli il tipo di collegamento e i permessi

1. Nel menu a sinistra dell'app clicca **Casi d'uso** (**Use cases**).
2. Accanto a **Manage messaging & content on Instagram** clicca **Personalizza** (**Customize**).
3. Scegli la scheda **API setup with Unified login**. Se non la vedi, l'app non è collegata al portfolio: torna al punto 4 della sezione 3.2, oppure collegala da **Impostazioni dell'app** → **Di base**.
4. Apri **Configure your app** → **Create new configuration**.
5. Clicca **Edit permissions** e lascia solo questi tre permessi:
   - `instagram_basic` (leggere profilo e post)
   - `instagram_manage_comments` (leggere i commenti e rispondere)
   - `instagram_manage_messages` (leggere i messaggi e rispondere)
6. Se chiede un account pubblicitario, saltalo: non serve.
7. Clicca **Use this configuration**.

**Ha funzionato se:** la configurazione compare salvata con i tre permessi.

### 3.4 Copia la chiave segreta dell'app

1. Nel menu a sinistra vai su **Impostazioni dell'app** → **Di base** (**App settings** → **Basic**).
2. Accanto a **Chiave segreta** (**App secret**) clicca **Mostra** e copiala.
3. Incollala per ora in un posto sicuro, per esempio il tuo gestore di password. Ti servirà nella Parte 7 con il nome `META_APP_SECRET`.

**Ha funzionato se:** hai una stringa di 32 lettere e numeri.

Lascia aperta questa pagina: ci torni nella Parte 9.

## Parte 4 — Meta: utente di sistema e token

L'utente di sistema è un "utente robot" del tuo portfolio. Il token creato per lui non scade, così il bot non si ferma dopo qualche settimana.

1. Vai su <https://business.facebook.com/latest/settings/system_users> (Impostazioni del portfolio → **Utenti** → **Utenti di sistema**).
2. Clicca **Aggiungi**. Dai un nome (per esempio "zerochat") e scegli il ruolo **Amministratore**. Conferma.
3. Seleziona l'utente appena creato e clicca **Assegna risorse** (**Assign assets**):
   - in **App** scegli la tua app e accendi il controllo completo;
   - in **Account Instagram** scegli il tuo profilo e accendi il controllo completo.
4. Clicca **Genera token** (**Generate token**):
   - scegli la tua app;
   - come scadenza scegli **Mai** (**Never**);
   - spunta i tre permessi: `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages`;
   - clicca **Genera token**.
5. **Copia subito il token** e mettilo nel gestore di password. Meta lo mostra una volta sola. Ti servirà nella Parte 7 con il nome `IG_ACCESS_TOKEN`.

**Ha funzionato se:** hai una chiave molto lunga (più di 150 caratteri) che comincia con `EAA`.

> **Se non trovi "Utenti di sistema" o il token non si genera:** c'è una seconda strada. Nella pagina della tua app, scheda **API setup with Unified login**, apri **Generate access tokens**, aggiungi il tuo account Instagram e clicca **Generate token**. Controlla però la scadenza indicata: se il token scade, andrà rifatto.

## Parte 5 — Cloudflare: account e dominio

Cloudflare è il servizio dove gira il bot. Il piano gratuito basta e non chiede la carta di credito.

### 5.1 Crea l'account

1. Vai su <https://dash.cloudflare.com/sign-up> e registrati con email e password.
2. Conferma l'email che ti arriva.

**Ha funzionato se:** entri in <https://dash.cloudflare.com> e vedi la tua pagina iniziale.

### 5.2 Il dominio

Il bot ha bisogno di un indirizzo pubblico. La strada provata usa un **sottodominio di un dominio tuo**, gestito da Cloudflare. Per esempio `bot.example.com`.

**Se hai già un dominio su Cloudflare:** non devi fare nulla. Scegli solo il nome del sottodominio (per esempio `bot`) e controlla che non sia già usato.

**Se hai un dominio comprato altrove:** aggiungilo a Cloudflare con il piano gratuito. Cloudflare ti dà due "nameserver" da inserire nel sito dove hai comprato il dominio. Guida ufficiale: <https://developers.cloudflare.com/fundamentals/manage-domains/add-site/>. Attenzione: da quel momento è Cloudflare a gestire gli indirizzi del dominio. Se sul dominio hai già un sito o la posta, controlla che Cloudflare abbia copiato tutte le voci prima di confermare.

**Se non hai un dominio:** compralo direttamente da Cloudflare.

1. Nel pannello di Cloudflare cerca **Registra domini** (**Register domains**). Guida ufficiale: <https://developers.cloudflare.com/registrar/get-started/register-domain/>
2. Cerca un nome libero e clicca **Acquista** (**Purchase**).
3. Inserisci i tuoi dati e un metodo di pagamento. Un `.com` costa circa 10 euro l'anno. Il prezzo esatto lo vedi prima di pagare.

**Ha funzionato se:** nel pannello di Cloudflare il tuo dominio compare con lo stato **Attivo** (**Active**).

> **Senza dominio.** Cloudflare dà a ogni account un indirizzo gratuito che finisce in `.workers.dev`. È possibile che il bot funzioni anche lì, ma **non è stato provato**. Su quegli indirizzi Cloudflare applica un filtro anti-robot che non si può spegnere e che potrebbe bloccare gli avvisi di Meta. Cloudflare stessa li consiglia solo per prove. Se vuoi tentare, nella Parte 7 togli dal file `wrangler.jsonc` il blocco `"routes"` e scrivi `"workers_dev": true`. L'indirizzo del bot te lo dice il comando di pubblicazione.

## Parte 6 — Il tuo computer: Node.js e il progetto

Serve un computer con macOS, Windows 11 o Linux. Dal telefono non si può fare.

### 6.1 Installa Node.js

Node.js è il programma che fa funzionare gli strumenti di installazione. È gratis.

1. Vai su <https://nodejs.org> e scarica la versione **LTS** (quella consigliata).
2. Apri il file scaricato e segui l'installazione lasciando le scelte già impostate.

### 6.2 Installa Visual Studio Code

È un programma gratuito per aprire e modificare i file del progetto. Mostra anche i file "nascosti" (quelli che cominciano con un punto, come `.dev.vars`) e ha un terminale incorporato.

1. Vai su <https://code.visualstudio.com>, scaricalo e installalo.

### 6.3 Scarica ZeroChat

Non serve un account GitHub.

1. Apri la pagina GitHub ufficiale di ZeroChat: <https://github.com/ATOW2000/ZeroChat>. **Scarica solo da lì:** le copie (fork) fatte da altri potrebbero contenere codice che ruba il token.
2. Clicca il pulsante verde **Code** e poi **Download ZIP**.
3. Apri lo ZIP: nasce una cartella. Spostala in un posto comodo, per esempio in **Documenti**, e chiamala `zerochat`.

**Ha funzionato se:** la cartella `zerochat` contiene `README.md` e `GUIDA.md`.

### 6.4 Apri il progetto e il terminale

1. Apri Visual Studio Code.
2. Menu **File** → **Apri cartella** (**Open Folder**) e scegli la cartella `zerochat`. Se chiede se ti fidi degli autori, rispondi di sì.
3. Menu **Terminale** → **Nuovo terminale** (**Terminal** → **New Terminal**). In basso si apre il terminale, già posizionato nella cartella giusta.

D'ora in poi "scrivi nel terminale" vuol dire: clicca in quel riquadro, incolla il comando, premi Invio.

4. Controlla Node.js. Scrivi nel terminale:

```bash
node --version
```

**Ha funzionato se:** risponde con un numero da `v22.19` in su (per esempio `v26.15.0`). Se il numero è più basso, scarica di nuovo la versione LTS da <https://nodejs.org> e installala sopra quella vecchia.

5. Scarica gli strumenti del progetto:

```bash
npm install
```

**Ha funzionato se:** dopo qualche minuto finisce con una riga tipo `added 123 packages` e nessuna scritta `ERR!`. Le righe `npm warn` sono normali.

6. Fai il controllo generale. Questo comando prova il bot sul tuo computer con un finto Instagram. Non manda nulla a nessuno.

```bash
npm test
```

**Ha funzionato se:** tutti i test passano: alla fine leggi una riga `Tests` con la parola `passed` e nessun `failed`. Le righe gialle con `ExperimentalWarning` sono normali.

## Parte 7 — I tuoi dati nei due file di configurazione

Il progetto ha due file "modello". Ne fai una copia e ci scrivi i tuoi dati. Le copie restano solo sul tuo computer.

| File | Cosa contiene | È segreto? |
| --- | --- | --- |
| `wrangler.jsonc` | Indirizzo del bot, nome del tuo account, numero del database | No, ma tienilo per te |
| `.dev.vars` | I segreti: token, chiave dell'app, password e codici casuali | **Sì** |

### 7.1 Crea le due copie

Su **Mac e Linux** scrivi nel terminale:

```bash
cp wrangler.example.jsonc wrangler.jsonc
cp .dev.vars.example .dev.vars
chmod 600 .dev.vars
```

Su **Windows** scrivi:

```powershell
copy wrangler.example.jsonc wrangler.jsonc
copy .dev.vars.example .dev.vars
```

**Ha funzionato se:** nella colonna dei file di Visual Studio Code, a sinistra, compaiono `wrangler.jsonc` e `.dev.vars`.

### 7.2 Riempi `.dev.vars`

Prima di aprire il file controlla che nessuno veda lo schermo e che non stai registrando (vedi le [tre regole](#tre-regole-di-sicurezza-prima-di-cominciare)).

Clicca `.dev.vars` nella colonna dei file. Ogni riga ha un nome e due virgolette vuote: il valore va **tra le virgolette**.

1. `IG_ACCESS_TOKEN`: il token della Parte 4.
2. `META_APP_SECRET`: la chiave segreta dell'app della sezione 3.4.
3. `WEBHOOK_VERIFY_TOKEN`: una stringa a caso. Per crearne una scrivi nel terminale:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

   Copia la riga di lettere e numeri che compare e incollala tra le virgolette.

4. `AUTH_PEPPER`: un'altra stringa a caso. Ripeti lo stesso comando e incolla il nuovo risultato. **Non cambiarla mai più** dopo il primo avvio: password e verifica in due passaggi smetterebbero di funzionare.
5. `DASHBOARD_PASSWORD`: la password con cui entrerai la prima volta. Deve avere almeno 12 caratteri, altrimenti la dashboard non ti fa entrare. Scegline una che non usi altrove.

Salva il file (**File** → **Salva**).

Una riga finita ha questo aspetto (valore finto):

```
WEBHOOK_VERIFY_TOKEN="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
```

### 7.3 Trova il numero del tuo account Instagram

Ogni account Instagram ha un numero identificativo. Il bot ne ha bisogno. Scrivi nel terminale questo comando, tutto su una riga. Legge il token dal file `.dev.vars`, così non devi scriverlo nel terminale.

```bash
node --env-file=.dev.vars -e "fetch('https://graph.facebook.com/v27.0/me/assigned_instagram_accounts?fields=id,username',{headers:{Authorization:'Bearer '+process.env.IG_ACCESS_TOKEN}}).then(r=>r.text()).then(console.log)"
```

**Ha funzionato se:** la risposta contiene il tuo nome utente e un numero lungo, così:

```
{"data":[{"id":"YOUR_IG_ACCOUNT_ID","username":"your_username"}]}
```

Copia il numero dopo `"id"`. Se invece leggi `"error"`, vai a [Il comando per trovare l'account risponde con un errore](#il-comando-per-trovare-laccount-risponde-con-un-errore).

### 7.4 Riempi `wrangler.jsonc`

Clicca `wrangler.jsonc` nella colonna dei file. Sostituisci i tre valori tra `<` e `>`. Togli anche i segni `<` e `>`, lascia le virgolette.

1. `"pattern"`: l'indirizzo del bot, senza `https://`. Esempio: `"bot.example.com"`.
2. `"IG_ACCOUNT_ID"`: il numero trovato nella sezione 7.3.
3. `"IG_USERNAME"`: il tuo nome utente Instagram, senza la chiocciola.

Il quarto valore, `"database_id"`, lo metti nella Parte 8. Salva il file.

La parte modificata ha questo aspetto:

```jsonc
"routes": [
  { "pattern": "bot.example.com", "custom_domain": true }
],
"vars": {
  "IG_ACCOUNT_ID": "YOUR_IG_ACCOUNT_ID",
  "IG_USERNAME": "your_username",
  "GRAPH_API_VERSION": "v27.0"
},
```

## Parte 8 — Pubblicare il bot su Cloudflare

Tutti i comandi di questa parte cominciano con `npx wrangler`. Wrangler è lo strumento ufficiale di Cloudflare. La prima volta il terminale può chiedere `Ok to proceed? (y)`: scrivi `y` e premi Invio.

### 8.1 Collega il terminale a Cloudflare

```bash
npx wrangler login
```

Si apre il browser. Entra in Cloudflare e clicca **Allow** (**Consenti**).

**Ha funzionato se:** nel terminale leggi `Successfully logged in`.

### 8.2 Crea il database

```bash
npx wrangler d1 create zerochat
```

Il terminale stampa un blocco che contiene una riga `"database_id"` seguita da un codice lungo con dei trattini. Se chiede se vuoi che aggiunga lui la configurazione (**Would you like Wrangler to add it on your behalf?**), rispondi **No**.

1. Copia il codice dopo `"database_id"`.
2. Apri `wrangler.jsonc` e incollalo al posto di `<ID del database D1>`. Salva.

**Ha funzionato se:** nel file la riga è diventata, per esempio, `"database_id": "00000000-0000-0000-0000-000000000000"` con il tuo codice.

### 8.3 Prepara le tabelle del database

```bash
npx wrangler d1 migrations apply DB --remote
```

Quando chiede conferma scrivi `y` e premi Invio.

**Ha funzionato se:** vedi una tabella con `0001_init.sql` e un segno di spunta.

### 8.4 Pubblica il bot

```bash
npx wrangler deploy
```

**Ha funzionato se:** alla fine il terminale elenca il tuo indirizzo (`bot.example.com (custom domain)`) e due orari (`schedule`).

### 8.5 Carica i segreti

Fallo **subito dopo** il passo 8.4. Questo comando manda a Cloudflare, in modo cifrato, i cinque segreti di `.dev.vars`.

```bash
npx wrangler secret bulk .dev.vars
```

**Ha funzionato se:** leggi che 5 segreti sono stati caricati (`5 secrets successfully uploaded`).

### 8.6 Controlla che il bot risponda

Apri nel browser `https://bot.example.com/health` (con il tuo indirizzo). La prima volta possono servire un paio di minuti perché l'indirizzo diventi attivo.

**Ha funzionato se:** vedi la scritta `{"ok":true,"service":"zerochat"}`.

Apri anche `https://bot.example.com/privacy`: deve comparire una pagina di informativa con il tuo nome utente. Leggila. È un testo di partenza, non una consulenza legale: se tratti i dati in modo diverso, va adattata (file `src/pages.ts`). Se cambi il testo, aggiorna anche la data in cima (**Ultimo aggiornamento**) e ripeti `npx wrangler deploy`.

## Parte 9 — Collegare Meta al bot (webhook)

Ora dici a Meta dove mandare gli avvisi di commenti e messaggi.

### 9.1 Configura il webhook nell'app

1. Torna alla tua app: <https://developers.facebook.com/apps/> → la tua app → **Casi d'uso** → **Personalizza** → scheda **API setup with Unified login**.
2. Apri **Configure webhooks**.
3. In **Callback URL** scrivi `https://bot.example.com/webhook` (con il tuo indirizzo).
4. In **Verify token** incolla il valore di `WEBHOOK_VERIFY_TOKEN` che hai messo in `.dev.vars`.
5. Clicca **Verifica e salva** (**Verify and save**).
6. Nell'elenco dei campi che compare, attiva (**Subscribe**) questi due e solo questi:
   - `comments`
   - `messages`

**Ha funzionato se:** Meta salva senza errori e i due campi risultano attivi. Se compare un errore sulla verifica, vai a [Meta non riesce a verificare il webhook](#meta-non-riesce-a-verificare-il-webhook).

### 9.2 Iscrivi il tuo account agli avvisi

Scrivi nel terminale questo comando, tutto su una riga. **Cambia solo `YOUR_IG_ACCOUNT_ID` con il tuo numero (sezione 7.3) e lascia tutto il resto com'è.**

```bash
node --env-file=.dev.vars -e "fetch('https://graph.facebook.com/v27.0/YOUR_IG_ACCOUNT_ID/subscribed_apps?subscribed_fields=comments,messages',{method:'POST',headers:{Authorization:'Bearer '+process.env.IG_ACCESS_TOKEN}}).then(r=>r.text()).then(console.log)"
```

**Ha funzionato se:** la risposta è `{"success":true}`.

### 9.3 Indirizzi della privacy

Meta chiede due pagine pubbliche. Il bot le ha già.

1. Nell'app vai su **Impostazioni dell'app** → **Di base**.
2. In **URL dell'informativa sulla privacy** scrivi `https://bot.example.com/privacy`.
3. In **Eliminazione dei dati degli utenti** scegli **URL delle istruzioni** e scrivi `https://bot.example.com/data-deletion`.
4. Se li chiede, aggiungi un'icona (un'immagine quadrata 1024×1024) e una categoria.
5. Clicca **Salva modifiche**.

### 9.4 Pubblica l'app

1. Nel menu a sinistra dell'app clicca **Pubblica** (**Publish**) → **Go live**.
2. Conferma con il pulsante **Go live**.

**Ha funzionato se:** in alto l'app risulta **Pubblicata** / **Live**.

> **Serve la revisione di Meta?** Per un'app usata solo per un account del proprio portfolio, la documentazione di Meta dice che la revisione non è richiesta, e nelle prove fatte per questa guida non è stata chiesta. Le regole di Meta però cambiano: se la pagina ti chiede altri passaggi, seguili.

## Parte 10 — Primo accesso, password e verifica in due passaggi

Ti serve un'app di autenticazione sul telefono. Sono gratuite. Per esempio [Google Authenticator](https://support.google.com/accounts/answer/1066447), [2FAS](https://2fas.com) o [Microsoft Authenticator](https://www.microsoft.com/en/security/mobile-authenticator-app). Va bene anche quella del tuo gestore di password.

1. Apri nel browser `https://bot.example.com`. Compare **Accedi alla dashboard**.
2. Scrivi la password che hai messo in `DASHBOARD_PASSWORD` e clicca **Entra**.

**Ha funzionato se:** vedi la dashboard con i riquadri **Modalità**, **Regole** e **Registro attività**. La modalità è **Prova**: il bot non risponde ancora a nessuno.

3. In alto clicca **Sicurezza**.
4. Nel riquadro **Password** scrivi la password attuale e due volte una nuova (almeno 12 caratteri). Clicca **Cambia password**. Da adesso vale solo quella nuova. Resti collegato; gli altri dispositivi dovranno rientrare.
5. Nel riquadro **Verifica in due passaggi** clicca **Attiva la verifica in due passaggi**. **Prima di proseguire controlla che nessuno veda lo schermo e che non stai registrando.**
6. Apri l'app di autenticazione sul telefono, aggiungi un account e inquadra il codice QR.
7. Scrivi il codice a 6 cifre che l'app mostra e clicca **Conferma e attiva**.
8. Compaiono **8 codici di recupero**. Servono se perdi il telefono. Ognuno vale una volta sola. Copiali nel gestore di password o stampali. Non lasciarli in una foto sul telefono.

**Ha funzionato se:** in **Sicurezza** leggi **Attiva. Codici di recupero rimasti: 8 su 8.** Al prossimo accesso, dopo la password, ti verrà chiesto il codice.

## Parte 11 — Prova con un commento vero

Il bot parte con una regola di esempio: parola chiave **GUIDE**.

### 11.1 Sistema la regola

1. Nella dashboard, riquadro **Regole**, clicca **Modifica** sulla regola "Guida gratuita".
2. Cambia parola chiave, messaggio, testo e link del bottone come ti servono.
3. Clicca **Salva la regola**.
4. Nel riquadro **Prova un commento** scrivi una frase con la tua parola chiave e clicca **Prova**. Vedi cosa risponderebbe il bot, senza inviare nulla.

**Ha funzionato se:** compare **Risponde la regola** con il nome della tua regola e, sotto, il DM che verrebbe inviato.

Cosa fa ogni campo della regola:

| Campo | Cosa fa |
| --- | --- |
| Nome della regola | Solo per te. |
| Parole chiave | Da una a 50. Maiuscole, accenti, emoji, punteggiatura e @menzioni non contano. "AI SEO" trova anche "aiseo". |
| Come deve comparire la parola | *Contiene la parola* (parola o frase intera dentro il commento) oppure *Solo la parola esatta*. |
| Dove risponde | Ai commenti, ai DM o a entrambi. |
| Su quali post | Tutti, anche i vecchi, oppure solo quelli scelti. Vale solo per i commenti. |
| Messaggio in DM | Massimo 640 caratteri. |
| Testo e link del bottone | Facoltativi. Testo di massimo 20 caratteri, link che inizia con `https://`. |
| Secondo messaggio | Facoltativo. Per i commenti viene unito al primo in un solo DM (Instagram ne permette uno); per i DM arriva come messaggio separato. Massimo 1000 caratteri. |
| Risposte pubbliche dopo il DM | Una per riga (massimo 20), ne viene scelta una a caso. Vuoto: nessuna risposta. |
| Risposte pubbliche se il DM non arriva | Una per riga. `{username}` e `{keyword}` vengono sostituiti con il nome della persona e la parola chiave. |

### 11.2 Prova senza inviare (modalità Prova)

1. Con un **altro account Instagram** (di un amico, o un tuo secondo profilo) commenta un tuo post con la parola chiave. Il bot ignora apposta i commenti fatti dal tuo stesso account.
2. Aspetta fino a un minuto e ricarica la dashboard.

**Ha funzionato se:** in **Ultimi commenti e messaggi gestiti** compare il commento, e nel **Registro attività** leggi cosa il bot avrebbe inviato. Se dopo 5 minuti non c'è nulla, vai a [Il bot non vede i commenti](#il-bot-non-vede-i-commenti).

### 11.3 Accendi davvero (modalità Live)

1. Nel riquadro **Modalità** clicca **Live**.
2. Dall'altro account scrivi un commento nuovo con la parola chiave.

**Ha funzionato se:** entro pochi secondi l'altro account riceve un DM con il tuo testo e il bottone, e sotto il commento compare una breve risposta pubblica.

3. Prova anche a scrivere la parola chiave in un DM al tuo profilo: deve arrivare la risposta.

Fatto: il bot lavora da solo. Ricorda:

- risponde solo a commenti e messaggi arrivati **dopo** il primo avvio;
- la stessa persona riceve la stessa regola al massimo una volta ogni 24 ore dai commenti;
- **Pausa** non risponde a nessuno e tiene in coda i commenti e i messaggi che arrivano. Dopo una pausa lunga, però, i DM più vecchi di 24 ore e i commenti più vecchi di 9 giorni non ricevono più risposta.

## Parte 12 — Se qualcosa non va

### Il terminale dice che `npx` o `npm` non si possono eseguire (Windows)

Windows a volte blocca gli script nel terminale PowerShell. In Visual Studio Code clicca la freccetta accanto al **+** del terminale, scegli **Command Prompt** e riprova lì.

### Il terminale dice `command not found: node`

Node.js non è installato, oppure il terminale era già aperto prima dell'installazione. Chiudi e riapri Visual Studio Code. Se non basta, ripeti la sezione 6.1.

### Wrangler dice che non sei collegato (`Not logged in`, `Authentication error`)

Ripeti `npx wrangler login`.

### La pubblicazione fallisce sull'indirizzo

- Il dominio deve risultare **Attivo** su Cloudflare (Parte 5).
- Il sottodominio scelto non deve avere già una voce nei DNS del dominio. Se `bot` è occupato, scegli un altro nome (per esempio `chat`) in `wrangler.jsonc` e ripeti `npx wrangler deploy`.
- In `"pattern"` non ci vogliono `https://`, barre o i segni `<` `>`.

### Meta non riesce a verificare il webhook

Controlla nell'ordine:

1. `https://bot.example.com/health` si apre e mostra `{"ok":true,...}`?
2. L'indirizzo scritto in Meta finisce con `/webhook`?
3. Il **Verify token** scritto in Meta è identico a `WEBHOOK_VERIFY_TOKEN` in `.dev.vars`, senza spazi né virgolette?
4. Hai eseguito il passo 8.5 (caricare i segreti) **dopo** aver scritto i valori nel file? Se hai cambiato `.dev.vars` in seguito, ripeti `npx wrangler secret bulk .dev.vars`.

### Il comando per trovare l'account risponde con un errore

- `Invalid OAuth access token`: il token in `.dev.vars` è incompleto o ha spazi. Ricopialo. Se non l'hai più, generane uno nuovo (Parte 4).
- `"data":[]` (elenco vuoto): all'utente di sistema non è stato assegnato l'account Instagram. Ripeti il punto 3 della Parte 4, poi genera un nuovo token.
- Un errore sui permessi: nel token mancano uno o più dei tre permessi. Generane uno nuovo spuntandoli tutti e tre.

### Non riesco a entrare nella dashboard

- **Password sbagliata al primo accesso:** vale quella scritta in `DASHBOARD_PASSWORD` al momento del passo 8.5. Se l'hai cambiata nel file dopo, ripeti `npx wrangler secret bulk .dev.vars`.
- **La password iniziale viene rifiutata perché troppo corta:** `DASHBOARD_PASSWORD` deve avere almeno 12 caratteri. Scrivine una più lunga in `.dev.vars` e ripeti `npx wrangler secret bulk .dev.vars`.
- **Troppi tentativi:** dopo 10 errori dallo stesso indirizzo, oppure 100 in totale da chiunque, l'accesso si blocca per 15 minuti. Aspetta. Il limite dei 100 non vale per un browser da cui sei già entrato almeno una volta. Se il blocco continua (per esempio perché qualcun altro prova a indovinare la password), sbloccalo a mano con questo comando:

  ```bash
  npx wrangler d1 execute DB --remote --command "DELETE FROM login_attempts"
  ```

- **Compare "Manca il segreto AUTH_PEPPER":** in `.dev.vars` il valore di `AUTH_PEPPER` è vuoto o più corto di 32 caratteri. Sistemalo e ripeti il passo 8.5.

### Ho perso il telefono e i codici di recupero

C'è un comando di emergenza. Cancella la password salvata e la verifica in due passaggi. Dopo, torna valida la password iniziale (`DASHBOARD_PASSWORD` di `.dev.vars`). Regole e registro non vengono toccati.

Prima controlla che `DASHBOARD_PASSWORD` sia un valore che conosci solo tu. Se non ne sei sicuro, scrivi in `.dev.vars` una password nuova (almeno 12 caratteri) e ripeti `npx wrangler secret bulk .dev.vars`. Poi lancia il comando:

```bash
npx wrangler d1 execute DB --remote --command "DELETE FROM settings WHERE key IN ('password_hash','totp_secret','totp_last_step','recovery_codes')"
```

Subito dopo entra, cambia la password e riattiva la verifica in due passaggi (Parte 10).

### La dashboard dice che il bot è in pausa per un "problema di configurazione"

Il bot si ferma da solo quando Meta rifiuta le sue richieste. Così non fa danni. Le cause più comuni:

- **Token o numero dell'account sbagliati**, oppure segreti caricati in ritardo. Controlla `.dev.vars` e `wrangler.jsonc`, poi ripeti i passi 8.4 e 8.5.
- **Accesso ai messaggi spento** in Instagram (Parte 1, punto 2).
- **Un altro strumento è collegato ai messaggi** dello stesso account (per esempio un altro servizio di risposte automatiche). Instagram ne accetta uno solo: scollega l'altro.
- **L'account è tornato personale.** Deve restare professionale.

Dopo aver sistemato, clicca **Prova** o **Live** nel riquadro **Modalità** per ripartire.

### Il bot non vede i commenti

1. La **modalità** è Prova o Live (non Pausa)? La **regola** è attiva?
2. Il commento è **nuovo**, fatto dopo l'avvio, e da un account **diverso dal tuo**?
3. Quella persona ha già ricevuto la stessa regola nelle ultime 24 ore? In quel caso il bot tace apposta.
4. Aspetta 5 minuti: il bot ha un controllo di riserva che ogni 5 minuti rilegge i post recenti. Se il commento compare solo dopo questo tempo, gli avvisi di Meta non arrivano: ripeti le sezioni 9.1 e 9.2 e controlla che l'app sia pubblicata (9.4).
5. Per vedere in diretta cosa succede, scrivi nel terminale `npx wrangler tail` e fai un nuovo commento. Per uscire premi `Ctrl` + `C`.

### Il DM non arriva, ma compare una risposta pubblica

È normale in due casi: la persona non accetta messaggi da chi non segue, oppure il commento ha più di 7 giorni. Il bot allora la invita in pubblico a scrivere la parola chiave in DM.

### Una chiave è stata vista da altri

- **Token (`IG_ACCESS_TOKEN`):** nelle impostazioni del portfolio (Parte 4) revoca i token dell'utente di sistema e generane uno nuovo. Scrivilo in `.dev.vars`, poi `npx wrangler secret bulk .dev.vars`.
- **Chiave segreta dell'app (`META_APP_SECRET`):** in **Impostazioni dell'app** → **Di base** clicca **Reimposta**. Aggiorna `.dev.vars` e ripeti il comando qui sopra.
- **Password iniziale (`DASHBOARD_PASSWORD`):** se `.dev.vars` è stato visto, scrivi in `.dev.vars` un valore nuovo e lungo (almeno 12 caratteri) e ricarica i segreti con `npx wrangler secret bulk .dev.vars`. Fallo **prima** di usare il comando di emergenza: quel comando rende di nuovo valida questa password.
- **Password della dashboard:** cambiala dalla pagina **Sicurezza**.
- **Codice QR o codici di recupero:** in **Sicurezza** disattiva la verifica in due passaggi e riattivala. Nasce una chiave nuova con codici nuovi.
- **`AUTH_PEPPER`:** è l'unico caso scomodo. In `.dev.vars` cambia sia `AUTH_PEPPER` sia `DASHBOARD_PASSWORD`, ricarica i segreti, poi usa il [comando di emergenza](#ho-perso-il-telefono-e-i-codici-di-recupero) e rifai la Parte 10.

Se pensi che qualcuno sia entrato nella tua dashboard, in **Sicurezza** clicca **Esci da tutti i dispositivi**: chiude tutte le sessioni, anche la tua. Poi rientra, cambia la password e controlla i link delle regole.

### Qualcuno mi chiede di cancellare i suoi dati

La pagina `/data-deletion` promette la cancellazione entro 30 giorni. I dati si cancellano comunque da soli dopo 90 giorni. Per farlo prima ti serve il nome utente o il numero della persona.

**Dove trovarli.** Nella dashboard, in **Ultimi commenti e messaggi gestiti**, la colonna **Chi** mostra `@nome` per i commenti e un numero per i DM: per i DM il bot non salva il nome utente. Riconosci la persona dalla data e dal testo. Nel **Registro attività** trovi gli stessi dati, scritti come `@nome` oppure `utente 1234…`. La dashboard mostra solo le righe più recenti: per un DM più vecchio, questo comando elenca gli ultimi 50 con il loro numero:

```bash
npx wrangler d1 execute DB --remote --command "SELECT user_id, text FROM jobs WHERE kind = 'dm' ORDER BY updated_at DESC LIMIT 50"
```

**Con il nome utente** (commenti): mettilo al posto di `NOME_UTENTE`, senza la chiocciola.

```bash
npx wrangler d1 execute DB --remote --command "DELETE FROM jobs WHERE username = 'NOME_UTENTE'; DELETE FROM activity WHERE instr(message, '@NOME_UTENTE') > 0"
```

**Con il numero** (DM, oppure commenti senza nome utente): mettilo al posto di `NUMERO`.

```bash
npx wrangler d1 execute DB --remote --command "DELETE FROM jobs WHERE user_id = 'NUMERO'; DELETE FROM activity WHERE instr(message, 'utente NUMERO') > 0"
```

Se la persona ha scritto sia nei commenti sia in DM, usa tutti e due i comandi. Il comando con il nome utente può togliere dal registro anche le righe di nomi che cominciano allo stesso modo (per esempio `@anna` e `@anna_rossi`): si perde solo qualche riga di registro.

Altro non serve: degli avvisi di Meta il bot tiene solo il tipo di evento, senza testi né nomi, e i dati che evitano le risposte doppie (cooldown) si cancellano da soli dopo 2 giorni.

### Voglio spegnere tutto

Per una pausa: modalità **Pausa** nella dashboard. Per smettere del tutto: nel pannello di Cloudflare, **Workers & Pages** → il tuo Worker → **Settings** → elimina il Worker, e poi elimina il database D1. Su Meta revoca il token (Parte 4).

## Parte 13 — Aggiornare a una nuova versione

I tuoi dati (regole, registro, password) stanno su Cloudflare e non si perdono. I segreti restano dove sono: non vanno ricaricati.

1. Scarica il nuovo ZIP dalla pagina GitHub ufficiale di ZeroChat (sezione 6.3) e aprilo in una cartella nuova, per esempio `zerochat-nuovo`.
2. Copia dalla cartella vecchia a quella nuova i tuoi due file: `wrangler.jsonc` e `.dev.vars`. Uno dei due è un file nascosto: il modo più semplice è aprire la cartella vecchia in Visual Studio Code, fare clic destro sul file → **Copia**, poi aprire la cartella nuova e **Incolla**.
3. Apri la cartella nuova in Visual Studio Code e apri il terminale (sezione 6.4).
4. Scrivi, uno alla volta:

```bash
npm install
npm test
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
```

5. Apri la dashboard e controlla che tutto sia come prima.

**Ha funzionato se:** `npm test` finisce senza errori, il terzo comando dice che non c'è nulla da applicare oppure applica le novità, e la dashboard si apre.

**Non cambiare mai `AUTH_PEPPER`** durante un aggiornamento. Tieni la cartella vecchia finché non hai controllato che quella nuova funziona.

> Se usi Git, al posto dei punti 1 e 2 basta `git pull` nella cartella del progetto.

## Segnalare un problema

Per segnalare un errore in questa guida o nel programma, apri una segnalazione nella scheda **Issues** della pagina GitHub del progetto e compila il modulo. **Non incollare mai token, chiavi, il contenuto di `.dev.vars` o export del database in una segnalazione.**

Se il problema riguarda la sicurezza, non aprire una segnalazione pubblica: segui le istruzioni in [SECURITY.md](SECURITY.md).

---

ZeroChat è un progetto indipendente, non affiliato a Meta, Instagram, ManyChat o Cloudflare. I nomi e i marchi citati appartengono ai rispettivi proprietari.
