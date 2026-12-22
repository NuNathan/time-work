import { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import {
  BUDGET_CATEGORIES,
  bankCategoryFor,
  budgetCategoryFor,
  canRecategorize,
  lineForCategory,
  lineForPayee,
  sourceName,
  type BankTxn,
  type PlanLine,
} from '@timework/core/bank';
import { nameKey } from '@timework/core/budget';
import { Dialog } from './dialogs';
import { dayLabel, moneyExact } from './format';
import { useSubmit } from './submit';
import { ErrorText, Icon, Tabs } from './ui';
import { useViewer } from './viewer';

// Choosing the budget category of a bank transaction, or of every payment to
// its payee, when the bank got it wrong: Costco as Groceries, not Shopping.
// The choice is saved on the account, and every page that reads transactions
// sees it.

export type BudgetLine = PlanLine & { shared: boolean };

/**
 * The person's spending lines, then the household's, in the order spending
 * is matched to them. Empty while loading.
 */
export function useBudgetLines() {
  const { household } = useViewer();
  const mine = useQuery(api.budgets.get, { scope: 'me' });
  const ours = useQuery(api.budgets.get, household ? { scope: 'household' } : 'skip');
  return useMemo(() => {
    const spending = (list: typeof mine, shared: boolean): BudgetLine[] =>
      (list?.categories ?? [])
        .filter((c) => c.kind === 'spending')
        .map((c) => ({ id: c.id, name: c.name, group: c.group, matches: c.matches, shared }));
    return {
      lines: [...spending(mine, false), ...spending(ours, true)],
      householdName: household?.name ?? null,
    };
  }, [mine, ours, household]);
}

/** Categories the person made up for payees, beyond the bank's. */
export function useOwnCategories() {
  const rules = useQuery(api.bank.categoryRules, {});
  return useMemo(() => {
    const known = new Set(BUDGET_CATEGORIES.map(nameKey));
    return [...new Set((rules?.payees ?? []).map((r) => r.category))].filter(
      (c) => !known.has(nameKey(c)),
    );
  }, [rules]);
}

/** Where spending in this category would show in the budget, in a few words. */
function landing(
  category: string,
  lines: BudgetLine[],
  householdName: string | null,
): { text: string; shared: boolean } {
  const place = lineForCategory(
    category,
    lines,
    lines.filter((l) => !l.shared),
  );
  if (!place) return { text: 'Not in your budget', shared: false };
  if ('group' in place) return { text: `${place.group} group`, shared: false };
  const { line } = place;
  return line.shared
    ? { text: `Shared · ${line.name}`, shared: true }
    : { text: line.name, shared: false };
}

/**
 * A transaction's budget category as a button that opens the picker. Only
 * spending can change; anything else shows its category as plain text.
 */
export function CategoryChip({
  txn,
  payeeOnly = false,
  fallback,
}: {
  txn: BankTxn;
  /** Changes every payment to the payee, for a list of payees. */
  payeeOnly?: boolean;
  /** What to show for a transaction that can't change. */
  fallback?: string;
}) {
  const [open, setOpen] = useState(false);
  const category = budgetCategoryFor(txn);
  if (!canRecategorize(txn)) return fallback ? <span>{fallback}</span> : null;
  return (
    <>
      <button
        type="button"
        className={'category-chip' + (txn.chosen ? ' chosen' : '')}
        title={
          txn.chosen
            ? `You chose ${txn.chosen}${txn.chosenFor === 'payee' ? ` for every ${sourceName(txn)} payment` : ''}. Change category`
            : `The bank says ${category ?? 'other spending'}. Change category`
        }
        aria-label={`Category for ${sourceName(txn)}: ${category ?? 'none'}. Change`}
        onClick={(e) => {
          // Rows that open on click shouldn't open too.
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {category ?? 'Choose a category'}
        <Icon name="down" size={12} />
      </button>
      {open && <CategoryDialog txn={txn} payeeOnly={payeeOnly} onClose={() => setOpen(false)} />}
    </>
  );
}

type Option = { name: string; line?: BudgetLine };

export function CategoryDialog({
  txn,
  payeeOnly,
  onClose,
}: {
  txn: BankTxn;
  payeeOnly: boolean;
  onClose: () => void;
}) {
  const choose = useMutation(api.bank.chooseCategory);
  const { lines, householdName } = useBudgetLines();
  const own = useOwnCategories();
  const { busy, error, run } = useSubmit();
  const payee = sourceName(txn);
  const [every, setEvery] = useState(payeeOnly || txn.chosenFor !== 'one');
  const [query, setQuery] = useState('');
  const current = budgetCategoryFor(txn);
  const bank = bankCategoryFor(txn);
  // A line named after the payee, like Netflix, takes its spending whatever
  // the category.
  const byPayee = lineForPayee(txn, lines);

  const options = useMemo(() => {
    const seen = new Set<string>();
    const out: { title: string; items: Option[] }[] = [];
    const take = (items: Option[]) =>
      items.filter((o) => {
        const k = nameKey(o.name);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    const yours = take(lines.filter((l) => !l.shared).map((line) => ({ name: line.name, line })));
    const shared = take(lines.filter((l) => l.shared).map((line) => ({ name: line.name, line })));
    const made = take(own.map((name) => ({ name })));
    const rest = take(BUDGET_CATEGORIES.map((name) => ({ name })));
    if (yours.length) out.push({ title: 'Your budget', items: yours });
    if (shared.length) out.push({ title: householdName ?? 'Shared', items: shared });
    if (made.length) out.push({ title: 'Your categories', items: made });
    out.push({ title: 'Categories', items: rest });
    return out;
  }, [lines, own, householdName]);

  const q = nameKey(query);
  const shown = options
    .map((s) => ({ ...s, items: s.items.filter((o) => !q || nameKey(o.name).includes(q)) }))
    .filter((s) => s.items.length);
  const exact = options.some((s) => s.items.some((o) => nameKey(o.name) === q));
  const typed = query.trim().replace(/\s+/g, ' ').slice(0, 40);

  async function pick(category: string | null) {
    await run(async () => {
      await choose({ txn: txn.id, category, payee: every });
      onClose();
    });
  }

  return (
    <Dialog title={`Category for ${payee}`} onClose={onClose}>
      <div className="dialog-body category-dialog">
        <p className="muted small category-txn">
          {payeeOnly ? (
            <>Every payment to {payee}</>
          ) : (
            <>
              <span className="num">{moneyExact(Math.abs(txn.amount))}</span>
              {txn.amount < 0 && ' refund'} on {dayLabel(txn.day)}
            </>
          )}
          {' · '}
          {bank ? `The bank calls it ${bank}` : 'The bank calls it a transfer'}
        </p>
        {!payeeOnly && (
          <Tabs
            label="Change"
            value={every ? 'every' : 'one'}
            onChange={(v) => setEvery(v === 'every')}
            options={[
              { value: 'every', label: `Every ${payee} payment` },
              { value: 'one', label: 'Just this one' },
            ]}
          />
        )}
        <input
          className="category-search"
          type="search"
          aria-label="Find or name a category"
          placeholder="Find or name a category"
          value={query}
          autoFocus
          maxLength={40}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !typed) return;
            e.preventDefault();
            // The category with this name, or a new one.
            const match = options.flatMap((o) => o.items).find((o) => nameKey(o.name) === q);
            void pick(match?.name ?? typed);
          }}
        />
        {byPayee && (
          <p className="note-box small">
            Your {byPayee.shared ? 'shared ' : ''}line <b>{byPayee.name}</b> is named after this
            payee, so its spending counts there whatever the category.
          </p>
        )}
        <div className="category-options" role="listbox" aria-label="Categories">
          {typed && !exact && (
            <button
              type="button"
              role="option"
              aria-selected={false}
              className="category-option new"
              disabled={busy}
              onClick={() => void pick(typed)}
            >
              <Icon name="plus" size={15} />
              <span className="grow">
                Use “{typed}” as a new category
                <span className="muted small block">
                  Add a line with this name to your budget to plan for it
                </span>
              </span>
            </button>
          )}
          {shown.map((section) => (
            <div key={section.title} role="group" aria-label={section.title}>
              <h3 className="bank-group-title">{section.title}</h3>
              {section.items.map((o) => {
                const selected = !!current && nameKey(o.name) === nameKey(current);
                const where = o.line
                  ? null
                  : byPayee
                    ? null
                    : landing(o.name, lines, householdName);
                return (
                  <button
                    key={o.name}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={'category-option' + (selected ? ' selected' : '')}
                    disabled={busy}
                    onClick={() => void pick(o.name)}
                  >
                    <span className="category-check" aria-hidden="true">
                      {selected && <Icon name="check" size={15} />}
                    </span>
                    <span className="grow">
                      {o.name}
                      {bank && nameKey(o.name) === nameKey(bank) && (
                        <span className="muted small"> · the bank’s choice</span>
                      )}
                    </span>
                    {where && (
                      <span className={'small category-where' + (where.shared ? ' shared' : '')}>
                        {where.text}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <ErrorText text={error} />
        <p className="muted small">
          {every
            ? `Past and future payments to ${payee} move too. `
            : 'Only this payment moves. '}
          The right side shows where a category counts in your budget. To change what a budget line
          counts, like internet but not phone, open its ⋯ menu in your plan.
        </p>
        <div className="dialog-actions">
          {txn.chosen && (
            <button
              type="button"
              className="button quiet small"
              disabled={busy}
              onClick={() => void pick(null)}
            >
              Use the bank’s category{bank ? ` (${bank})` : ''}
            </button>
          )}
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** The payees the person moved to their own categories, to look over or undo. */
export function CategoryRules() {
  const rules = useQuery(api.bank.categoryRules, {});
  const forget = useMutation(api.bank.forgetCategory);
  const { busy, error, run } = useSubmit();
  const [open, setOpen] = useState(false);
  if (!rules || (!rules.payees.length && !rules.single)) return null;
  const sorted = [...rules.payees].sort((a, b) => a.name.localeCompare(b.name));
  const count = rules.payees.length + rules.single;
  return (
    <section className="panel category-rules">
      <button
        type="button"
        className="flow-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name={open ? 'down' : 'right'} size={14} />
        <span className="grow">
          <b>Your category changes</b>{' '}
          <span className="muted small">
            {count} change{count === 1 ? '' : 's'} to the bank’s categories
          </span>
        </span>
      </button>
      {open && (
        <>
          <div className="list compact">
            {sorted.map((r) => (
              <div key={r.key}>
                <span className="grow">
                  Every <b>{r.name}</b> payment
                </span>
                <span className="pill">{r.category}</span>
                <button
                  type="button"
                  className="button quiet small"
                  disabled={busy}
                  onClick={() => void run(() => forget({ payee: r.key }))}
                >
                  Undo
                </button>
              </div>
            ))}
            {rules.single > 0 && (
              <div>
                <span className="grow">
                  {rules.single} single transaction{rules.single === 1 ? '' : 's'} given their own
                  category
                </span>
                <button
                  type="button"
                  className="button quiet small"
                  disabled={busy}
                  onClick={() => void run(() => forget({ single: true }))}
                >
                  Undo all
                </button>
              </div>
            )}
          </div>
          <ErrorText text={error} />
          <p className="muted small">
            Change a category by choosing it on any transaction. Undo puts those payments back in
            the bank’s category.
          </p>
        </>
      )}
    </section>
  );
}
