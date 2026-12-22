import assert from 'node:assert/strict';
import test from 'node:test';
import { profileProblem, provinceOptions } from '../src/profile';
import { estimateTaxes, taxTakenOff, taxWithTakeHome, taxYearFor } from '../src/taxes';
import tables from '../src/tax-brackets.json';
import { annualIncome } from '../src/earnings';

const pay = (amount: number) => new Map([[2026, amount]]);
function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 0.005, `${actual} vs ${expected}`);
}

test('profile validation requires a name, email and supported province or territory', () => {
  assert.ok(profileProblem('username', 'Alex', 'AB'));
  assert.ok(profileProblem('a@b.ca', '   ', 'ON'));
  assert.ok(profileProblem('a@b.ca', 'Alex', 'XX'));
  assert.ok(profileProblem('a@b.ca', 'Alex', 'constructor'));
  assert.equal(provinceOptions.length, 13);
  for (const { value } of provinceOptions)
    assert.equal(profileProblem('alex+work@example.ca', 'Alex C', value), null);
});

test('both tax years cover all signup choices, with increasing bracket thresholds', () => {
  for (const { value } of provinceOptions) {
    for (const year of [2025, 2026] as const) {
      const { starts, rates } = tables[year].regions[value];
      assert.equal(starts.length, rates.length);
      assert.equal(starts[0], 0);
      assert.ok(starts.slice(1).every((x, i) => x > starts[i]));
      for (const amount of [...starts, 500000]) {
        const t = estimateTaxes(new Map([[year, amount]]), {}, value)!;
        assert.ok(t.totalTax >= 0 && t.totalTax <= amount);
        near(t.totalTax + t.netIncome, amount);
      }
    }
    // A year before the tables uses the first year's rates.
    assert.equal(
      estimateTaxes(new Map([[2024, 40000]]), {}, value)!.totalTax,
      estimateTaxes(new Map([[2025, 40000]]), {}, value)!.totalTax,
    );
  }
});

test('2026 Alberta employment crosses the federal threshold before the provincial one', () => {
  const t = estimateTaxes(pay(60000), {}, 'AB')!;
  near(t.cpp, 56500 * 0.0595);
  near(t.ei, 978);
  const credits = 2796.75 + 978;
  near(t.federal, (58523 - 16452 - 1501 - credits) * 0.14 + (59435 - 58523) * 0.205);
  near(t.provincial, (59435 - 22769 - credits) * 0.08);
  near(estimateTaxes(pay(2000))!.ei, 0);
  near(estimateTaxes(pay(2005))!.ei, 5);
});

test('the BC reduction and Ontario health premium apply at low income', () => {
  near(estimateTaxes(pay(25000), {}, 'ON')!.provincial, 287.1);
  near(estimateTaxes(pay(25000), {}, 'BC')!.provincial, 0);
  near(
    estimateTaxes(pay(30000), {}, 'BC')!.provincial,
    (29735 - 13216 - 26500 * 0.0495 - 489) * 0.056 - 690 + (29735 - 25570) * 0.0356,
  );
});

test('Quebec applies the pension and insurance caps, worker deduction and abatement', () => {
  const t = estimateTaxes(pay(120000), {}, 'QC')!;
  near(t.cpp, 0);
  near(t.qpp, 4895.3);
  near(t.ei, 895.7);
  near(t.qpip, 442.9);
  near(
    t.provincial,
    (54345 - 18952) * 0.14 + (108680 - 54345) * 0.19 + (120000 - 1127 - 1450 - 108680) * 0.24,
  );
  near(
    t.federal,
    ((58523 - 16452 - 1501 - 3768.3 - 895.7 - 442.9) * 0.14 +
      (117045 - 58523) * 0.205 +
      (118873 - 117045) * 0.26) *
      0.835,
  );
  const business = estimateTaxes(pay(120000), { self: pay(120000) }, 'QC')!;
  near(business.qpp, t.qpp * 2);
  near(business.ei, 0);
  near(business.qpip, 103000 * 0.00764);
});

test('declared Quebec tips respect non-insurable employment', () => {
  const { add, income, split } = annualIncome();
  add(2026, 20000);
  add(2026, 5000, 'noEi', true);
  add(2026, 5000, 'employee', true);
  const qc = estimateTaxes(income, split, 'QC')!;
  near(qc.ei, 25000 * 0.013);
  near(qc.qpp, 26500 * 0.063);
  const ab = estimateTaxes(income, split, 'AB')!;
  near(ab.ei, 20000 * 0.0163);
  near(ab.cpp, 16500 * 0.0595);
});

test('take-home pay counts as income but is not taxed again', () => {
  const taxed = estimateTaxes(pay(40000), {}, 'ON')!;
  const { add, income, split } = annualIncome();
  add(2026, 40000);
  add(2026, 20000, 'employee', false, true);
  const mixed = estimateTaxes(income, split, 'ON')!;
  near(mixed.totalTax, taxed.totalTax);
  near(mixed.netIncome, taxed.netIncome + 20000);
  // Only take-home pay: no tax at all.
  const only = annualIncome();
  only.add(2026, 30000, 'self', false, true);
  const none = estimateTaxes(only.income, only.split, 'ON')!;
  assert.equal(none.totalTax, 0);
  assert.equal(none.netIncome, 30000);
});

test('a year without tax tables uses the closest year’s rates and says so', () => {
  const at2026 = estimateTaxes(new Map([[2026, 60000]]), {}, 'ON')!;
  const at2027 = estimateTaxes(new Map([[2027, 60000]]), {}, 'ON')!;
  assert.equal(at2027.totalTax, at2026.totalTax);
  assert.deepEqual(at2026.borrowed, []);
  assert.deepEqual(at2027.borrowed, [{ year: 2027, rates: 2026 }]);
  // Older years use the first tables, and all-time totals still work.
  const allTime = estimateTaxes(
    new Map([
      [2024, 30000],
      [2026, 30000],
      [2027, 30000],
    ]),
    {},
    'AB',
  );
  assert.ok(allTime && allTime.totalTax > 0);
  assert.deepEqual(allTime.borrowed, [
    { year: 2024, rates: 2025 },
    { year: 2027, rates: 2026 },
  ]);
  assert.equal(taxYearFor(2030), 2026);
  assert.equal(taxYearFor(2025), 2025);
});

test('estimates the tax that should have come off take-home pay, without taxing it again', () => {
  const full = estimateTaxes(pay(60000), {}, 'ON')!;
  const { add, income, split } = annualIncome();
  add(2026, full.netIncome, 'employee', false, true);
  add(2026, 5000, 'employee', true); // Before-tax cash tips
  // The take-home pay stays out of income tax and isn't grossed up.
  assert.equal(income.get(2026), full.netIncome + 5000);
  const taxed = estimateTaxes(income, split, 'ON')!;
  near(taxed.totalTax, estimateTaxes(pay(5000), { directTips: pay(5000) }, 'ON')!.totalTax);
  const off = taxTakenOff(split, 'ON')!;
  assert.ok(Math.abs(off.tax - full.totalTax) < 1, `${off.tax} vs ${full.totalTax}`);
  assert.equal(off.takeHome, full.netIncome);
  assert.ok(Math.abs(off.rate - full.effectiveRate) < 0.001);

  // A job exempt from EI has less taken off.
  const noEi = annualIncome();
  noEi.add(2026, full.netIncome, 'noEi', false, true);
  assert.ok(taxTakenOff(noEi.split, 'ON')!.tax < off.tax);
  assert.equal(taxTakenOff({}, 'ON')!.tax, 0);
});

// Working back to pay before tax stops within 50 cents.
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1, `${actual} vs ${expected}`);

test('the full estimate counts tax on take-home pay, and what is owed is only the rest', () => {
  const job = estimateTaxes(pay(50000), {}, 'AB')!;
  // Take-home only: the total is what came off, and nothing is owed.
  const only = annualIncome();
  only.add(2026, job.netIncome, 'employee', false, true);
  const t = taxWithTakeHome(only.income, only.split, 'AB')!;
  close(t.totalTax, job.totalTax);
  close(t.takenOff, job.totalTax);
  assert.ok(t.owed < 1);
  close(t.netIncome, job.netIncome);
  close(t.payBeforeTax, 50000);

  // Before-tax pay on top is taxed at the higher bracket the combined pay reaches.
  const both = annualIncome();
  both.add(2026, job.netIncome, 'employee', false, true);
  both.add(2026, 20000, 'employee');
  const m = taxWithTakeHome(both.income, both.split, 'AB')!;
  close(m.totalTax, estimateTaxes(pay(70000), {}, 'AB')!.totalTax);
  close(m.owed, m.totalTax - m.takenOff);
  assert.ok(m.owed > estimateTaxes(pay(20000), {}, 'AB')!.totalTax);
  close(m.netIncome, job.netIncome + 20000 - m.owed);

  // Without take-home pay it matches the plain estimate.
  const plain = taxWithTakeHome(pay(40000), {}, 'ON')!;
  close(plain.totalTax, estimateTaxes(pay(40000), {}, 'ON')!.totalTax);
  close(plain.owed, plain.totalTax);
  assert.equal(plain.takenOff, 0);
});
