export interface Env {
  DB: D1Database;
  // Segreti (wrangler secret)
  META_APP_SECRET: string;
  WEBHOOK_VERIFY_TOKEN: string;
  IG_ACCESS_TOKEN: string;
  DASHBOARD_PASSWORD: string; // password iniziale: vale finché non la cambi dalla dashboard
  AUTH_PEPPER?: string; // "pepe" per l'impronta della password e la cifratura della 2FA
  // Variabili (wrangler.jsonc)
  IG_ACCOUNT_ID: string;
  IG_USERNAME: string;
  GRAPH_API_VERSION?: string;
}

export type Mode = "live" | "dry_run" | "paused";
export type MatchType = "exact" | "contains";

export interface Rule {
  id: number;
  name: string;
  keywords: string[];
  match_type: MatchType;
  comments: boolean;
  dms: boolean;
  posts: string[]; // ID dei post; vuoto = tutti
  message: string;
  button_title: string;
  button_url: string;
  follow_up: string;
  success_replies: string[];
  fallback_replies: string[];
  enabled: boolean;
  position: number;
}

export type RuleInput = Omit<Rule, "id" | "position">;

export interface Job {
  id: number;
  kind: "comment" | "dm";
  source_id: string;
  rule_id: number | null;
  keyword: string | null;
  user_id: string;
  username: string | null;
  media_id: string | null;
  text: string | null;
  event_time: number;
  stage: "new" | "public_success" | "public_fallback" | "dm_followup";
  status: "pending" | "processing" | "done" | "skipped" | "failed";
  attempts: number;
  next_attempt_at: number;
  dry: number;
  result: string | null;
  created_at: number;
  updated_at: number;
}
