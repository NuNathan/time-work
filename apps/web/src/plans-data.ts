import { useMemo } from 'react';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@backend/_generated/api';
import type { BankTxn } from '@timework/core/bank';
import {
  accountActivity,
  assumedRate,
  grow,
  inTodaysDollars,
  monthsUntil,
  owedAfter,
  payoff,
  type Activity,
} from '@timework/core/projection';
import { goalPlan } from '@timework/core/bank';
import { shiftDay, useBankOverview, useToday, type BankAccount } from './bank-data';

// What the Savings and loans page works from: each debt and savings account
// with the rate and monthly amount to project it by, and where each came from.

export type Plans = NonNullable<FunctionReturnType<typeof api.plans.mine>>;
export type Plan = Plans['plans'][number]['plan'];
export type Terms = NonNullable<Plans['plans'][number]['terms']>;
const noPlan: Plan = { rate: null, monthly: null, retirement: null };

export type Model = {
  account: BankAccount;
  kind: 'debt' | 'savings';
  /** Owed on a debt, or the value of savings. */
  balance: number;
  rate: number;
  rateFrom: 'set' | 'bank' | 'charged' | 'earned' | 'assumed';
  monthly: number;
  /**
   * Debts: set, found in payments, or the bank's listed payment. Savings:
   * transfers in found lately, else the budget lines saving into it, else
   * what its savings goals plan to add.
   */
  monthlyFrom: 'set' | 'found' | 'minimum' | 'budget' | 'goals' | 'none';
  activity: Activity;
  plan: Plan;
  /**
   * A card carrying no balance from month to month: unless a payment is set,
   * a card is taken as paid off in full (activity says whether it looks it).
   */
  paidInFull: boolean;
  /** What the bank reports for a loan or card, if anything. */
  terms: Terms | null;
  /** Savings: whether it counts toward retirement. */
  retirement: boolean;
  /**
   * Shown on the Savings and loans page: debts, savings and investments, and
   * a chequing account once it has a rate or counts toward retirement.
   */
  tracked: boolean;
};

export const isDebt = (a: Pick<BankAccount, 'type'>) => a.type === 'credit' || a.type === 'loan';
// Chequing is for spending; savings-like bank accounts and investments grow.
export const isSavings = (a: Pick<BankAccount, 'type' | 'subtype'>) =>
  a.type === 'investment' ||
  (a.type === 'depository' && !/checking|chequing|prepaid|paypal|cash management/i.test(a.subtype ?? ''));

/** Plaid subtypes that are retirement accounts in Canada, the US and the UK. */
const RETIREMENT =
  /401|403|457|\bira\b|roth|rrsp|rrif|lira|\blif\b|lrif|lrsp|prif|rlif|pension|retirement|sipp|thrift|profit sharing|annuity/i;
export const retirementType = (a: Pick<BankAccount, 'subtype'>) => RETIREMENT.test(a.subtype ?? '');

/** Months of history to estimate payments and interest from. */
const HISTORY_DAYS = 120;

type Goals = FunctionReturnType<typeof api.goals.list>;

/**
 * What savings goals plan to add to each of the person's accounts a month: a
 * goal's amount in the budget, else what it needs, split across its accounts.
 */
export function goalMonthly(goals: Goals, today: string) {
  const out = new Map<string, number>();
  for (const g of goals) {
    if (!g.accounts.length) continue;
    const plan = goalPlan(g, today);
    if (plan.done) continue;
    const monthly = (g.inBudget ?? plan.monthly) / g.accounts.length;
    for (const a of g.accounts)
      if (a.mine && monthly > 0) out.set(a.id, (out.get(a.id) ?? 0) + monthly);
  }
  return out;
}

/** What the person's own budget plans to save into each account a month. */
export function budgetMonthly(categories: { kind: string; amount: number; account?: string }[]) {
  const out = new Map<string, number>();
  for (const c of categories)
    if (c.kind === 'saving' && c.account) out.set(c.account, (out.get(c.account) ?? 0) + c.amount);
  return out;
}

export function buildModels(
  accounts: BankAccount[],
  txns: BankTxn[],
  plans: Plans['plans'],
  today: string,
  fromGoals: Map<string, number> = new Map(),
  fromBudget: Map<string, number> = new Map(),
): Model[] {
  const byAccount = new Map<string, BankTxn[]>();
  for (const t of txns) byAccount.set(t.accountId, [...(byAccount.get(t.accountId) ?? []), t]);
  const planOf = new Map(plans.map((p) => [p.account as string, p]));
  const out: Model[] = [];
  for (const account of accounts) {
    const debt = isDebt(account);
    const plan = planOf.get(account.id)?.plan ?? noPlan;
    const terms = (debt && planOf.get(account.id)?.terms) || null;
    const retirement = !debt && (plan.retirement ?? retirementType(account));
    const tracked = debt || isSavings(account) || plan.rate !== null || retirement;
    const balance = Math.max(0, account.balance?.current ?? 0);
    const kind = debt ? 'debt' : 'savings';
    const activity = accountActivity(
      byAccount.get(account.id) ?? [],
      account.type === 'credit' ? 'card' : kind,
      balance,
      today,
      HISTORY_DAYS,
    );
    const bankRate = terms?.rate ?? null;
    const rate = plan.rate ?? bankRate ?? activity.rate ?? assumedRate(account.type, account.subtype);
    const rateFrom =
      plan.rate !== null
        ? 'set'
        : bankRate !== null
          ? 'bank'
          : activity.rate !== null
            ? debt
              ? 'charged'
              : 'earned'
            : 'assumed';
    const found = Math.max(0, activity.monthly);
    let monthly: number;
    let monthlyFrom: Model['monthlyFrom'];
    if (debt) {
      // No steady payment in the history: the bank's minimum or regular payment.
      const minimum = found > 0 ? 0 : Math.max(0, terms?.minimum ?? 0);
      monthly = plan.monthly ?? (found || minimum);
      monthlyFrom =
        plan.monthly !== null ? 'set' : found > 0 ? 'found' : minimum > 0 ? 'minimum' : 'none';
    } else {
      // Savings go by the money that actually moves in, else the plans for it.
      const budget = Math.round((fromBudget.get(account.id) ?? 0) * 100) / 100;
      const goal = Math.round((fromGoals.get(account.id) ?? 0) * 100) / 100;
      monthly = found || budget || goal;
      monthlyFrom = found > 0 ? 'found' : budget > 0 ? 'budget' : goal > 0 ? 'goals' : 'none';
    }
    // A card with no payment set is taken as paid off in full each month.
    out.push({
      account,
      kind,
      balance,
      rate,
      rateFrom,
      monthly,
      monthlyFrom,
      activity,
      plan,
      terms,
      paidInFull: account.type === 'credit' && plan.monthly === null,
      retirement,
      tracked,
    });
  }
  return out;
}

/** Everything the page needs, or a reason it can't show. */
export function usePlanModels() {
  const overview = useBankOverview();
  const today = useToday();
  const balances = !!overview?.settings.balances;
  const transactions = !!overview?.settings.transactions;
  const accounts = useQuery(api.bank.accounts, balances ? {} : 'skip');
  const txns = useQuery(
    api.bank.transactions,
    transactions ? { from: shiftDay(today, -HISTORY_DAYS), to: today } : 'skip',
  );
  const mine = useQuery(api.plans.mine, {});
  const goals = useQuery(api.goals.list, balances ? {} : 'skip');
  const budget = useQuery(api.budgets.get, balances ? { scope: 'me' } : 'skip');
  return useMemo(() => {
    const loading =
      overview === undefined ||
      mine === undefined ||
      (balances && (accounts === undefined || goals === undefined || budget === undefined)) ||
      (transactions && txns === undefined);
    const all =
      loading || !accounts || !mine
        ? []
        : buildModels(
            accounts,
            txns ?? [],
            mine.plans,
            today,
            goalMonthly(goals ?? [], today),
            budgetMonthly(budget?.categories ?? []),
          );
    return {
      loading,
      overview,
      today,
      transactions,
      balances,
      accounts: accounts ?? [],
      txns: txns ?? [],
      retireOn: mine?.retireOn ?? null,
      models: all.filter((m) => m.tracked),
      /** Every account's model, tracked or not, by account id. */
      byAccount: new Map(all.map((m) => [m.account.id as string, m])),
    };
  }, [overview, mine, goals, budget, accounts, txns, balances, transactions, today]);
}

export const payoffOf = (m: Model, extra = 0) => payoff(m.balance, m.rate, m.monthly + extra);

export const INFLATION = 2; // Yearly, for "in today's dollars"
export const WITHDRAW = 0.04; // A common safe yearly draw from retirement savings

/** Debts to project: cards paid off each month carry nothing forward. */
export const owing = (models: Model[]) =>
  models.filter((m) => m.kind === 'debt' && m.balance > 0 && !m.paidInFull);

/** All debts together: what's owed, paid each month, and when it's all paid off. */
export function debtOutlook(models: Model[]) {
  const debts = owing(models);
  const known = debts.filter((m) => m.monthly > 0);
  const months = known.map((m) => payoffOf(m).months);
  return {
    owed: models.filter((m) => m.kind === 'debt').reduce((a, m) => a + m.balance, 0),
    paying: debts.reduce((a, m) => a + m.monthly, 0),
    /** Debts with no payment found or set. */
    unknown: debts.length - known.length,
    /** Some debt's payment doesn't cover its interest. */
    never: months.some((p) => p === null),
    /** Months until the last one is paid off. */
    last: Math.max(0, ...months.map((p) => p ?? 0)),
  };
}

/** Savings and debt at the retirement month, or null with no month set. */
export function retirementOutlook(models: Model[], today: string, retireOn: string | null) {
  if (!retireOn) return null;
  const months = monthsUntil(today, retireOn);
  const included = models.filter((m) => m.kind === 'savings' && m.retirement);
  const debts = owing(models).filter((m) => m.monthly > 0);
  const total = included.reduce((a, m) => a + grow(m.balance, m.rate, m.monthly, months), 0);
  const real = inTodaysDollars(total, months, INFLATION);
  return {
    months,
    included,
    debts,
    unknownDebts: owing(models).length - debts.length,
    now: included.reduce((a, m) => a + m.balance, 0),
    adding: included.reduce((a, m) => a + m.monthly, 0),
    total,
    real,
    income: (real * WITHDRAW) / 12,
    owed: debts.reduce((a, m) => a + owedAfter(m.balance, m.rate, m.monthly, months), 0),
  };
}
