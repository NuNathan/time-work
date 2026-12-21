// Encryption for bank data at rest. Everything a bank sends through Plaid is
// sealed before it reaches the database: the access token, account names and
// numbers, balances and every transaction. Only the server holds the key
// (BANK_DATA_KEY), so a copy of the database, a backup or a dashboard view
// shows nothing readable.
//
// - seal/open use AES-256-GCM, which also detects any change to the stored
//   value. Each value is tied to a context, normally its owner's id, so a value
//   copied into another person's row won't open.
// - blindIndex gives a stable keyed hash (HMAC-SHA-256) of an identifier such
//   as a Plaid transaction id, so rows can be found by it without storing it.
// - The two purposes use separate keys derived from BANK_DATA_KEY with HKDF.
//
// `b1` names this format, so it can change later without confusing old rows.

const SEALED = /^b1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)$/;

type Keys = { seal: CryptoKey; index: CryptoKey };
const cache = new Map<string, Promise<Keys>>();

function fromHex(hex: string) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function toBase64Url(bytes: Uint8Array) {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string) {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

async function deriveKeys(keyHex: string): Promise<Keys> {
  if (!/^[0-9a-f]{64}$/i.test(keyHex))
    throw new Error('BANK_DATA_KEY must be 64 hex characters (32 bytes).');
  const master = await crypto.subtle.importKey('raw', fromHex(keyHex), 'HKDF', false, [
    'deriveKey',
  ]);
  const derive = (
    info: string,
    algorithm: { name: 'AES-GCM'; length: 256 } | { name: 'HMAC'; hash: 'SHA-256'; length: 256 },
    uses: ('encrypt' | 'decrypt' | 'sign')[],
  ) =>
    crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: utf8('timework-bank-v1'), info: utf8(info) },
      master,
      algorithm,
      false,
      uses,
    );
  const [seal, index] = await Promise.all([
    derive('seal', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
    derive('index', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']),
  ]);
  return { seal, index };
}

function keys(keyHex: string) {
  let found = cache.get(keyHex);
  if (!found) {
    found = deriveKeys(keyHex);
    // Don't keep a failed derivation, so a corrected key works without a restart.
    found.catch(() => cache.delete(keyHex));
    cache.set(keyHex, found);
  }
  return found;
}

export const isSealed = (stored: string) => SEALED.test(stored);

/** Encrypts a value as JSON, tied to `context` (usually the owner's id). */
export async function seal(value: unknown, keyHex: string, context: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(context) },
    (await keys(keyHex)).seal,
    utf8(JSON.stringify(value)),
  );
  return `b1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(sealed))}`;
}

/** Decrypts a sealed value. Throws if the key, context or value is wrong. */
export async function open<T>(stored: string, keyHex: string, context: string): Promise<T> {
  const match = SEALED.exec(stored);
  if (!match) throw new Error('This bank data is not sealed.');
  const key = (await keys(keyHex)).seal;
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(match[1]), additionalData: utf8(context) },
      key,
      fromBase64Url(match[2]),
    );
  } catch {
    throw new Error('Could not decrypt bank data. Has BANK_DATA_KEY changed?');
  }
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

/** A keyed hash of an identifier, to look rows up without storing the identifier. */
export async function blindIndex(value: string, keyHex: string, context: string) {
  const mac = await crypto.subtle.sign(
    'HMAC',
    (await keys(keyHex)).index,
    utf8(context + '\u0000' + value),
  );
  return toBase64Url(new Uint8Array(mac).slice(0, 24));
}
