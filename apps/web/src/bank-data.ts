import { useMemo } from 'react';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@backend/_generated/api';
import { spendingAccount, type BankTxn } from '@timework/core/bank';
import { dayOf } from './format';
import { useViewer } from './viewer';

export type BankOverview = NonNullable<FunctionReturnType<typeof api.bank.overview>>;
export type BankSettings = BankOverview['settings'];
export type BankAccount = FunctionReturnType<typeof api.bank.accounts>[number];

export const shiftDay = (day: string, days: number) => {
  const d = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  d.setDate(d.getDate() + days);
  return dayOf(d);
};

export function useToday() {
  const { now } = useViewer();
  return dayOf(new Date(now));
}

/** The person's bank connections and settings. Undefined while loading. */
export function useBankOverview() {
  return useQuery(api.bank.overview, {}) ?? undefined;
}

export const accountLabel = (a: Pick<BankAccount, 'name' | 'mask'>) =>
  a.mask ? `${a.name} ••${a.mask}` : a.name;

/**
 * Transactions in chequing, savings and credit card accounts over the last
 * `days` days, for finding regular costs and pay. Empty when transactions
 * are off.
 */
export function useSpendingTransactions(days: number, on: boolean) {
  const today = useToday();
  const from = shiftDay(today, -days);
  const txns = useQuery(api.bank.transactions, on ? { from, to: today } : 'skip');
  const accounts = useQuery(api.bank.accounts, on ? {} : 'skip');
  return useMemo(() => {
    if (!on) return { loading: false, txns: [] as BankTxn[], accounts: [] as BankAccount[], today };
    if (!txns || !accounts) return { loading: true, txns: [] as BankTxn[], accounts: [], today };
    const keep = new Set(accounts.filter((a) => spendingAccount(a.type)).map((a) => a.id as string));
    return {
      loading: false,
      txns: txns.filter((t) => keep.has(t.accountId)),
      accounts,
      today,
    };
  }, [on, txns, accounts, today]);
}

const typeLabels: Record<string, string> = {
  depository: 'Bank account',
  credit: 'Credit card',
  loan: 'Loan',
  investment: 'Investment',
};
export const accountType = (a: Pick<BankAccount, 'type' | 'subtype'>) => {
  if (a.subtype && a.type !== 'credit') return a.subtype.charAt(0).toUpperCase() + a.subtype.slice(1);
  return typeLabels[a.type] ?? 'Account';
};

const categoryLabels: Record<string, string> = {
  INCOME: 'Income',
  TRANSFER_IN: 'Transfer in',
  TRANSFER_OUT: 'Transfer out',
  LOAN_PAYMENTS: 'Loan payment',
  LOAN_DISBURSEMENTS: 'Loan',
  BANK_FEES: 'Bank fees',
  ENTERTAINMENT: 'Entertainment',
  FOOD_AND_DRINK: 'Food and drink',
  GENERAL_MERCHANDISE: 'Shopping',
  HOME_IMPROVEMENT: 'Home',
  MEDICAL: 'Health',
  PERSONAL_CARE: 'Personal care',
  GENERAL_SERVICES: 'Services',
  GOVERNMENT_AND_NON_PROFIT: 'Government and charity',
  TRANSPORTATION: 'Transportation',
  TRAVEL: 'Travel',
  RENT_AND_UTILITIES: 'Rent and utilities',
};
export const categoryLabel = (category: string | null) =>
  (category && categoryLabels[category]) || 'Other';
