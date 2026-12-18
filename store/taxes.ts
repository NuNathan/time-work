import tables from '../constants/tax-brackets.json';

// Annual Alberta employee estimate. See docs/calculations.md for scope and CRA tables.
function progressive(income: number, starts: number[], rates: number[]) {
  return starts.reduce(
    (sum, lower, i) =>
      sum + Math.max(0, Math.min(income, starts[i + 1] ?? Infinity) - lower) * rates[i],
    0,
  );
}
export function estimateTaxes(annual: Map<number, number>) {
  let gross = 0,
    federal = 0,
    provincial = 0,
    cpp = 0,
    ei = 0;
  for (const [year, income] of annual) {
    const t = tables[String(year) as keyof typeof tables];
    if (!t) return null;
    const pensionable = Math.max(0, Math.min(income, t.cppLimit) - 3500);
    const base = pensionable * 0.0495;
    const extra =
      pensionable * 0.01 + Math.max(0, Math.min(income, t.cpp2Limit) - t.cppLimit) * 0.04;
    const premium = Math.min(income, t.eiLimit) * t.eiRate;
    const taxable = income - extra;
    const phase = Math.min(
      1,
      Math.max(0, (taxable - t.federal[3]) / (t.federal[4] - t.federal[3])),
    );
    const personal = t.personal - (t.personal - t.minimumPersonal) * phase;
    const credits = base + premium;
    federal += Math.max(
      0,
      progressive(taxable, t.federal, [t.firstRate, 0.205, 0.26, 0.29, 0.33]) -
        t.firstRate * (personal + credits + Math.min(t.employment, income)),
    );
    provincial += Math.max(
      0,
      progressive(taxable, t.alberta, [0.08, 0.1, 0.12, 0.13, 0.14, 0.15]) -
        0.08 * (t.albertaPersonal + credits),
    );
    cpp += base + extra;
    ei += premium;
    gross += income;
  }
  const totalTax = federal + provincial + cpp + ei;
  return {
    federal,
    provincial,
    cpp,
    ei,
    totalTax,
    netIncome: gross - totalTax,
    effectiveRate: gross ? totalTax / gross : 0,
  };
}
