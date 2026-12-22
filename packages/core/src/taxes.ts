import tables from './tax-brackets.json';
import type { Province } from './profile';

type YearTable = (typeof tables)[keyof typeof tables];
type TaxYear = keyof typeof tables;
const tableYears = Object.keys(tables)
  .map(Number)
  .sort((a, b) => a - b);

/** The oldest year with tax tables. */
export const firstTaxYear = tableYears[0];
/** The newest year with tax tables. */
export const latestTaxYear = tableYears[tableYears.length - 1];

/**
 * The tax tables to use for a year: its own, or the closest year that has
 * tables. A new year uses the last known rates until its tables are added.
 */
export function taxYearFor(year: number): number {
  return tableYears.filter((y) => y <= year).at(-1) ?? tableYears[0];
}
export const taxTable = (year: number): YearTable => tables[String(taxYearFor(year)) as TaxYear];

/** Years in the list that have no tables of their own, so use another year's rates. */
export const borrowedYears = (years: Iterable<number>) =>
  [...new Set(years)].filter((y) => taxYearFor(y) !== y).sort((a, b) => a - b);
const sum = (m: Map<number, number>, year: number) => m.get(year) ?? 0;
const band = (income: number, from: number, to: number) => Math.max(0, Math.min(income, to) - from);

function progressive(income: number, starts: number[], rates: number[]) {
  return starts.reduce(
    (tax, lower, i) => tax + band(income, lower, starts[i + 1] ?? Infinity) * rates[i],
    0,
  );
}

function healthPremium(income: number) {
  return (
    Math.min(300, band(income, 20000, 36000) * 0.06) +
    Math.min(150, band(income, 36000, 48000) * 0.06) +
    Math.min(150, band(income, 48000, 72000) * 0.25) +
    Math.min(150, band(income, 72000, 200000) * 0.25) +
    Math.min(150, Math.max(0, income - 200000) * 0.25)
  );
}

function regionalTax(
  t: YearTable,
  province: Province,
  taxable: number,
  credits: number,
  personal: number,
  employmentIncome: number,
  income: number,
) {
  const region = t.regions[province];
  let basic = region.personal;
  if (province === 'MB') basic *= 1 - band(taxable, 200000, 400000) / 200000;
  if (province === 'YT') basic = personal + Math.min(t.employment, employmentIncome);
  // Quebec's basic amount already accounts for social insurance credits.
  if (province === 'QC') {
    const net = taxable - Math.min(t.quebec.worker, income * 0.06);
    return Math.max(0, progressive(net, region.starts, region.rates) - basic * 0.14);
  }
  const rate = region.rates[0];
  let tax = Math.max(
    0,
    progressive(taxable, region.starts, region.rates) - rate * (basic + credits),
  );
  if (province === 'BC') {
    tax -= Math.max(0, t.bc.reduction - 0.0356 * Math.max(0, taxable - t.bc.threshold));
  }
  if (province === 'ON') {
    const { surtax1, surtax2, reduction } = t.ontario;
    tax += 0.2 * Math.max(0, tax - surtax1) + 0.36 * Math.max(0, tax - surtax2);
    tax -= Math.max(0, Math.min(tax, 2 * reduction - tax));
    // Single filer without dependants. LIFT cannot reduce the health premium.
    const lift = Math.max(
      0,
      Math.min(875, employmentIncome * 0.0505) - 0.05 * Math.max(0, taxable - 32500),
    );
    tax = Math.max(0, tax - lift) + healthPremium(taxable);
  }
  return Math.max(0, tax);
}

export type IncomeSplit = {
  directTips?: Map<number, number>;
  self?: Map<number, number>;
  noEi?: Map<number, number>;
  noEiTips?: Map<number, number>;
  /** Income recorded after tax, like take-home pay. It's in `annual` but isn't taxed. */
  takeHome?: Map<number, number>;
  /** The parts of takeHome from jobs exempt from EI and from self-employment. */
  takeHomeNoEi?: Map<number, number>;
  takeHomeSelf?: Map<number, number>;
};

// Annual planning estimate, assuming work and residence in the same province.
// See docs/calculations.md for the tax tables, inclusions and exclusions.
export function estimateTaxes(
  annual: Map<number, number>,
  split: IncomeSplit = {},
  province: Province = 'AB',
) {
  const {
    directTips = new Map(),
    self = new Map(),
    noEi = new Map(),
    noEiTips = new Map(),
    takeHome = new Map(),
  } = split;
  let gross = 0,
    federal = 0,
    provincial = 0,
    cpp = 0,
    qpp = 0,
    ei = 0,
    qpip = 0;
  const qc = province === 'QC';
  for (const [year, total] of annual) {
    const t = taxTable(year);
    if (!t.regions[province]) return null;
    const income = Math.max(0, total - sum(takeHome, year));
    const business = Math.min(income, sum(self, year));
    const employmentIncome = income - business;
    // In Quebec we assume a regulated establishment and declared tips.
    const employed = Math.max(0, employmentIncome - (qc ? 0 : sum(directTips, year)));
    const both = employed + business;
    const empBase = band(employed, 3500, t.cppLimit);
    const selfBase = band(both, 3500, t.cppLimit) - empBase;
    const emp2 = band(employed, t.cppLimit, t.cpp2Limit);
    const self2 = band(both, t.cppLimit, t.cpp2Limit) - emp2;
    const baseRate = qc ? t.quebec.qppBase : 0.0495;
    const credit = (empBase + selfBase) * baseRate;
    const deduction = empBase * 0.01 + emp2 * 0.04 + selfBase * (baseRate + 0.02) + self2 * 0.08;
    if (qc) qpp += credit + deduction;
    else cpp += credit + deduction;
    const insurable = Math.max(0, employed - sum(noEi, year) - (qc ? sum(noEiTips, year) : 0));
    // Annual net premium after the low-earnings EI refund.
    const premium = Math.min(
      Math.max(0, insurable - 2000),
      Math.min(insurable, t.eiLimit) * (qc ? t.quebec.ei : t.eiRate),
    );
    ei += premium;
    const parentalBase = qc && both >= 2000 ? Math.min(both, t.quebec.qpipLimit) : 0;
    const parentalCredit = parentalBase * t.quebec.qpip;
    const parentalDeduction =
      Math.max(0, parentalBase - employed) * (t.quebec.qpipSelf - t.quebec.qpip);
    qpip += parentalCredit + parentalDeduction;
    const taxable = income - deduction - parentalDeduction;
    const phase = band(taxable, t.federal[3], t.federal[4]) / (t.federal[4] - t.federal[3]);
    const personal = t.personal - (t.personal - t.minimumPersonal) * phase;
    const credits = credit + premium + parentalCredit;
    const employment = Math.min(t.employment, employmentIncome);
    const federalTax = Math.max(
      0,
      progressive(taxable, t.federal, [t.firstRate, 0.205, 0.26, 0.29, 0.33]) -
        t.firstRate * (personal + credits + employment),
    );
    federal += qc ? federalTax * (1 - 0.165) : federalTax;
    provincial += regionalTax(t, province, taxable, credits, personal, employmentIncome, income);
    gross += total;
  }
  const totalTax = federal + provincial + cpp + qpp + ei + qpip;
  return {
    federal,
    provincial,
    cpp,
    qpp,
    ei,
    qpip,
    totalTax,
    netIncome: gross - totalTax,
    effectiveRate: gross ? totalTax / gross : 0,
    // Years estimated with another year's rates, with the year whose rates they use.
    borrowed: borrowedYears(annual.keys()).map((year) => ({
      year,
      rates: taxYearFor(year),
    })),
  };
}

/**
 * The income before tax that leaves `net` after this year's tax and
 * contributions, with the given shares exempt from EI or self-employed.
 * Null when the province can't be estimated.
 */
export function beforeTax(
  net: number,
  year: number,
  province: Province,
  shares: { noEi?: number; self?: number } = {},
) {
  const left = (gross: number) => {
    const of = (share = 1) => new Map([[year, gross * share]]);
    return estimateTaxes(
      of(),
      {
        ...(shares.noEi ? { noEi: of(shares.noEi) } : {}),
        ...(shares.self ? { self: of(shares.self) } : {}),
      },
      province,
    )?.netIncome;
  };
  if (left(net) === undefined) return null;
  // Take-home rises with gross, so search for the gross that leaves this net.
  let low = net;
  let high = net * 2 + 10000;
  for (let i = 0; i < 60 && high - low > 0.5; i++) {
    const mid = (low + high) / 2;
    if (left(mid)! < net) low = mid;
    else high = mid;
  }
  return high;
}

/**
 * An estimate of the tax and contributions that should have come off pay
 * recorded after tax, per year. Each year's take-home pay is treated as that
 * year's only income, the way payroll withholds. It isn't added to income or
 * to the tax estimate. Null when the province can't be estimated.
 */
export function taxTakenOff(split: IncomeSplit, province: Province) {
  const { takeHome = new Map(), takeHomeNoEi = new Map(), takeHomeSelf = new Map() } = split;
  const byYear = new Map<number, number>();
  let tax = 0;
  let net = 0;
  for (const [year, amount] of takeHome) {
    if (amount <= 0) continue;
    const gross = beforeTax(amount, year, province, {
      noEi: sum(takeHomeNoEi, year) / amount,
      self: sum(takeHomeSelf, year) / amount,
    });
    if (gross === null) return null;
    byYear.set(year, gross - amount);
    tax += gross - amount;
    net += amount;
  }
  // The share of pay before tax that was taken off.
  return { tax, takeHome: net, rate: net ? tax / (tax + net) : 0, byYear };
}

/**
 * The full tax estimate, including what likely came off take-home pay. For the
 * calculation only, take-home pay is turned back into pay before tax so the
 * brackets see everything earned. `totalTax` is the whole amount, `takenOff`
 * the part likely already taken off take-home pay, and `owed` the rest, which
 * comes from pay recorded before tax. `netIncome` is the income as logged less
 * what's owed. Null when the province can't be estimated.
 */
export function taxWithTakeHome(
  annual: Map<number, number>,
  split: IncomeSplit = {},
  province: Province = 'AB',
) {
  const off = taxTakenOff(split, province);
  if (!off) return null;
  const { takeHome = new Map(), takeHomeNoEi = new Map(), takeHomeSelf = new Map() } = split;
  const before = new Map<number, number>();
  const noEi = new Map(split.noEi ?? []);
  const self = new Map(split.self ?? []);
  let income = 0;
  for (const [year, total] of annual) {
    const after = sum(takeHome, year);
    const extra = off.byYear.get(year) ?? 0;
    income += total;
    before.set(year, total + extra);
    if (after > 0) {
      const k = (after + extra) / after;
      noEi.set(year, sum(noEi, year) + sum(takeHomeNoEi, year) * k);
      self.set(year, sum(self, year) + sum(takeHomeSelf, year) * k);
    }
  }
  const tax = estimateTaxes(
    before,
    { directTips: split.directTips, noEiTips: split.noEiTips, noEi, self },
    province,
  );
  if (!tax) return null;
  // Combined pay can only raise the tax, apart from small shared CPP and EI limits.
  const owed = Math.max(0, tax.totalTax - off.tax);
  return {
    ...tax,
    takenOff: off.tax,
    owed,
    /** Logged income with the estimated tax on take-home pay added back. */
    payBeforeTax: income + off.tax,
    netIncome: income - owed,
  };
}
