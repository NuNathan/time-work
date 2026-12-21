import { useMemo, type ReactNode } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import { goalPlan } from '@timework/core/bank';
import { useToday } from '../bank-data';
import { useBudget } from '../budget-data';
import { duration, money, monthLong, percent } from '../format';
import { debtOutlook, retirementOutlook, usePlanModels } from '../plans-data';
import { Icon, type IconName, Panel } from '../ui';
import { useViewer } from '../viewer';
import { rowSpent, useMonthVsBudget } from './BankBudget';
import { PaceBar, paceScale } from '../charts';

// The money half of the overview: one glance at each of the other pages,
// each linking to where the details live. Everything here is the signed-in
// person's own, whichever person the work numbers below are showing.

function Tile({
  icon,
  css,
  label,
  value,
  children,
  href,
  action,
}: {
  icon: IconName;
  css: string;
  label: string;
  value: string;
  children?: ReactNode;
  href: string;
  action: string;
}) {
  return (
    <a className={'glance ' + css} href={href}>
      <span className="glance-label small">
        <span className="glance-icon">
          <Icon name={icon} size={15} />
        </span>
        {label}
      </span>
      <b className="num glance-value">{value}</b>
      <span className="glance-note small">{children}</span>
      <span className="glance-link small">
        {action} <Icon name="right" size={13} />
      </span>
    </a>
  );
}

export function OverviewMoney() {
  const { me } = useViewer();
  const today = useToday();
  const plans = usePlanModels();
  const budget = useBudget('me');
  const goals = useQuery(api.goals.list, {});
  const categories = budget.budget?.categories ?? [];
  const items = budget.household?.items;
  const shared = useMemo(
    () => (items ?? []).map((i) => ({ id: i.id, name: i.name, mine: i.parts.get(me.id) ?? 0 })),
    [items, me.id],
  );
  const month = useMonthVsBudget(categories, shared, budget.household?.myShare ?? 0);
  if (plans.loading || budget.loading) return null;

  const accounts = plans.accounts;
  const owe = (t: string) => t === 'credit' || t === 'loan';
  const have = accounts
    .filter((a) => !owe(a.type))
    .reduce((s, a) => s + Math.max(0, a.balance?.current ?? 0), 0);
  const owed = accounts
    .filter((a) => owe(a.type))
    .reduce((s, a) => s + Math.max(0, a.balance?.current ?? 0), 0);
  const banked = plans.balances && accounts.length > 0;
  const debt = debtOutlook(plans.models);
  const retire = retirementOutlook(plans.models, today, plans.retireOn);
  const planned =
    categories.reduce((a, c) => a + (c.kind === 'spending' ? c.amount : 0), 0) +
    (budget.household?.myShare ?? 0);
  const hasBudget = categories.length > 0 || (budget.household?.myShare ?? 0) > 0;

  // The budget lines to look at first: over, then closest to their plan.
  const watch = month
    ? [...month.rows]
        .map((r) => ({ r, used: rowSpent(r.txns) }))
        .filter((x) => x.r.planned > 0 || x.used > 0)
        .sort((a, b) => b.used / (b.r.planned || 1) - a.used / (a.r.planned || 1))
        .slice(0, 5)
    : [];

  const watchScale = paceScale(watch.map(({ r, used }) => ({ used, planned: r.planned })));

  return (
    <section className="overview-money" aria-label="Your money">
      <div className="glance-row">
        <Tile
          icon="bank"
          css="kind-cash"
          label="Net worth"
          value={banked ? money(have - owed) : '—'}
          href="#/bank"
          action={banked ? 'Accounts' : 'Connect a bank'}
        >
          {banked
            ? `${money(have)} in accounts, ${money(owed)} owed`
            : 'Connect a bank to see what you have and owe.'}
        </Tile>
        <Tile
          icon="budget"
          css="kind-invest"
          label={month ? `${monthLong(month.month)} so far` : 'Monthly budget'}
          value={
            !hasBudget
              ? '—'
              : month
                ? `${money(Math.abs(month.left))} ${month.left >= 0 ? 'left' : 'over'}`
                : money(planned)
          }
          href="#/budget"
          action={hasBudget ? 'Budget' : 'Plan a budget'}
        >
          {!hasBudget
            ? 'Plan where your take-home pay goes.'
            : month
              ? `${money(month.spent)} of ${money(month.planned)} spent, ${percent(month.pace, 0)} of the month gone`
              : `Planned for spending each month, of ${money(budget.net)} take-home`}
        </Tile>
        <Tile
          icon="loan"
          css="kind-loan"
          label="Debt"
          value={banked ? (debt.owed > 0 ? money(debt.owed) : 'None') : '—'}
          href="#/savings"
          action="Payoff plans"
        >
          {!banked
            ? 'Loans and cards show here once a bank is connected.'
            : debt.owed <= 0
              ? 'Nothing owed on your connected accounts.'
              : debt.unknown > 0
                ? `Set ${debt.unknown === 1 ? 'a payment' : `${debt.unknown} payments`} to see when you’ll be debt-free`
                : debt.never
                  ? 'Some payments don’t cover the interest'
                  : debt.last > 0
                    ? `Debt-free in ${duration(debt.last)}`
                    : 'Paid off each month'}
        </Tile>
        <Tile
          icon="retire"
          css="kind-retire"
          label={retire ? `Retiring ${monthLong(plans.retireOn!)}` : 'Retirement'}
          value={retire?.included.length ? money(retire.real) : '—'}
          href="#/savings"
          action={retire ? 'Retirement plan' : 'Set a date'}
        >
          {!retire
            ? 'Set when you want to retire to see where your savings will be.'
            : retire.included.length
              ? `Projected savings in today’s dollars, about ${money(retire.income)} a month`
              : 'Choose which savings count toward retirement.'}
        </Tile>
      </div>

      {(watch.length > 0 || (goals && goals.length > 0)) && (
        <div className="split">
          {watch.length > 0 && month && (
            <Panel
              title="This month’s budget"
              action={
                <a className="small" href="#/budget">
                  See every line
                </a>
              }
            >
              <div className="watch-list">
                {watch.map(({ r, used }) => {
                  const over = used > r.planned + 0.005;
                  return (
                    <div key={r.key} className="watch">
                      <span className="grow">
                        <b>{r.name}</b>
                        <span className="muted small block">
                          {money(used)} of {money(r.planned)}
                        </span>
                      </span>
                      <span className="watch-bar">
                        <PaceBar
                          used={used}
                          planned={r.planned}
                          pace={month.pace}
                          scale={watchScale}
                          tone={
                            over
                              ? 'over'
                              : r.planned > 0 && used > r.planned * month.pace + 0.5
                                ? 'ahead'
                                : 'ok'
                          }
                        />
                      </span>
                      <span className={'small num watch-left' + (over ? ' bad' : '')}>
                        {over
                          ? `${money(used - r.planned)} over`
                          : `${money(r.planned - used)} left`}
                      </span>
                    </div>
                  );
                })}
              </div>
              {month.extra > 0 && (
                <p className="muted small">
                  {money(month.extra)} spent on things not in your budget.
                </p>
              )}
            </Panel>
          )}
          {goals && goals.length > 0 && (
            <Panel
              title="Savings goals"
              action={
                <a className="small" href="#/savings">
                  All goals
                </a>
              }
            >
              <div className="watch-list">
                {goals.slice(0, 5).map((g) => {
                  const plan = goalPlan(g, today);
                  const share = g.target > 0 ? Math.min(1, g.saved / g.target) : 0;
                  return (
                    <div key={g.id} className="watch">
                      <span className="grow">
                        <b>{g.name}</b>
                        <span className="muted small block">
                          {money(g.saved)} of {money(g.target)}
                        </span>
                      </span>
                      <span className="vs-bar watch-bar" aria-hidden="true">
                        <span className="vs-fill ok" style={{ width: `${share * 100}%` }} />
                      </span>
                      <span className="small num watch-left">
                        {plan.done ? 'Reached' : percent(share, 0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}
        </div>
      )}
    </section>
  );
}
