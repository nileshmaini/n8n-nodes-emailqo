// PROVISIONAL signature scheme (proposed in spec/webhooks.md):
//   EmailQo-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${rawBody}`)>
// Uses Web Crypto so it runs in Node >= 20, edge runtimes, Zapier and n8n.
import { WebhookEvent } from "./schemas/webhooks.js";
import { subtleCrypto } from "./runtime.js";

export const SIGNATURE_HEADER = "emailqo-signature";

const enc = new TextEncoder();

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await subtleCrypto().importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await subtleCrypto().sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Build a signature header (used by the mock and by tests). */
export async function signWebhookPayload(rawBody: string, secret: string, timestampSec = Math.floor(Date.now() / 1000)) {
  return `t=${timestampSec},v1=${await hmacHex(secret, `${timestampSec}.${rawBody}`)}`;
}

/**
 * Verify a delivery. Pass the raw request body exactly as received (not re-serialised JSON).
 * Returns false on a bad signature or a timestamp outside the tolerance window (replay protection).
 */
export async function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) } = {},
): Promise<boolean> {
  if (!signatureHeader) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) return false;
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  return timingSafeEqualHex(await hmacHex(secret, `${t}.${rawBody}`), parts.v1);
}

/** Verify, then parse the event. Throws if the signature is invalid. */
export async function constructWebhookEvent(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  opts?: { toleranceSec?: number; nowSec?: number },
): Promise<WebhookEvent> {
  if (!(await verifyWebhookSignature(rawBody, signatureHeader, secret, opts))) {
    throw new Error("Invalid EmailQo webhook signature");
  }
  return WebhookEvent.parse(JSON.parse(rawBody));
}
