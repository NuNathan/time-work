import test from 'node:test';
import assert from 'node:assert/strict';
import { Secret, TOTP } from 'otpauth/slim';
import {
  checkAppCode,
  cleanRecoveryCode,
  decryptSecret,
  encryptSecret,
  groupSecret,
  isAppCode,
  isEncryptedSecret,
  isRecoveryCode,
  newRecoveryCodes,
  newSecret,
  newToken,
  RECOVERY_CODE_COUNT,
  setupLink,
  sha256,
} from '../src/two-factor';

// RFC 6238 appendix B: the SHA-1 key is the ASCII "12345678901234567890".
const rfcSecret = new Secret({
  buffer: new TextEncoder().encode('12345678901234567890').buffer as ArrayBuffer,
}).base32;
const codeAt = (secret: string, timestamp: number) =>
  new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate({ timestamp });

test('app codes match the RFC 6238 test vectors', () => {
  // The RFC lists 8-digit codes; a 6-digit code is the last six digits.
  for (const [seconds, code] of [
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ] as const) {
    const now = seconds * 1000;
    assert.equal(checkAppCode(rfcSecret, code, null, now), Math.floor(seconds / 30));
  }
});

test('app codes allow one step of drift, and none beyond', () => {
  const secret = newSecret();
  const now = 1_800_000_000_000;
  const step = Math.floor(now / 30000);
  assert.equal(checkAppCode(secret, codeAt(secret, now - 30000), null, now), step - 1);
  assert.equal(checkAppCode(secret, codeAt(secret, now + 30000), null, now), step + 1);
  assert.equal(checkAppCode(secret, codeAt(secret, now - 60000), null, now), null);
  assert.equal(checkAppCode(secret, codeAt(secret, now + 60000), null, now), null);
});

test('an accepted app code cannot be used again', () => {
  const secret = newSecret();
  const now = 1_800_000_000_000;
  const code = codeAt(secret, now);
  const step = checkAppCode(secret, code, null, now);
  assert.notEqual(step, null);
  assert.equal(checkAppCode(secret, code, step, now + 5000), null);
  // An older code inside the drift window is refused too.
  assert.equal(checkAppCode(secret, codeAt(secret, now - 30000), step, now), null);
});

test('app codes tolerate spaces and dashes, and reject other input', () => {
  const secret = newSecret();
  const now = 1_800_000_000_000;
  const code = codeAt(secret, now);
  assert.notEqual(checkAppCode(secret, `${code.slice(0, 3)} ${code.slice(3)}`, null, now), null);
  assert.equal(checkAppCode(secret, '', null, now), null);
  assert.equal(checkAppCode(secret, 'abcdef', null, now), null);
  assert.equal(checkAppCode(secret, code + '0', null, now), null);
  assert.ok(isAppCode('123 456'));
  assert.ok(!isAppCode('12345'));
});

test('the setup link carries the issuer, account and key', () => {
  const secret = newSecret();
  assert.equal(secret.length, 32);
  const link = new URL(setupLink(secret, 'sam@example.com'));
  assert.equal(link.protocol, 'otpauth:');
  assert.equal(link.host, 'totp');
  assert.equal(decodeURIComponent(link.pathname), '/Timework:sam@example.com');
  assert.equal(link.searchParams.get('secret'), secret);
  assert.equal(link.searchParams.get('issuer'), 'Timework');
  assert.equal(groupSecret('ABCDEFGHIJ'), 'ABCD EFGH IJ');
});

test('recovery codes are unique, well formed and forgiving to type', () => {
  const codes = newRecoveryCodes();
  assert.equal(codes.length, RECOVERY_CODE_COUNT);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of codes) {
    assert.match(code, /^[0-9a-hjkmnp-tv-z]{5}-[0-9a-hjkmnp-tv-z]{5}$/);
    assert.ok(isRecoveryCode(code));
    assert.equal(cleanRecoveryCode(` ${code.toUpperCase()} `), code.replace('-', ''));
  }
  assert.equal(cleanRecoveryCode('O1IL0-abcde'), '01110abcde');
  assert.ok(!isRecoveryCode('123456'));
  assert.ok(!isRecoveryCode('uuuuu-uuuuu'));
});

test('tokens are random and hashes are SHA-256', async () => {
  assert.match(newToken(), /^[0-9a-f]{64}$/);
  assert.notEqual(newToken(), newToken());
  assert.equal(
    await sha256('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('authenticator keys are encrypted for one owner with one key', async () => {
  const key = 'a1'.repeat(32);
  const secret = newSecret();
  const stored = await encryptSecret(secret, key, 'user1');
  assert.ok(isEncryptedSecret(stored));
  assert.ok(!stored.includes(secret));
  assert.ok(!isEncryptedSecret(secret));
  assert.equal(await decryptSecret(stored, key, 'user1'), secret);
  // A fresh IV each time, so equal keys don't look equal in the database.
  assert.notEqual(await encryptSecret(secret, key, 'user1'), stored);

  await assert.rejects(decryptSecret(stored, 'b2'.repeat(32), 'user1'), /TWO_FACTOR_KEY changed/);
  await assert.rejects(decryptSecret(stored, key, 'user2'), /TWO_FACTOR_KEY changed/);
  const tampered = stored.slice(0, -1) + (stored.endsWith('0') ? '1' : '0');
  await assert.rejects(decryptSecret(tampered, key, 'user1'), /TWO_FACTOR_KEY changed/);
  await assert.rejects(decryptSecret(secret, key, 'user1'), /not encrypted/);
  await assert.rejects(encryptSecret(secret, 'short', 'user1'), /64 hex characters/);
});
