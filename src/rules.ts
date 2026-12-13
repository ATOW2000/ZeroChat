import type { RuleInput } from "./types";

// Regola di esempio creata al primo avvio (parola chiave "GUIDE"). rules.example.json ne è una copia.
export const EXAMPLE_RULE: RuleInput = {
  name: "Guida gratuita",
  keywords: ["GUIDE"],
  match_type: "contains",
  comments: true,
  dms: true,
  posts: [],
  message: "Ciao! 👋 Ecco la guida che hai chiesto:",
  button_title: "Scarica la guida",
  button_url: "https://example.com",
  follow_up: "Seguici per non perderti i prossimi contenuti 😉",
  success_replies: ["Inviato 📩", "Controlla i DM 📩", "Te l'ho mandata in privato ✨"],
  fallback_replies: [
    "@{username} non riesco a scriverti in privato: mandami un DM con la parola {keyword} e te la invio subito 📩",
  ],
  enabled: true,
};

// Valori iniziali del modulo "Nuova regola": campi vuoti, risposte pubbliche come nella regola di esempio.
export const NEW_RULE_DEFAULTS: RuleInput = {
  ...EXAMPLE_RULE,
  name: "",
  keywords: [],
  message: "",
  button_title: "",
  button_url: "",
  follow_up: "",
};

// Limiti controllati solo quando si salva o si importa una regola: quelle già salvate si caricano sempre.
export const LIMITS = {
  name: 80,
  keyword: 60,
  keywords: 50, // numero di parole chiave
  message: 640, // testo massimo di un messaggio con bottone
  followUp: 1000,
  buttonTitle: 20,
  reply: 300,
  replies: 20, // numero di risposte in ciascun elenco
};

function lines(value: unknown): string[] {
  return String(value ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Le keyword si possono separare con virgole o andando a capo.
function parseKeywords(value: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of String(value ?? "").split(/[,\n]/).map((s) => s.trim()).filter(Boolean)) {
    const key = k.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(k);
    }
  }
  return out;
}

export interface RuleFormValues {
  name?: unknown;
  keywords?: unknown;
  match_type?: unknown;
  comments?: unknown;
  dms?: unknown;
  posts?: unknown[];
  message?: unknown;
  button_title?: unknown;
  button_url?: unknown;
  follow_up?: unknown;
  success_replies?: unknown;
  fallback_replies?: unknown;
  enabled?: unknown;
}

// Post: se ne è selezionato almeno uno la regola vale solo lì, altrimenti su tutti.
export function ruleFromForm(form: RuleFormValues): RuleInput {
  return {
    name: String(form.name ?? "").trim(),
    keywords: parseKeywords(form.keywords),
    match_type: form.match_type === "exact" ? "exact" : "contains",
    comments: form.comments === "on" || form.comments === true,
    dms: form.dms === "on" || form.dms === true,
    posts: (form.posts ?? []).map(String).filter(Boolean),
    message: String(form.message ?? "").trim(),
    button_title: String(form.button_title ?? "").trim(),
    button_url: String(form.button_url ?? "").trim(),
    follow_up: String(form.follow_up ?? "").trim(),
    success_replies: lines(form.success_replies),
    fallback_replies: lines(form.fallback_replies),
    enabled: form.enabled === "on" || form.enabled === true,
  };
}

// Restituisce l'elenco degli errori, in italiano, da mostrare nel modulo.
export function validateRule(rule: RuleInput): string[] {
  const errors: string[] = [];
  if (!rule.name) errors.push("Dai un nome alla regola.");
  if (rule.name.length > LIMITS.name) errors.push(`Il nome può avere al massimo ${LIMITS.name} caratteri.`);
  if (rule.keywords.length === 0) errors.push("Inserisci almeno una parola chiave.");
  if (rule.keywords.length > LIMITS.keywords) errors.push(`Puoi inserire al massimo ${LIMITS.keywords} parole chiave.`);
  if (rule.keywords.some((k) => k.length > LIMITS.keyword)) errors.push(`Ogni parola chiave può avere al massimo ${LIMITS.keyword} caratteri.`);
  if (!rule.comments && !rule.dms) errors.push("Scegli se la regola risponde ai commenti, ai DM o a entrambi.");
  if (!rule.message) errors.push("Scrivi il messaggio da mandare in DM.");
  if (rule.message.length > LIMITS.message) errors.push(`Il messaggio può avere al massimo ${LIMITS.message} caratteri.`);
  if (rule.follow_up.length > LIMITS.followUp) errors.push(`Il secondo messaggio può avere al massimo ${LIMITS.followUp} caratteri.`);
  if (rule.comments && rule.follow_up) {
    const joined = rule.message.length + 2 + rule.follow_up.length;
    if (joined > LIMITS.message)
      errors.push(
        `Per i commenti messaggio e secondo messaggio vengono uniti in un solo DM: insieme possono avere al massimo ${LIMITS.message} caratteri (ora ${joined}).`
      );
  }
  if (rule.button_title && !rule.button_url) errors.push("Hai scritto il testo del bottone ma manca il link.");
  if (rule.button_url && !rule.button_title) errors.push("Hai inserito il link ma manca il testo del bottone.");
  if (rule.button_title.length > LIMITS.buttonTitle) errors.push(`Il testo del bottone può avere al massimo ${LIMITS.buttonTitle} caratteri.`);
  if (rule.button_url && !/^https:\/\/[^\s]+\.[^\s]+$/i.test(rule.button_url)) errors.push("Il link del bottone deve iniziare con https:// ed essere un indirizzo valido.");
  if ([...rule.success_replies, ...rule.fallback_replies].some((r) => r.length > LIMITS.reply))
    errors.push(`Ogni risposta pubblica può avere al massimo ${LIMITS.reply} caratteri.`);
  if (rule.success_replies.length > LIMITS.replies || rule.fallback_replies.length > LIMITS.replies)
    errors.push(`Ogni elenco di risposte pubbliche può contenerne al massimo ${LIMITS.replies}.`);
  return errors;
}
