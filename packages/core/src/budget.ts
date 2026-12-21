// How a household shares its costs. Every shared budget item has a split that
// says what part of it each member pays. Each member's part then shows in
// their own budget, next to what they spend on themselves.

/** How one shared item is divided between household members. */
export type Split =
  | { mode: 'equal' } // The same part for everyone
  | { mode: 'income' } // In proportion to each member's take-home pay
  | { mode: 'custom'; shares: { userId: string; percent: number }[] }; // Whole percents

/** Fractions that add up to 1, one per member, in the order given. */
export function splitFractions(
  split: Split | undefined,
  members: string[],
  incomes: Record<string, number> = {},
): Map<string, number> {
  const weights = new Map<string, number>();
  for (const id of members) {
    let weight = 1;
    if (split?.mode === 'income') weight = Math.max(0, incomes[id] ?? 0);
    else if (split?.mode === 'custom')
      weight = Math.max(0, split.shares.find((s) => s.userId === id)?.percent ?? 0);
    weights.set(id, weight);
  }
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  // Nobody has a part (no income logged, or a custom split naming only people
  // who left), so share it evenly rather than lose the cost.
  for (const id of members)
    weights.set(id, total > 0 ? weights.get(id)! / total : 1 / members.length);
  return weights;
}

/**
 * Divides a dollar amount by fractions, to the cent, so the parts add up to
 * the amount exactly. Leftover cents go to the largest remainders.
 */
export function divide(amount: number, fractions: Map<string, number>): Map<string, number> {
  const cents = Math.round(amount * 100);
  const raw = [...fractions].map(([id, f]) => ({ id, exact: cents * f }));
  const parts = new Map(raw.map((r) => [r.id, Math.floor(r.exact)]));
  let left = cents - [...parts.values()].reduce((a, b) => a + b, 0);
  const order = [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1));
  for (let i = 0; left > 0 && order.length; i = (i + 1) % order.length, left--)
    parts.set(order[i].id, parts.get(order[i].id)! + 1);
  return new Map([...parts].map(([id, c]) => [id, c / 100]));
}

/** Whole percents that add up to 100, for showing or saving a split. */
export function wholePercents(fractions: Map<string, number>): Map<string, number> {
  return new Map([...divide(1, fractions)].map(([id, part]) => [id, Math.round(part * 100)]));
}

/** A custom split, kept to current members and scaled back up to 100%. */
export function cleanCustom(
  shares: { userId: string; percent: number }[],
  members: string[],
): Split {
  const kept = shares.filter((s) => members.includes(s.userId) && s.percent > 0);
  if (!kept.length) return { mode: 'equal' };
  const fractions = splitFractions({ mode: 'custom', shares: kept }, members);
  return {
    mode: 'custom',
    shares: [...wholePercents(fractions)].map(([userId, percent]) => ({ userId, percent })),
  };
}

export type SharedExpense = { categoryId: string; amount: number; paidBy: string };
export type Balance = {
  userId: string;
  paid: number;
  owed: number;
  sent: number; // Paid straight to other members, net of what they sent back
  balance: number;
};
export type MemberPayment = { from: string; to: string; amount: number };

/**
 * What each member paid toward shared spending and what their part of it was,
 * following each item's split. A positive balance means the others owe them.
 * Spending on an item that was since removed is shared evenly. Payments from
 * one member to another, like an e-transfer for rent, settle part of it.
 */
export function balances(
  expenses: SharedExpense[],
  splits: Map<string, Split | undefined>,
  members: string[],
  incomes: Record<string, number> = {},
  payments: MemberPayment[] = [],
): Balance[] {
  const paid = new Map(members.map((id) => [id, 0]));
  const owed = new Map(members.map((id) => [id, 0]));
  const sent = new Map(members.map((id) => [id, 0]));
  for (const p of payments) {
    if (!sent.has(p.from) || !sent.has(p.to)) continue;
    sent.set(p.from, sent.get(p.from)! + p.amount);
    sent.set(p.to, sent.get(p.to)! - p.amount);
  }
  for (const e of expenses) {
    if (paid.has(e.paidBy)) paid.set(e.paidBy, paid.get(e.paidBy)! + e.amount);
    const parts = divide(e.amount, splitFractions(splits.get(e.categoryId), members, incomes));
    for (const [id, part] of parts) owed.set(id, owed.get(id)! + part);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return members.map((userId) => {
    const p = round(paid.get(userId)!);
    const o = round(owed.get(userId)!);
    const s = round(sent.get(userId)!);
    return { userId, paid: p, owed: o, sent: s, balance: round(p + s - o) };
  });
}

/** The fewest payments that even out the balances, largest first. */
export function settleUp(list: Balance[]): { from: string; to: string; amount: number }[] {
  const owing = list.filter((b) => b.balance < 0).map((b) => ({ id: b.userId, left: -b.balance }));
  const owed = list.filter((b) => b.balance > 0).map((b) => ({ id: b.userId, left: b.balance }));
  owing.sort((a, b) => b.left - a.left);
  owed.sort((a, b) => b.left - a.left);
  const payments: { from: string; to: string; amount: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < owing.length && j < owed.length) {
    const amount = Math.round(Math.min(owing[i].left, owed[j].left) * 100) / 100;
    if (amount >= 0.01) payments.push({ from: owing[i].id, to: owed[j].id, amount });
    owing[i].left -= amount;
    owed[j].left -= amount;
    if (owing[i].left < 0.005) i++;
    if (owed[j].left < 0.005) j++;
  }
  return payments;
}

/** Compares category names loosely, so "Rent" and " rent " are the same item. */
export const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Personal categories that repeat a household cost by name. Those costs are
 * already in the person's household share, so counting them again in their own
 * spending would plan the same money twice.
 */
export function sharedDuplicates<T extends { name: string }>(
  personal: T[],
  shared: { name: string }[],
): T[] {
  const names = new Set(shared.map((c) => nameKey(c.name)));
  return personal.filter((c) => names.has(nameKey(c.name)));
}
