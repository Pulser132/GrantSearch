/** Signed, expiring session cookie: `<expiresAtMs>.<base64url HMAC>`. */

export const SESSION_COOKIE = "gs_session";
export const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

const encoder = new TextEncoder();

async function hmacKey(secret: string, usage: "sign" | "verify") {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

function toBase64Url(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function fromBase64Url(text: string) {
  try {
    const bin = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function issueSession(secret: string, now: Date) {
  const expiresAt = String(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000);
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(expiresAt));
  return `${expiresAt}.${toBase64Url(sig)}`;
}

export async function verifySession(secret: string, value: string | undefined, now: Date) {
  if (!value) return false;
  const [expiresAt, sig, ...rest] = value.split(".");
  if (!expiresAt || !sig || rest.length > 0 || !/^\d+$/.test(expiresAt)) return false;
  const sigBytes = fromBase64Url(sig);
  if (!sigBytes) return false;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), sigBytes, encoder.encode(expiresAt));
  return valid && Number(expiresAt) > now.getTime();
}

/** Constant-time password check: compare HMACs of both values under a fresh key. */
export async function passwordMatches(expected: string, given: string) {
  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]) as CryptoKey;
  const expectedMac = await crypto.subtle.sign("HMAC", key, encoder.encode(expected));
  return crypto.subtle.verify("HMAC", key, expectedMac, encoder.encode(given));
}
