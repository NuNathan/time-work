import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRate, validRate } from '../src/rate';
import { firstName } from '../src/profile';

test('rates are blank or dollars and cents', () => {
  // "18." is allowed so a rate can be typed one key at a time.
  for (const ok of ['', '  ', '18', '18.', '18.5', '18.50', '.5', '0']) assert.ok(validRate(ok), ok);
  for (const bad of ['18.505', '-1', 'abc', '1e3', '$18']) assert.ok(!validRate(bad), bad);
  assert.equal(parseRate(' 18.50 '), 18.5);
  assert.equal(parseRate(''), null);
});

test('first names come from the first word', () => {
  assert.equal(firstName('  Ana María Lopez '), 'Ana');
  assert.equal(firstName('Sam'), 'Sam');
  assert.equal(firstName(''), '');
});
