// Two-step sign-in: codes from an authenticator app (TOTP, RFC 6238) and
// one-time recovery codes for when the app isn't available.
//
// `otpauth/slim` uses @noble/hashes rather than node:crypto, so it runs in the
// Convex runtime, browsers and Node alike.
import { Secret, TOTP } from 'otpauth/slim';

const ISSUER = 'Timework';

// The defaults that every authenticator app supports. Some apps ignore other
// values in the setup link, so changing these would break them.
function totp(secret: string, label = '') {
  return new TOTP({
    issuer: ISSUER,
    label,
    secret: Secret.fromBase32(secret),
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
  });
}

/** A new 160-bit shared key, base32-encoded, as RFC 4226 recommends. */
export const newSecret = () => new Secret({ size: 20 }).base32;

/** The otpauth:// link an authenticator app reads from the setup QR code. */
export const setupLink = (secret: string, email: string) => totp(secret, email).toString();

/** The shared key in groups of four, for typing into an app by hand. */
export const groupSecret = (secret: string) => secret.replace(/(.{4})(?=.)/g, '$1 ');

/** Removes the spaces and dashes people type or paste into a code. */
export const cleanCode = (input: string) => input.replace(/[\s-]/g, '').toLowerCase();

export const isAppCode = (input: string) => /^\d{6}$/.test(cleanCode(input));

/**
 * Checks a code from the authenticator app, allowing one 30-second step of
 * clock drift either way. Returns the time step the code belongs to, or null
 * when it's wrong or its step is at or before `lastStep`, so an accepted code
 * can't be used again.
 */
export function checkAppCode(
  secret: string,
  code: string,
  lastStep: number | null,
  now: number,
): number | null {
  const app = totp(secret);
  const delta = app.validate({
    token: cleanCode(code),
    timestamp: now,
    window: 1,
    afterCounter: lastStep,
  });
  return delta === null ? null : app.counter({ timestamp: now }) + delta;
}

// Crockford's base32: no i, l, o or u, so codes are hard to misread. 32
// symbols, so `byte & 31` picks one without bias. 10 symbols is 50 bits.
const RECOVERY_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const RECOVERY_LENGTH = 10;
export const RECOVERY_CODE_COUNT = 10;

/** Fresh recovery codes, shown as `xxxxx-xxxxx`. */
export function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const bytes = crypto.getRandomValues(new Uint8Array(RECOVERY_LENGTH));
    const code = Array.from(bytes, (b) => RECOVERY_ALPHABET[b & 31]).join('');
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}

/** A recovery code as stored: lowercase, no dashes, look-alikes mapped. */
export function cleanRecoveryCode(input: string) {
  return cleanCode(input).replace(/o/g, '0').replace(/[il]/g, '1');
}

export const isRecoveryCode = (input: string) =>
  new RegExp(`^[${RECOVERY_ALPHABET}]{${RECOVERY_LENGTH}}$`).test(cleanRecoveryCode(input));

/** A random token for the client to hold between the password and code steps. */
export function newToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** SHA-256 as hex. Recovery codes and tokens are stored only as hashes. */
export async function sha256(text: string) {
  return toHex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  );
}

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

// The authenticator key has to be stored in a form the server can read back,
// so it is encrypted rather than hashed. AES-256-GCM detects any change to the
// stored value. The owner's id is checked along with it, so a value copied to
// another person's row won't decrypt either. `v1` names this format.
const ENCRYPTED = /^v1\.([0-9a-f]{24})\.([0-9a-f]+)$/;

async function aesKey(keyHex: string) {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error('TWO_FACTOR_KEY must be 64 hex characters (32 bytes).');
  }
  return await crypto.subtle.importKey('raw', fromHex(keyHex), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export const isEncryptedSecret = (stored: string) => ENCRYPTED.test(stored);

/** Encrypts an authenticator key for storage, tied to its owner's id. */
export async function encryptSecret(secret: string, keyHex: string, owner: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner) },
    await aesKey(keyHex),
    new TextEncoder().encode(secret),
  );
  return `v1.${toHex(iv)}.${toHex(new Uint8Array(sealed))}`;
}

/** Decrypts a stored authenticator key. Throws if the key, owner or value is wrong. */
export async function decryptSecret(stored: string, keyHex: string, owner: string) {
  const match = ENCRYPTED.exec(stored);
  if (!match) {
    throw new Error('The stored two-step key is not encrypted.');
  }
  const key = await aesKey(keyHex);
  try {
    const secret = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromHex(match[1]), additionalData: new TextEncoder().encode(owner) },
      key,
      fromHex(match[2]),
    );
    return new TextDecoder().decode(secret);
  } catch {
    throw new Error('Could not decrypt a two-step key. Has TWO_FACTOR_KEY changed?');
  }
}

function fromHex(hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
