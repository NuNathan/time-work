import test from 'node:test';
import assert from 'node:assert/strict';
import { mayRegister } from '../src/profile';

test('a blank sign-up list lets anyone register', () => {
  assert.equal(mayRegister('a@b.com'), true);
  assert.equal(mayRegister('a@b.com', ''), true);
  assert.equal(mayRegister('a@b.com', ' , '), true);
});

test('a sign-up list allows only its addresses and domains', () => {
  const list = 'Ana@Example.com, @family.ca  ben@work.org';
  assert.equal(mayRegister('ana@example.com', list), true);
  assert.equal(mayRegister(' ANA@example.com ', list), true);
  assert.equal(mayRegister('anyone@family.ca', list), true);
  assert.equal(mayRegister('ben@work.org', list), true);
  assert.equal(mayRegister('cal@example.com', list), false);
  assert.equal(mayRegister('ana@notfamily.ca', list), false);
  assert.equal(mayRegister('x@sub.family.ca', list), false);
});
