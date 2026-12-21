import { isTransfer, type BankTxn } from './bank';

// Paying off debts and growing savings, month by month, for the Savings and
// loans page. Rates are yearly percents, compounded monthly. Amounts follow
// Plaid: positive is money leaving an account, negative is money coming in.

const MONTH_DAYS = 365.25 / 12;
const round2 = (n: number) => Math.round(n * 100) / 100;
const MAX_MONTHS = 1200; // A hundred years: past this, a debt isn't being paid off.

/** Months to pay off a debt and the interest paid on the way; null months if it never is. */
export function payoff(balance: number, rate: number, monthly: number) {
  const r = Math.max(0, rate) / 100 / 12;
  let owed = balance;
  let interest = 0;
  for (let month = 0; month < MAX_MONTHS; month++) {
    if (owed <= 0.005) return { months: month, interest: round2(interest) };
    const charge = owed * r;
    if (monthly <= charge) return { months: null, interest: null };
    interest += charge;
    owed = owed + charge - monthly;
  }
  return { months: null, interest: null };
}

/** What's left owing after some months of payments. */
export function owedAfter(balance: number, rate: number, monthly: number, months: number) {
  const r = Math.max(0, rate) / 100 / 12;
  let owed = balance;
  for (let i = 0; i < months && owed > 0; i++) owed = owed * (1 + r) - monthly;
  return round2(Math.max(0, owed));
}

/** A balance after months of growth and monthly contributions. */
export function grow(balance: number, rate: number, monthly: number, months: number) {
  const r = Math.max(0, rate) / 100 / 12;
  let total = balance;
  for (let i = 0; i < months; i++) total = total * (1 + r) + monthly;
  return round2(total);
}

/** Whole months from a day to the start of a month, like 2055-06. Never negative. */
export function monthsUntil(day: string, month: string) {
  const from = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
  const to = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
  return Math.max(0, to - from);
}

/** The month some months after a day, as YYYY-MM. */
export function monthAfter(day: string, months: number) {
  const index = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Money in today's dollars, given yearly inflation. */
export const inTodaysDollars = (amount: number, months: number, inflation = 2) =>
  round2(amount / Math.pow(1 + inflation / 100, months / 12));

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type Pattern = 'none' | 'once' | 'weekly' | 'every 2 weeks' | 'twice a month' | 'monthly' | 'regular' | 'irregular';

/**
 * A usual amount and how often it comes, as a monthly figure. Only a steady
 * pattern counts: amounts mostly alike, and at least six days apart. Many
 * payments a few days apart, or amounts all over the place, can't be turned
 * into a monthly figure with any confidence, so they come back as irregular.
 */
export function steady(list: BankTxn[]): { monthly: number; pattern: Pattern; amount: number } {
  if (!list.length) return { monthly: 0, pattern: 'none', amount: 0 };
  const amount = round2(median(list.map((t) => Math.abs(t.amount))));
  if (list.length === 1) return { monthly: amount, pattern: 'once', amount };
  const alike = list.filter((t) => Math.abs(Math.abs(t.amount) - amount) <= amount * 0.25).length;
  const days = list.map((t) => Date.parse(t.day)).sort((a, b) => a - b);
  const gap = median(days.slice(1).map((d, i) => (d - days[i]) / 86400000));
  if (gap < 6 || alike / list.length < 0.6) return { monthly: 0, pattern: 'irregular', amount };
  const pattern: Pattern =
    gap <= 9 ? 'weekly' : gap <= 13 ? 'regular' : gap <= 14.5 ? 'every 2 weeks' : gap <= 17 ? 'twice a month' : gap >= 26 && gap <= 35 ? 'monthly' : 'regular';
  // Steady monthly payments count as exactly one a month, not 30.44 / gap.
  const perMonth = pattern === 'monthly' ? 1 : pattern === 'twice a month' ? 2 : MONTH_DAYS / gap;
  return { monthly: round2(amount * perMonth), pattern, amount };
}

export const isInterest = (t: BankTxn) =>
  t.detailed === 'BANK_FEES_INTEREST_CHARGE' ||
  t.detailed === 'INCOME_INTEREST_EARNED' ||
  /\binterest\b/i.test(t.name);

export type Activity = {
  /** Paid in a usual month: payments toward a debt, or what was added to savings. 0 if unknown. */
  monthly: number;
  /** How the payments came, for saying where `monthly` is from. */
  pattern: Pattern;
  /** Interest in a usual month: charged on a debt, or earned on savings. */
  interest: number;
  /** The yearly rate the interest suggests, in percent, or null. */
  rate: number | null;
  /** The payments or contributions found, newest first. */
  found: BankTxn[];
  /** A credit card: new purchases in a usual month. */
  purchases: number;
  /** A credit card that's paid off in full each month. */
  paidInFull: boolean;
};

/**
 * What a debt or savings account's own transactions say about it, over the
 * last `days`. For a debt, money coming in is a payment and interest charged
 * is interest. For savings, money in less money out (leaving out interest) is
 * what was added, and interest earned is interest.
 */
export function accountActivity(
  txns: BankTxn[],
  kind: 'debt' | 'savings' | 'card',
  balance: number,
  today: string,
  days = 90,
): Activity {
  const from = Date.parse(today) - days * 86400000;
  const recent = txns.filter((t) => !t.pending && Date.parse(t.day) >= from);
  const empty: Activity = { monthly: 0, pattern: 'none', interest: 0, rate: null, found: [], purchases: 0, paidInFull: false };
  if (!recent.length) return empty;
  // Average over the history there is, at least a month.
  const earliest = recent.reduce((a, t) => (t.day < a ? t.day : a), today);
  const span = Math.max(MONTH_DAYS, Math.min(days, (Date.parse(today) - Date.parse(earliest)) / 86400000 + 1));
  const perMonth = (n: number) => round2((n * MONTH_DAYS) / span);
  const interestTxns = recent.filter(isInterest);
  const charged = steady(interestTxns);
  const interest = charged.pattern === 'irregular' ? 0 : charged.monthly;
  // Past 35% a year the history is more likely odd (a fee, a balance that
  // just dropped) than a real rate, so it isn't trusted.
  const implied = interest > 0 && balance > 0 ? round2(((interest * 12) / balance) * 100) : null;
  const rate = implied !== null && implied <= 35 ? implied : null;
  const rest = recent.filter((t) => !isInterest(t));
  const newest = (list: BankTxn[]) => list.sort((a, b) => b.day.localeCompare(a.day));

  if (kind === 'savings') {
    const found = rest.filter((t) => t.amount !== 0);
    const monthly = perMonth(-found.reduce((a, t) => a + t.amount, 0));
    return { ...empty, monthly, pattern: found.length ? 'regular' : 'none', interest, rate, found: newest(found) };
  }
  // Refunds come in too: count payments when the bank marks them.
  const credits = rest.filter((t) => t.amount < 0);
  const marked = credits.filter(
    (t) => (t.category ?? '').startsWith('LOAN_PAYMENTS') || t.category === 'TRANSFER_IN',
  );
  const found = newest(marked.length ? marked : credits);
  if (kind === 'card') {
    // Card payments vary with the bill, so they're averaged over the months.
    const paid = perMonth(-found.reduce((a, t) => a + t.amount, 0));
    const purchases = perMonth(rest.filter((t) => t.amount > 0).reduce((a, t) => a + t.amount, 0));
    const paidInFull = found.length > 0 && purchases > 0 && paid >= purchases * 0.9 && !interest;
    return {
      ...empty,
      monthly: paid,
      pattern: found.length ? 'regular' : 'none',
      interest,
      rate,
      found,
      purchases,
      paidInFull,
    };
  }
  const usual = steady(found);
  return { ...empty, monthly: usual.monthly, pattern: usual.pattern, interest, rate, found };
}

/**
 * Where a payment to a debt came from: an outgoing transfer or loan payment
 * of the same amount from another account within a few days.
 */
export function paidFrom(payment: BankTxn, others: BankTxn[]) {
  const cents = Math.round(-payment.amount * 100);
  return (
    others.find(
      (t) =>
        t.accountId !== payment.accountId &&
        Math.round(t.amount * 100) === cents &&
        Math.abs(Date.parse(t.day) - Date.parse(payment.day)) <= 4 * 86400000 &&
        (isTransfer(t) || (t.category ?? '').startsWith('LOAN_PAYMENTS')),
    ) ?? null
  );
}

// Rough yearly rates to start from until the person sets their own.
export function assumedRate(type: string, subtype: string | null) {
  const s = (subtype ?? '').toLowerCase();
  if (type === 'credit') return 21;
  if (type === 'loan') {
    if (s.includes('mortgage') || s.includes('home equity')) return 5;
    if (s.includes('student')) return 5.5;
    if (s.includes('auto')) return 7;
    if (s.includes('line of credit')) return 9;
    return 10;
  }
  if (type === 'investment') return 5;
  return 2;
}
