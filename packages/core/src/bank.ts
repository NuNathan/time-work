import { beforeTax, taxYearFor } from './taxes';
import { nameKey } from './budget';
import type { Province } from './profile';
import type { Employment } from './types';

// Reading bank transactions: regular costs, pay deposits, transfers between
// household members and savings goal math. Amounts follow Plaid: positive is
// money leaving the account, negative is money coming in. Categories are
// Plaid's personal finance categories (primary and detailed).

export type BankTxn = {
  id: string;
  accountId: string;
  day: string; // YYYY-MM-DD
  amount: number;
  name: string;
  merchant: string | null;
  /** Who Plaid says was paid, when it knows but gave no merchant name. */
  counterparty?: string | null;
  /** The description exactly as the bank sent it, before Plaid tidied it. */
  raw?: string | null;
  category: string | null;
  detailed: string | null;
  channel: string | null;
  pending: boolean;
  /** The budget category the person chose for it, in place of the bank's. */
  chosen?: string;
  /** Whether that choice covers every payment to this payee or only this one. */
  chosenFor?: 'payee' | 'one';
};

/** Chequing, savings and credit cards: where spending and pay show up. */
export const spendingAccount = (type: string) => type === 'depository' || type === 'credit';

const DAY = 86400000;
const MONTH_DAYS = 365.25 / 12;
const dayNumber = (day: string) =>
  Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / DAY;
const daysBetween = (a: string, b: string) => Math.round(dayNumber(b) - dayNumber(a));
const round2 = (n: number) => Math.round(n * 100) / 100;

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Words that say how a payment was made rather than who it was to.
const NOISE = new Set(
  (
    'pos purchase debit credit card visa mc mastercard interac preauthorized pre authorized ' +
    'preauth pap pad payment pmt bill online www com ca inc ltd llc co corp the recurring autopay ' +
    'ach withdrawal tfr sq tst paypal apple pay google from to ref id no web prepaid'
  ).split(' '),
);

type Payee = Pick<BankTxn, 'name' | 'merchant' | 'counterparty' | 'raw'>;

const payeeWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1);
// What a card writes when it only says how the payment was made.
const CARD_WORDS = new Set(
  'prepaid visa mastercard mc debit credit card purchase pos transaction'.split(' '),
);
const saysWho = (text: string | null | undefined): text is string =>
  !!text && payeeWords(text).some((w) => !CARD_WORDS.has(w));

/**
 * The text that best says who was paid. Some cards only give Plaid how the
 * payment was made, like "Prepaid Visa purchase", with the store left in the
 * bank's own description. The merchant and name come first so payments that
 * already said who they were to keep grouping as before.
 */
function payeeText(t: Payee) {
  return [t.merchant, t.name, t.counterparty, t.raw].find(saysWho) ?? (t.merchant || t.name);
}

/** Groups payments to or from the same place: "NETFLIX.COM 866-579" and "Netflix" match. */
export function sourceKey(t: Payee) {
  const raw = payeeWords(payeeText(t));
  const kept = raw.filter((w) => !NOISE.has(w));
  return (kept.length ? kept : raw).slice(0, 3).join(' ') || 'unknown';
}

// Payment apps that pass money on from someone else. sourceKey drops their
// names, so "PAYPAL *NETFLIX" counts as Netflix. Money coming in through one
// keeps the app's name instead, so a "PAYPAL TRANSFER" isn't grouped with
// every other transfer.
const PAYMENT_APPS: [RegExp, string][] = [
  [/\bpaypal\b/i, 'paypal'],
  [/\b(sq|square)\b/i, 'square'],
  [/\bapple\b/i, 'apple'],
  [/\bgoogle\b/i, 'google'],
];
const paymentApp = (t: Payee) =>
  PAYMENT_APPS.find(([pattern]) => pattern.test((t.merchant ?? '') + ' ' + t.name))?.[1];

/** Groups money coming in from the same place, keeping the payment app it came through. */
export function depositKey(t: Payee) {
  const key = sourceKey(t);
  const app = paymentApp(t);
  if (!app || key.split(' ').includes(app)) return key;
  return key === 'unknown' ? app : (app + ' ' + key).split(' ').slice(0, 3).join(' ');
}

const titleCase = (key: string) =>
  key
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** A readable name for a payment source. */
export function sourceName(t: Payee) {
  const text = payeeText(t);
  if (text && (text === t.merchant || text === t.counterparty)) return text;
  return titleCase(sourceKey(t));
}

/** How a transaction reads in a list: the bank's words, minus a card's "Prepaid Visa purchase". */
export function transactionName(t: Payee) {
  const text = payeeText(t);
  if (text === t.merchant || text === t.counterparty) return text;
  const tokens = text.trim().split(/\s+/);
  const first = tokens.findIndex(saysWho);
  // Only a card's own prefix is dropped; other wording is left as the bank wrote it.
  if (first <= 0 || !tokens.slice(0, first).some((w) => /prepaid/i.test(w))) return text;
  return tokens.slice(first).join(' ').replace(/^[:*#-]+\s*/, '');
}

const TRANSFER_WORDS = /\b(e-?transfer|etransfer|e-?tfr|interac|transfer|xfer|zelle|venmo|e transfer)\b/i;

/** Money moved between accounts or people, not spent or earned. */
export function isTransfer(t: Pick<BankTxn, 'category' | 'detailed' | 'name'>) {
  if (t.category === 'TRANSFER_IN' || t.category === 'TRANSFER_OUT') return true;
  if (t.detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return true;
  return t.category === null && TRANSFER_WORDS.test(t.name);
}

/** A transfer that could be one person paying another. */
export function isPersonTransfer(t: Pick<BankTxn, 'category' | 'detailed' | 'name'>) {
  if (t.detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return false;
  if (t.detailed === 'TRANSFER_IN_DEPOSIT' || t.detailed === 'TRANSFER_OUT_WITHDRAWAL') return false;
  return isTransfer(t) || TRANSFER_WORDS.test(t.name);
}

/** Cash put into an account at a branch or machine. */
export function isCashDeposit(t: BankTxn) {
  if (t.amount >= 0 || t.category === 'INCOME') return false;
  if (t.detailed === 'TRANSFER_IN_DEPOSIT') return true;
  return /\b(cash|atm|abm|branch|teller)\b/i.test(t.name) && /\bdeposit/i.test(t.name);
}

/** Pay from an employer or client. */
export function isPayDeposit(t: BankTxn) {
  if (t.amount >= 0) return false;
  if (t.category === 'INCOME') return t.detailed !== 'INCOME_INTEREST_EARNED';
  return /\b(payroll|pay roll|direct dep|salary|wages|paycheque|paycheck)\b/i.test(t.name);
}

export type Cadence = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'yearly';
const CADENCES: { cadence: Cadence; days: number; slack: number }[] = [
  { cadence: 'weekly', days: 7, slack: 2 },
  { cadence: 'biweekly', days: 14, slack: 3 },
  { cadence: 'semimonthly', days: MONTH_DAYS / 2, slack: 3 },
  { cadence: 'monthly', days: MONTH_DAYS, slack: 5 },
  { cadence: 'quarterly', days: MONTH_DAYS * 3, slack: 12 },
  { cadence: 'yearly', days: 365.25, slack: 20 },
];
export const cadenceLabel: Record<Cadence, string> = {
  weekly: 'Weekly',
  biweekly: 'Every two weeks',
  semimonthly: 'Twice a month',
  monthly: 'Monthly',
  quarterly: 'Every three months',
  yearly: 'Yearly',
};
export const perYear: Record<Cadence, number> = {
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
  quarterly: 4,
  yearly: 1,
};

/** How often dated events repeat, when most gaps between them agree. */
export function cadenceOf(days: string[]): Cadence | null {
  const unique = [...new Set(days)].sort();
  if (unique.length < 2) return null;
  const gaps = unique.slice(1).map((d, i) => daysBetween(unique[i], d));
  const typical = median(gaps);
  // Semimonthly (the 1st and 15th) and biweekly overlap; prefer biweekly.
  const fit = CADENCES.find((c) => Math.abs(typical - c.days) <= c.slack);
  if (!fit) return null;
  const agree = gaps.filter((g) => Math.abs(g - fit.days) <= fit.slack * 1.5).length;
  if (agree / gaps.length < 0.7) return null;
  // A weekly or biweekly pattern needs a few repeats to be believable.
  if (fit.days < 20 && unique.length < 3) return null;
  return fit.cadence;
}

const nominal = (c: Cadence) => CADENCES.find((x) => x.cadence === c)!.days;

/** Every category the bank's own categories map to, in a sensible order for choosing one. */
export const BUDGET_CATEGORIES = [
  'Rent',
  'Mortgage',
  'Utilities',
  'Internet',
  'Phone',
  'Groceries',
  'Eating out',
  'Transportation',
  'Car payment',
  'Loan payments',
  'Insurance',
  'Health',
  'Personal care',
  'Shopping',
  'Home',
  'Entertainment',
  'Travel',
  'Services',
  'Donations',
  'Government and fees',
  'Bank fees',
  'Other',
];

/** The budget category the bank's own category gives, or null for transfers and income. */
export function bankCategoryFor(t: Pick<BankTxn, 'category' | 'detailed' | 'name'>) {
  if (isTransfer(t)) return null;
  const d = t.detailed ?? '';
  switch (t.category) {
    case 'INCOME':
    case 'TRANSFER_IN':
    case 'TRANSFER_OUT':
    case 'LOAN_DISBURSEMENTS':
      return null;
    case 'RENT_AND_UTILITIES':
      if (d.endsWith('_RENT')) return 'Rent';
      if (d.endsWith('_INTERNET_AND_CABLE')) return 'Internet';
      if (d.endsWith('_TELEPHONE')) return 'Phone';
      return 'Utilities';
    case 'LOAN_PAYMENTS':
      if (d.endsWith('_MORTGAGE_PAYMENT')) return 'Mortgage';
      if (d.endsWith('_CAR_PAYMENT')) return 'Car payment';
      return 'Loan payments';
    case 'FOOD_AND_DRINK':
      return d.endsWith('_GROCERIES') ? 'Groceries' : 'Eating out';
    case 'TRANSPORTATION':
      return 'Transportation';
    case 'TRAVEL':
      return 'Travel';
    case 'MEDICAL':
      return 'Health';
    case 'PERSONAL_CARE':
      return 'Personal care';
    case 'ENTERTAINMENT':
      return 'Entertainment';
    case 'GENERAL_MERCHANDISE':
      return 'Shopping';
    case 'HOME_IMPROVEMENT':
      return 'Home';
    case 'GENERAL_SERVICES':
      return d.endsWith('_INSURANCE') ? 'Insurance' : 'Services';
    case 'GOVERNMENT_AND_NON_PROFIT':
      return d.endsWith('_DONATIONS') ? 'Donations' : 'Government and fees';
    case 'BANK_FEES':
      return 'Bank fees';
    default:
      return 'Other';
  }
}

/**
 * The budget category a transaction belongs to: the one the person chose for
 * it or its payee, or else the bank's. Null for transfers and income.
 */
export function budgetCategoryFor(t: Pick<BankTxn, 'category' | 'detailed' | 'name' | 'chosen'>) {
  return t.chosen ?? bankCategoryFor(t);
}

// Plaid's kinds of transfer out that always go to the person's own savings.
// An account transfer can be an e-transfer to someone else, so it isn't here.
const OWN_MOVES = new Set(['TRANSFER_OUT_SAVINGS', 'TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS']);

/**
 * Spending, or a refund of spending, that the person can put in a category
 * of their choosing. Paying a card or moving money to their own savings isn't
 * spending. An e-transfer for rent is, so it can be given a category.
 */
export function canRecategorize(t: Pick<BankTxn, 'amount' | 'category' | 'detailed' | 'name'>) {
  if (t.detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT') return false;
  if (t.detailed && OWN_MOVES.has(t.detailed)) return false;
  return t.amount > 0 || bankCategoryFor(t) !== null;
}

/**
 * Categories a person chose instead of the bank's: for every payment to a
 * payee (by sourceKey), or for single transactions (by id). A single
 * transaction's choice wins over its payee's.
 */
export type CategoryRules = {
  payees: { key: string; name: string; category: string }[];
  txns: { id: string; category: string }[];
};
export const noCategoryRules: CategoryRules = { payees: [], txns: [] };

/** Marks each transaction with the category the person chose for it, if any. */
export function applyCategoryRules<T extends BankTxn>(txns: T[], rules: CategoryRules): T[] {
  if (!rules.payees.length && !rules.txns.length) return txns;
  const payees = new Map(rules.payees.map((r) => [r.key, r.category]));
  const one = new Map(rules.txns.map((r) => [r.id, r.category]));
  return txns.map((t) => {
    if (!canRecategorize(t)) return t;
    const single = one.get(t.id);
    if (single) return { ...t, chosen: single, chosenFor: 'one' as const };
    const payee = payees.get(sourceKey(t));
    return payee ? { ...t, chosen: payee, chosenFor: 'payee' as const } : t;
  });
}

export type RecurringCost = {
  key: string;
  name: string;
  cadence: Cadence;
  typical: number; // A usual payment
  monthly: number; // What it costs in an average month
  lastDay: string;
  count: number;
  category: string; // Suggested budget category
};

/**
 * Payments that repeat on a schedule at a similar amount and are still going:
 * rent, bills, subscriptions, loan payments.
 */
export function detectRecurring(txns: BankTxn[], today: string): RecurringCost[] {
  const groups = new Map<string, BankTxn[]>();
  for (const t of txns) {
    if (t.pending || t.amount <= 0 || daysBetween(t.day, today) > 400) continue;
    if (budgetCategoryFor(t) === null) continue;
    const key = sourceKey(t);
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const found: RecurringCost[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    const cadence = cadenceOf(list.map((t) => t.day));
    if (!cadence) continue;
    const last = list[list.length - 1];
    // Stopped: the next payment is well overdue.
    if (daysBetween(last.day, today) > nominal(cadence) * 1.5 + 5) continue;
    const typical = median(list.map((t) => t.amount));
    // Everyday shopping repeats too; only count it when the amount is steady,
    // like a subscription. Bills may vary more.
    const category = budgetCategoryFor(last)!;
    const everyday = ['Groceries', 'Eating out', 'Shopping', 'Transportation', 'Other'];
    const tolerance = everyday.includes(category) ? 0.1 : 0.35;
    const steady = list.filter((t) => Math.abs(t.amount - typical) <= typical * tolerance).length;
    if (steady / list.length < 0.66) continue;
    found.push({
      key,
      name: sourceName(last),
      cadence,
      typical: round2(typical),
      monthly: round2((typical * MONTH_DAYS) / nominal(cadence)),
      lastDay: last.day,
      count: list.length,
      category,
    });
  }
  return found.sort((a, b) => b.monthly - a.monthly);
}

/**
 * Average monthly spending in each budget category over the last 90 days (or
 * the history there is, at least a month), for starting a budget. Payments to
 * the `except` sources (sourceKeys) are left out, for regular costs that get
 * their own line.
 */
export function estimateBudget(txns: BankTxn[], today: string, except?: ReadonlySet<string>) {
  const all = txns.filter(
    (t) => !t.pending && daysBetween(t.day, today) <= 90 && daysBetween(t.day, today) >= 0,
  );
  // The span counts all history, so leaving a source out doesn't shorten it.
  const window = except?.size ? all.filter((t) => !except.has(sourceKey(t))) : all;
  if (!window.length) return [];
  const earliest = all.reduce((a, t) => (t.day < a ? t.day : a), today);
  const span = Math.max(30, Math.min(90, daysBetween(earliest, today)));
  const totals = new Map<string, number>();
  for (const t of window) {
    const category = budgetCategoryFor(t);
    // Refunds lower a category's total.
    if (category) totals.set(category, (totals.get(category) ?? 0) + t.amount);
  }
  return [...totals]
    .map(([name, total]) => ({ name, amount: Math.round((total * MONTH_DAYS) / span / 5) * 5 }))
    .filter((c) => c.amount >= 5)
    .sort((a, b) => b.amount - a.amount);
}

/** True when a budget already seems to have a line for this cost. */
export function coveredBy(cost: Pick<RecurringCost, 'name' | 'category'>, names: string[]) {
  const costName = nameKey(cost.name);
  const category = nameKey(cost.category);
  return names.find((n) => {
    const k = nameKey(n);
    return k === costName || k === category || costName.includes(k) || k.includes(costName);
  });
}

export type IncomeSource = {
  key: string; // A sourceKey, or 'cash' for cash deposits
  kind: 'source' | 'cash';
  name: string;
  accountId: string;
  count: number;
  typical: number; // A usual deposit, as a positive amount
  cadence: Cadence | null;
  lastDay: string;
  total: number; // Received in the last 90 days
};

/** Where money comes in from: pay deposits by payer, and cash deposits by account. */
export function incomeSources(txns: BankTxn[], today: string): IncomeSource[] {
  return groupIncome(txns, today, (t) => {
    if (isCashDeposit(t)) return { kind: 'cash', key: 'cash' };
    return isPayDeposit(t) ? { kind: 'source', key: sourceKey(t) } : null;
  });
}

// Plaid's kinds of transfer in that are never pay: the person's own savings,
// investments and loans.
const OWN_MONEY = new Set([
  'TRANSFER_IN_SAVINGS',
  'TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS',
  'TRANSFER_IN_CASH_ADVANCES_AND_LOANS',
]);

/**
 * Money coming in that isn't clearly pay: payment apps like PayPal,
 * e-transfers and other deposits, by source. Some work is paid this way, so
 * these can be matched to a workplace too. Interest, refunds from stores and
 * transfers from the person's own savings and loans are left out.
 */
export function otherIncome(txns: BankTxn[], today: string): IncomeSource[] {
  return groupIncome(txns, today, (t) => {
    if (isCashDeposit(t) || isPayDeposit(t)) return null;
    if (t.detailed === 'INCOME_INTEREST_EARNED' || OWN_MONEY.has(t.detailed ?? '')) return null;
    const category = bankCategoryFor(t);
    if (category && category !== 'Other' && !paymentApp(t)) return null; // A refund
    return { kind: 'source', key: depositKey(t) };
  });
}

/** Deposits grouped by source and account. `keyOf` gives a deposit's source, or null to skip it. */
function groupIncome(
  txns: BankTxn[],
  today: string,
  keyOf: (t: BankTxn) => Pick<IncomeSource, 'kind' | 'key'> | null,
): IncomeSource[] {
  const groups = new Map<string, { kind: IncomeSource['kind']; list: BankTxn[] }>();
  for (const t of txns) {
    if (t.pending || t.amount >= 0) continue;
    const source = keyOf(t);
    if (source === null) continue;
    const group = source.key + '|' + t.accountId;
    const entry = groups.get(group) ?? { kind: source.kind, list: [] };
    entry.list.push(t);
    groups.set(group, entry);
  }
  return [...groups]
    .map(([group, { kind, list }]) => {
      list.sort((a, b) => a.day.localeCompare(b.day));
      const last = list[list.length - 1];
      const key = group.slice(0, group.lastIndexOf('|'));
      return {
        key,
        kind,
        name:
          kind === 'cash'
            ? 'Cash deposits'
            : (last.merchant ?? (key === sourceKey(last) ? sourceName(last) : titleCase(key))),
        accountId: last.accountId,
        count: list.length,
        typical: round2(median(list.map((t) => -t.amount))),
        cadence: kind === 'cash' ? null : cadenceOf(list.map((t) => t.day)),
        lastDay: last.day,
        total: round2(
          list.filter((t) => daysBetween(t.day, today) <= 90).reduce((a, t) => a - t.amount, 0),
        ),
      };
    })
    .sort((a, b) => b.total - a.total);
}

export type PayMatch = { kind: 'source'; key: string } | { kind: 'cash' };
export type PayRuleMatch = { match: PayMatch; accountId?: string; from: string };

/** True when a deposit is one a pay rule imports. */
export function matchesRule(t: BankTxn, rule: PayRuleMatch) {
  if (t.pending || t.amount >= 0 || t.day < rule.from) return false;
  if (rule.accountId && t.accountId !== rule.accountId) return false;
  if (rule.match.kind === 'cash') return isCashDeposit(t);
  // Rules made from the other money coming in use depositKey.
  return !isCashDeposit(t) && (sourceKey(t) === rule.match.key || depositKey(t) === rule.match.key);
}

/**
 * The pay before deductions behind a paycheque, from what reached the bank. It
 * assumes the same paycheque all year at the given frequency, which is how
 * payroll withholds tax.
 */
export function grossUp(
  net: number,
  paysPerYear: number,
  province: Province,
  employment: Employment = 'employee',
  year = new Date().getFullYear(),
) {
  const shares = employment === 'self' ? { self: 1 } : employment === 'noEi' ? { noEi: 1 } : {};
  const gross = beforeTax(net * paysPerYear, taxYearFor(year), province, shares);
  return round2((gross ?? net * paysPerYear) / paysPerYear);
}

export type MemberTxn = { userId: string; firstName: string; txn: BankTxn };
export type Transfer = {
  from: string;
  to: string;
  amount: number;
  day: string; // When it was sent
  named: boolean; // A description names the other person
  fromTxn: string;
  toTxn: string;
};

/**
 * Money one household member sent another: an outgoing transfer from one and
 * an incoming transfer of the same amount to another within four days.
 */
export function matchTransfers(txns: MemberTxn[]): Transfer[] {
  const out = txns.filter((m) => m.txn.amount > 0 && !m.txn.pending && isPersonTransfer(m.txn));
  const inbound = txns.filter((m) => m.txn.amount < 0 && !m.txn.pending && isPersonTransfer(m.txn));
  const used = new Set<string>();
  const found: Transfer[] = [];
  const names = (m: MemberTxn, other: MemberTxn) =>
    !!other.firstName && m.txn.name.toLowerCase().includes(other.firstName.toLowerCase());
  for (const o of [...out].sort((a, b) => a.txn.day.localeCompare(b.txn.day))) {
    const candidates = inbound
      .filter(
        (i) =>
          i.userId !== o.userId &&
          !used.has(i.txn.id) &&
          Math.round(-i.txn.amount * 100) === Math.round(o.txn.amount * 100) &&
          Math.abs(daysBetween(o.txn.day, i.txn.day)) <= 4 &&
          daysBetween(o.txn.day, i.txn.day) >= -1,
      )
      .map((i) => ({ i, named: names(o, i) || names(i, o) }))
      // Prefer a description that names the other person, then the closest day.
      .sort(
        (a, b) =>
          Number(b.named) - Number(a.named) ||
          Math.abs(daysBetween(o.txn.day, a.i.txn.day)) -
            Math.abs(daysBetween(o.txn.day, b.i.txn.day)),
      );
    const best = candidates[0];
    if (!best) continue;
    used.add(best.i.txn.id);
    found.push({
      from: o.userId,
      to: best.i.userId,
      amount: round2(o.txn.amount),
      day: o.txn.day,
      named: best.named,
      fromTxn: o.txn.id,
      toTxn: best.i.txn.id,
    });
  }
  return found.sort((a, b) => b.day.localeCompare(a.day));
}

export type RegularTransfer = { from: string; to: string; amount: number; months: number };

/** Transfers between the same two people for about the same amount in several months. */
export function regularTransfers(transfers: Transfer[]): RegularTransfer[] {
  const groups = new Map<string, Transfer[]>();
  for (const t of transfers) {
    const key = t.from + '>' + t.to;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const found: RegularTransfer[] = [];
  for (const list of groups.values()) {
    const typical = median(list.map((t) => t.amount));
    const close = list.filter((t) => Math.abs(t.amount - typical) <= typical * 0.05);
    const months = new Set(close.map((t) => t.day.slice(0, 7))).size;
    if (months >= 2)
      found.push({ from: list[0].from, to: list[0].to, amount: round2(typical), months });
  }
  return found.sort((a, b) => b.amount - a.amount);
}

export type GoalInput = {
  target: number;
  saved: number; // In the goal now
  startSaved: number; // In the goal when it was set
  startDay: string;
  targetDay?: string | null; // Reach the target by this day
  monthly?: number | null; // Or save this much a month
};

export type GoalPlan = {
  left: number;
  progress: number; // 0 to 1
  monthly: number; // What to save each month
  monthsLeft: number | null;
  finishDay: string | null; // When the target is reached at that pace
  pace: number | null; // Saved per month since the goal was set
  onTrack: boolean | null;
  done: boolean;
};

const addMonths = (day: string, months: number) => {
  const d = new Date(dayNumber(day) * DAY + months * MONTH_DAYS * DAY);
  return d.toISOString().slice(0, 10);
};

/**
 * What a savings goal needs: with a target date, the monthly amount that gets
 * there in time; with a monthly amount, the day it gets there.
 */
export function goalPlan(goal: GoalInput, today: string): GoalPlan {
  const left = round2(Math.max(0, goal.target - goal.saved));
  const progress = goal.target > 0 ? Math.min(1, Math.max(0, goal.saved / goal.target)) : 0;
  const elapsed = daysBetween(goal.startDay, today) / MONTH_DAYS;
  // Too soon after setting a goal to judge the pace.
  const pace = elapsed >= 0.5 ? round2((goal.saved - goal.startSaved) / elapsed) : null;
  if (left === 0)
    return {
      left,
      progress,
      monthly: 0,
      monthsLeft: 0,
      finishDay: today,
      pace,
      onTrack: true,
      done: true,
    };
  if (goal.targetDay) {
    const monthsLeft = Math.max(0, daysBetween(today, goal.targetDay) / MONTH_DAYS);
    // Past the date, the rest is due now.
    const monthly = round2(monthsLeft < 1 ? left : left / monthsLeft);
    return {
      left,
      progress,
      monthly,
      monthsLeft: Math.round(monthsLeft * 10) / 10,
      finishDay: goal.targetDay,
      pace,
      onTrack: pace === null ? null : pace >= monthly * 0.95,
      done: false,
    };
  }
  const monthly = goal.monthly ?? 0;
  if (monthly <= 0)
    return {
      left,
      progress,
      monthly: 0,
      monthsLeft: null,
      finishDay: null,
      pace,
      onTrack: null,
      done: false,
    };
  const monthsLeft = left / monthly;
  return {
    left,
    progress,
    monthly: round2(monthly),
    monthsLeft: Math.round(monthsLeft * 10) / 10,
    finishDay: addMonths(today, monthsLeft),
    pace,
    onTrack: pace === null ? null : pace >= monthly * 0.95,
    done: false,
  };
}

export type FlowLine = { label: string; amount: number; txns: BankTxn[] };
export type MonthFlow = {
  moneyIn: number;
  moneyOut: number;
  net: number;
  in: FlowLine[];
  out: FlowLine[];
  /** Moves between the person's own accounts, left out of both sides. */
  moved: BankTxn[];
};

/**
 * Money that came in and went out of a person's everyday accounts, for a
 * "so far this month" summary. Pass transactions from chequing, savings and
 * credit cards only. A transfer out of one of their accounts that lands in
 * another of them within a few days, like paying the credit card or moving
 * money to savings, isn't money in or out, so both halves are left out.
 */
export function monthFlow(txns: BankTxn[]): MonthFlow {
  const cents = (n: number) => Math.round(n * 100);
  const moved = new Set<string>();
  const incoming = txns.filter((t) => t.amount < 0);
  for (const o of [...txns].filter((t) => t.amount > 0).sort((a, b) => a.day.localeCompare(b.day))) {
    const pair = incoming.find(
      (i) =>
        !moved.has(i.id) &&
        i.accountId !== o.accountId &&
        cents(-i.amount) === cents(o.amount) &&
        Math.abs(daysBetween(o.day, i.day)) <= 4 &&
        (isTransfer(o) || isTransfer(i)),
    );
    if (pair) {
      moved.add(o.id);
      moved.add(pair.id);
    }
  }
  const inLabel = (t: BankTxn) =>
    isPayDeposit(t)
      ? 'Pay'
      : isCashDeposit(t)
        ? 'Cash deposits'
        : t.detailed === 'INCOME_INTEREST_EARNED'
          ? 'Interest'
          : t.category === 'INCOME'
            ? 'Other income'
            : isPersonTransfer(t)
              ? 'From other people'
              : isTransfer(t)
                ? 'Transfers in'
                : budgetCategoryFor(t)
                  ? 'Refunds and returns'
                  : 'Other money in';
  const outLabel = (t: BankTxn) =>
    budgetCategoryFor(t) ??
    (t.detailed === 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'
      ? 'Credit card payments'
      : isPersonTransfer(t)
        ? 'Sent to other people'
        : isTransfer(t)
          ? 'Transfers out'
          : 'Other spending');
  const group = (list: BankTxn[], label: (t: BankTxn) => string, sign: number) => {
    const lines = new Map<string, FlowLine>();
    for (const t of list) {
      const key = label(t);
      const line = lines.get(key) ?? { label: key, amount: 0, txns: [] };
      line.amount += sign * t.amount;
      line.txns.push(t);
      lines.set(key, line);
    }
    return [...lines.values()]
      .map((l) => ({ ...l, amount: round2(l.amount), txns: l.txns.sort((a, b) => b.day.localeCompare(a.day)) }))
      .sort((a, b) => b.amount - a.amount);
  };
  const counted = txns.filter((t) => !moved.has(t.id) && t.amount !== 0);
  const inLines = group(counted.filter((t) => t.amount < 0), inLabel, -1);
  const outLines = group(counted.filter((t) => t.amount > 0), outLabel, 1);
  const moneyIn = round2(inLines.reduce((a, l) => a + l.amount, 0));
  const moneyOut = round2(outLines.reduce((a, l) => a + l.amount, 0));
  return {
    moneyIn,
    moneyOut,
    net: round2(moneyIn - moneyOut),
    in: inLines,
    out: outLines,
    moved: txns.filter((t) => moved.has(t.id)),
  };
}

/**
 * A budget line to compare spending against. `matches` lists the categories
 * it counts, in place of the ones its name suggests.
 */
export type PlanLine = { id: string; name: string; group?: string | null; matches?: string[] };

// Other names people give the budget categories the bank uses.
const SYNONYMS: Record<string, string[]> = {
  Groceries: ['grocery', 'groceries', 'food', 'supermarket'],
  'Eating out': ['eating', 'restaurant', 'restaurants', 'dining', 'takeout', 'coffee', 'food', 'fast food'],
  Transportation: ['gas', 'fuel', 'transit', 'car', 'parking', 'transport', 'rideshare', 'bus'],
  Entertainment: ['streaming', 'subscriptions', 'subscription', 'fun', 'movies', 'games', 'music', 'hobbies'],
  Shopping: ['clothes', 'clothing', 'household', 'stuff', 'personal'],
  Health: ['medical', 'pharmacy', 'dental', 'fitness', 'gym', 'wellness'],
  'Personal care': ['personal', 'haircut', 'beauty', 'grooming'],
  Utilities: ['hydro', 'electric', 'electricity', 'water', 'power', 'heat', 'bills'],
  Internet: ['internet', 'wifi', 'cable', 'bills'],
  Phone: ['phone', 'phones', 'mobile', 'cell', 'cellphone', 'wireless', 'bills'],
  Rent: ['rent', 'housing'],
  Mortgage: ['mortgage', 'housing'],
  'Car payment': ['car', 'auto', 'vehicle'],
  'Loan payments': ['loan', 'loans', 'debt'],
  Travel: ['travel', 'vacation', 'trips', 'holiday'],
  Home: ['home', 'house', 'household', 'repairs'],
  Insurance: ['insurance'],
  Services: ['services'],
  Donations: ['donations', 'charity', 'giving'],
  'Bank fees': ['fees', 'bank'],
  'Government and fees': ['fees', 'government', 'taxes'],
};

const words = (text: string) => ` ${nameKey(text).replace(/[^a-z0-9]+/g, ' ').trim()} `;
const hasWord = (text: string, word: string) => word.trim().length > 2 && text.includes(` ${word.trim()} `);
const named = (line: { name: string }, category: string) => {
  const k = nameKey(category);
  return nameKey(line.name) === k || nameKey(line.name) === 'other ' + k;
};
const similar = (line: { name: string }, category: string) =>
  (SYNONYMS[category] ?? []).some((w) => words(line.name).includes(` ${w} `));

/**
 * The categories a line counts: the ones it was told to, or else the ones its
 * name suggests ("Groceries" or "Food" for groceries). A line always counts
 * the category it's named after. `extra` adds categories the person made up.
 */
export function lineCategories(line: Pick<PlanLine, 'name' | 'matches'>, extra: string[] = []) {
  const all = [...new Map([...BUDGET_CATEGORIES, ...extra].map((c) => [nameKey(c), c])).values()];
  if (line.matches) {
    const chosen = new Set(line.matches.map(nameKey));
    return all.filter((c) => chosen.has(nameKey(c)) || named(line, c));
  }
  return all.filter((c) => named(line, c) || similar(line, c));
}

/** How spending found its line, or the group it fell into. */
export type Placement<L> = { line: L; how: 'chosen' | 'name' | 'similar' } | { group: string } | null;

/**
 * Where spending in a category goes among the lines, in order: a line told to
 * count it, then a line named after it, then one with a similar name, then a
 * group named after it (among `grouped`). Earlier lines win.
 */
export function lineForCategory<L extends PlanLine>(
  category: string,
  lines: L[],
  grouped: PlanLine[] = lines,
): Placement<L> {
  const k = nameKey(category);
  const chosen = lines.find((l) => l.matches?.some((m) => nameKey(m) === k));
  if (chosen) return { line: chosen, how: 'chosen' };
  const exact = lines.find((l) => named(l, category));
  if (exact) return { line: exact, how: 'name' };
  const like = lines.find((l) => !l.matches && similar(l, category));
  if (like) return { line: like, how: 'similar' };
  const near = (SYNONYMS[category] ?? []).map((w) => ` ${w} `);
  const group = grouped.find(
    (l) => l.group && (nameKey(l.group) === k || near.some((w) => words(l.group!).includes(w))),
  );
  return group?.group ? { group: group.group } : null;
}

/** A line named after the payee, like "Netflix". */
export function lineForPayee<L extends PlanLine>(t: Payee, lines: L[]) {
  const payee = words(sourceName(t));
  return lines.find((l) => {
    const k = words(l.name);
    return hasWord(payee, k) || hasWord(k, payee);
  });
}

export type SpendingMatch = {
  /** Spending by budget line id. Refunds count against it. */
  byLine: Map<string, BankTxn[]>;
  /** Spending that fits a group but no line in it, by group name. */
  byGroup: Map<string, BankTxn[]>;
  /** Spending on household lines by id, and transfers to members as 'sent'. */
  household: Map<string, BankTxn[]>;
  /** Spending no line covers, by the bank's category. */
  unplanned: FlowLine[];
};

/**
 * Sorts a month's spending into budget lines: first what the person logged
 * from the bank, then by payee name (a line called "Netflix"), then by
 * category (see lineForCategory). Money sent to other people only counts
 * when it matches a transfer to a household member, unless the person gave
 * it a category.
 */
export function matchSpending(
  flow: MonthFlow,
  lines: PlanLine[],
  logged: ReadonlyMap<string, string>,
  shared: PlanLine[] = [],
  memberPayments: { day: string; amount: number }[] = [],
): SpendingMatch {
  const byLine = new Map<string, BankTxn[]>();
  const byGroup = new Map<string, BankTxn[]>();
  const household = new Map<string, BankTxn[]>();
  const unplanned = new Map<string, FlowLine>();
  const mine = new Set(lines.map((l) => l.id));
  const ours = new Set(shared.map((l) => l.id));
  const all = [...lines.map((l) => ({ ...l, shared: false })), ...shared.map((l) => ({ ...l, shared: true }))];
  const add = <K>(map: Map<K, BankTxn[]>, key: K, t: BankTxn) => map.set(key, [...(map.get(key) ?? []), t]);
  const put = (line: { id: string; shared: boolean }, t: BankTxn) =>
    add(line.shared ? household : byLine, line.id, t);
  const payments = memberPayments.map((p) => ({ ...p, used: false }));

  const candidates: { t: BankTxn; label: string }[] = [];
  for (const line of flow.out)
    if (line.label !== 'Credit card payments' && line.label !== 'Transfers out')
      for (const t of line.txns) candidates.push({ t, label: line.label });
  for (const line of flow.in)
    if (line.label === 'Refunds and returns')
      for (const t of line.txns) candidates.push({ t, label: budgetCategoryFor(t) ?? 'Other spending' });

  for (const { t, label } of candidates) {
    const chosen = logged.get(t.id);
    if (chosen && mine.has(chosen)) {
      add(byLine, chosen, t);
      continue;
    }
    if (chosen && ours.has(chosen)) {
      add(household, chosen, t);
      continue;
    }
    const byName = lineForPayee(t, all);
    if (byName) {
      put(byName, t);
      continue;
    }
    const sent = label === 'Sent to other people';
    if (sent) {
      const cents = Math.round(t.amount * 100);
      const paid = payments.find(
        (p) => !p.used && Math.round(p.amount * 100) === cents && Math.abs(daysBetween(p.day, t.day)) <= 2,
      );
      if (paid) {
        paid.used = true;
        add(household, 'sent', t);
        continue;
      }
    }
    const category = sent ? null : budgetCategoryFor(t);
    const place = category ? lineForCategory(category, all, lines) : null;
    if (place && 'line' in place) {
      put(place.line, t);
      continue;
    }
    if (place) {
      add(byGroup, place.group, t);
      continue;
    }
    const line = unplanned.get(label) ?? { label, amount: 0, txns: [] };
    line.amount = round2(line.amount + t.amount);
    line.txns.push(t);
    unplanned.set(label, line);
  }
  return {
    byLine,
    byGroup,
    household,
    unplanned: [...unplanned.values()].filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount),
  };
}
