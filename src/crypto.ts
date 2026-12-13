// Crittografia per l'accesso alla dashboard: codici 2FA (TOTP, RFC 6238), cifratura AES-GCM,
// impronta della password (PBKDF2 con "pepe" segreto). Solo Web Crypto, nessuna libreria.
import { timingSafeEqual } from "./util";

const te = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

async function hmacRaw(secret: string | Uint8Array, data: string | Uint8Array, hash = "SHA-256"): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    typeof secret === "string" ? te.encode(secret) : secret,
    { name: "HMAC", hash },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, typeof data === "string" ? te.encode(data) : data));
}

export async function hmacHex(secret: string, data: string | Uint8Array | ArrayBuffer): Promise<string> {
  return toHex(await hmacRaw(secret, data instanceof ArrayBuffer ? new Uint8Array(data) : data));
}

// ---------- Base32 (le chiavi delle app di autenticazione) ----------

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return new Uint8Array(out);
}

// ---------- TOTP ----------

export const TOTP_STEP_MS = 30_000;

export async function hotp(secret: Uint8Array, counter: number, digits = 6): Promise<string> {
  const msg = new Uint8Array(8);
  const view = new DataView(msg.buffer);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const mac = await hmacRaw(secret, msg, "SHA-1");
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

// Accetta il codice del passo attuale, di quello prima e di quello dopo (orologi un po' sfasati).
// Un codice già usato (passo <= lastStep) viene rifiutato: niente riutilizzi.
export async function verifyTotp(secret: Uint8Array, code: string, now: number, lastStep: number): Promise<number | null> {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const current = Math.floor(now / TOTP_STEP_MS);
  for (const step of [current - 1, current, current + 1]) {
    if (step <= lastStep) continue;
    if (timingSafeEqual(await hotp(secret, step), clean)) return step;
  }
  return null;
}

export function otpauthUri(secretB32: string, account: string, issuer = "ZeroChat"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// ---------- Cifratura del segreto 2FA ----------

async function aesKey(pepper: string): Promise<CryptoKey> {
  // Etichetta storica: NON cambiarla, o la chiave della 2FA già salvata non si decifra più.
  const raw = await hmacRaw(pepper, "superchatter:totp-encryption-key");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptText(pepper: string, plain: string): Promise<string> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(pepper), te.encode(plain)));
  return `${toHex(iv)}.${toHex(ct)}`;
}

export async function decryptText(pepper: string, data: string): Promise<string | null> {
  try {
    const [iv, ct] = data.split(".");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromHex(iv) }, await aesKey(pepper), fromHex(ct));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

// ---------- Password ----------
// Impronta = PBKDF2(HMAC(pepe, password)). Il pepe è un segreto di Cloudflare, fuori dal database:
// chi rubasse solo il database non potrebbe provare password offline.

const PBKDF2_ITERATIONS = 10_000; // limitate dal tempo di CPU del piano gratuito; il pepe fa il resto

export interface PasswordRecord {
  salt: string;
  iter: number;
  hash: string;
}

export async function hashPassword(pepper: string, password: string, salt?: string, iter = PBKDF2_ITERATIONS): Promise<PasswordRecord> {
  const saltBytes = salt ? fromHex(salt) : randomBytes(16);
  const peppered = await hmacRaw(pepper, `password:${password}`);
  const base = await crypto.subtle.importKey("raw", peppered, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: iter }, base, 256);
  return { salt: toHex(saltBytes), iter, hash: toHex(new Uint8Array(bits)) };
}

export async function checkPasswordRecord(pepper: string, password: string, record: PasswordRecord): Promise<boolean> {
  const candidate = await hashPassword(pepper, password, record.salt, record.iter);
  return timingSafeEqual(candidate.hash, record.hash);
}

// Codici di recupero: "abcd-efgh-jkmn", salvati solo come impronta.
export function newRecoveryCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(12);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export async function hashRecoveryCode(pepper: string, code: string): Promise<string> {
  return toHex(await hmacRaw(pepper, `recovery:${code.toLowerCase().replace(/[^a-z0-9]/g, "")}`));
}
