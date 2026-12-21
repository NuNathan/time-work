import type { BudgetState, Category, Income } from '../../budget-data';
import { parseMoney } from '../../format';

export type State = BudgetState;
export type Row = Omit<Category, 'amount'> & { text: string };
// `version` is the household budget's version when the edit began. See convex/budgets.ts.
export type Draft = { income: Income; categories: Row[]; version?: number };

export const listNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
export const toRows = (categories: Category[]) =>
  categories.map(({ amount, ...c }) => ({ ...c, text: String(amount) }));
export const readAmount = (text: string) => {
  const amount = parseMoney(text);
  return amount !== null && amount <= 10_000_000 ? amount : null;
};

/** A plan line with its amount read from the text, or null if it isn't valid. */
export type Line = Row & { amount: number | null };

export type Bundled<T> = { row: T } | { name: string; rows: T[] };

/** Lines in order, with each group's lines gathered where its first line is. */
export function bundle<T extends { group?: string }>(rows: T[]): Bundled<T>[] {
  const out: Bundled<T>[] = [];
  const named = new Map<string, { name: string; rows: T[] }>();
  for (const row of rows) {
    const name = row.group?.trim();
    if (!name) {
      out.push({ row });
      continue;
    }
    let entry = named.get(name);
    if (!entry) {
      entry = { name, rows: [] };
      named.set(name, entry);
      out.push(entry);
    }
    entry.rows.push(row);
  }
  return out;
}
