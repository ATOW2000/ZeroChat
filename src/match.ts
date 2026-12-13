import type { MatchType, Rule } from "./types";

// Riduce un testo a parole confrontabili: niente maiuscole, accenti, emoji,
// punteggiatura o @menzioni. "Voglio la GUIDA!! 🔥 @amico" -> ["voglio", "la", "guida"]
export function normalize(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // accenti staccati dalla lettera da NFKD
    .toLowerCase()
    .replace(/@[\p{L}\p{N}._]+/gu, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

// "exact": tutto il commento è la keyword. "contains": la keyword compare come
// parola o frase intera. Gli spazi non contano: "AI SEO" trova anche "aiseo".
export function keywordMatches(text: string, keyword: string, mode: MatchType): boolean {
  const words = normalize(text);
  const target = normalize(keyword).join("");
  if (!target || words.length === 0) return false;
  if (mode === "exact") return words.join("") === target;

  // Parole consecutive, unite senza spazi, che formano esattamente la keyword.
  for (let i = 0; i < words.length; i++) {
    let joined = "";
    for (let j = i; j < words.length && joined.length < target.length; j++) {
      joined += words[j];
      if (joined === target) return true;
    }
  }
  return false;
}

interface RuleMatch {
  rule: Rule;
  keyword: string;
}

// Prima regola attiva (nell'ordine della dashboard) che corrisponde al testo.
export function findRule(
  rules: Rule[],
  text: string,
  channel: "comment" | "dm",
  mediaId?: string | null,
  opts: { ignorePosts?: boolean } = {}
): RuleMatch | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (channel === "comment" && !rule.comments) continue;
    if (channel === "dm" && !rule.dms) continue;
    if (!opts.ignorePosts && channel === "comment" && rule.posts.length > 0 && (!mediaId || !rule.posts.includes(mediaId))) continue;
    for (const keyword of rule.keywords) {
      if (keywordMatches(text, keyword, rule.match_type)) return { rule, keyword };
    }
  }
  return null;
}

// Per il tester della dashboard: perché nessuna regola risponde a questo testo.
export function explainNoMatch(rules: Rule[], text: string, channel: "comment" | "dm"): string[] {
  const reasons: string[] = [];
  for (const rule of rules) {
    const exact = rule.keywords.find((k) => keywordMatches(text, k, rule.match_type));
    const loose = rule.keywords.find((k) => keywordMatches(text, k, "contains"));
    if (!exact && !loose) continue;
    const name = `“${rule.name}”`;
    if (!exact && loose) {
      reasons.push(`La regola ${name} contiene la parola “${loose}”, ma è impostata su “solo la parola esatta”: il ${channel === "dm" ? "messaggio" : "commento"} deve essere soltanto “${loose}”.`);
      continue;
    }
    if (!rule.enabled) reasons.push(`La regola ${name} ha la parola “${exact}” ma è spenta.`);
    else if (channel === "comment" && !rule.comments) reasons.push(`La regola ${name} ha la parola “${exact}” ma risponde solo ai DM (casella “Ai commenti” non spuntata).`);
    else if (channel === "dm" && !rule.dms) reasons.push(`La regola ${name} ha la parola “${exact}” ma risponde solo ai commenti (casella “Ai messaggi diretti” non spuntata).`);
  }
  return reasons;
}
