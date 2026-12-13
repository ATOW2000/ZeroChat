// Piccole utilità condivise. `clock` e `rng` sono sostituibili nei test.
export const clock = { now: (): number => Date.now() };
export const rng = { random: (): number => Math.random() };

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// Confronto a tempo costante: non rivela quanti caratteri coincidono.
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Escape HTML per tutto ciò che arriva da utenti o da Instagram.
export function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;"
  );
}

export function pick<T>(items: T[]): T | undefined {
  return items.length ? items[Math.floor(rng.random() * items.length)] : undefined;
}

// Segnaposto supportati nei testi: {username} e {keyword}.
export function fill(template: string, vars: { username?: string | null; keyword?: string | null }): string {
  return template
    .replace(/\{username\}/g, vars.username ?? "")
    .replace(/\{keyword\}/g, vars.keyword ?? "");
}

export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// Le date di Instagram arrivano come "2026-12-12T19:11:39+0000".
export function parseGraphTime(value: string | undefined | null): number {
  if (!value) return NaN;
  return Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

export function fmtDateTime(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("it-IT", {
    timeZone: "Europe/Rome",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("it-IT", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit" });
}
