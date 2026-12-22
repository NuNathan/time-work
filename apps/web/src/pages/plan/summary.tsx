import { type Category, type Income, type MemberIncome } from '../../budget-data';
import { moneyExact, percent } from '../../format';
import { Icon } from '../../ui';

/** A person's take-home pay and how much of it the plan uses. */
export function PersonalSummary({
  net,
  gross,
  taxes,
  takenOff,
  income,
  basis,
  shared,
  householdShare,
  totals,
  groups,
  left,
  busy,
  onEditIncome,
}: {
  net: number;
  gross: number;
  taxes: number;
  /** Estimated tax already taken off take-home pay. Not in gross or taxes. */
  takenOff: number;
  income: Income;
  /** Where tracked income comes from, like "Average of March to May". */
  basis: string;
  shared: boolean;
  householdShare: number;
  totals: Record<Category['kind'], number>;
  groups: Record<Category['kind'], string>;
  left: number;
  busy: boolean;
  onEditIncome: () => void;
}) {
  return (
    <section className="panel plan-summary num" aria-label="Monthly breakdown">
      <div className="plan-heading">
        <h2>Monthly take-home</h2>
        <button className="button quiet small" type="button" disabled={busy} onClick={onEditIncome}>
          <Icon name="edit" size={15} /> Edit income
        </button>
      </div>
      <strong className="plan-net">{moneyExact(net)}</strong>
      <dl className="plan-lines">
        <div>
          <dt>Gross pay</dt>
          <dd>{moneyExact(gross + takenOff)}</dd>
        </div>
        <div>
          <dt>Tax and deductions</dt>
          <dd>−{moneyExact(taxes + takenOff)}</dd>
        </div>
      </dl>
      {takenOff > 0 && (
        <p className="muted small">
          Includes about {moneyExact(takenOff)} a month likely taken off take-home pay before it
          reached you
          {taxes > 0 ? `, and ${moneyExact(taxes)} still owed on pay recorded before tax` : ''}.
        </p>
      )}
      {income.source === 'tracked' && (
        <p className="muted small">
          {gross ? basis : 'No logged income in the last three full months.'}
        </p>
      )}
      <div className="plan-allocation" aria-hidden="true">
        {shared && <span className="household" style={{ flexGrow: householdShare }} />}
        <span className="spending" style={{ flexGrow: totals.spending }} />
        <span className="saving" style={{ flexGrow: totals.saving }} />
        <span className="unassigned" style={{ flexGrow: Math.max(0, left) }} />
      </div>
      <dl className="plan-lines">
        {shared && (
          <div className="household">
            <dt>
              <i />
              Household share {net > 0 && <span>{percent(householdShare / net, 0)}</span>}
            </dt>
            <dd>{moneyExact(householdShare)}</dd>
          </div>
        )}
        {(['spending', 'saving'] as const).map((kind) => (
          <div key={kind} className={kind}>
            <dt>
              <i />
              {groups[kind]} {net > 0 && <span>{percent(totals[kind] / net, 0)}</span>}
            </dt>
            <dd>{moneyExact(totals[kind])}</dd>
          </div>
        ))}
      </dl>
      <div className={'plan-balance' + (left < 0 ? ' error' : '')}>
        <span>{left < 0 ? 'Over budget' : 'Left to plan'}</span>
        <strong>{moneyExact(Math.abs(left))}</strong>
      </div>
    </section>
  );
}

/** Combined take-home, and what each member pays toward shared costs. */
export function HouseholdSummary({
  net,
  totals,
  left,
  members,
  parts,
}: {
  net: number;
  totals: { spending: number; saving: number };
  left: number;
  members: MemberIncome[];
  parts: Map<string, Map<string, number>>;
}) {
  const paysFor = (userId: string) =>
    [...parts.values()].reduce((a, p) => a + (p.get(userId) ?? 0), 0);
  return (
    <section className="panel plan-summary num" aria-label="Household breakdown">
      <div className="plan-heading">
        <h2>Combined take-home</h2>
      </div>
      <strong className="plan-net">{moneyExact(net)}</strong>
      <div className="plan-allocation" aria-hidden="true">
        <span className="spending" style={{ flexGrow: totals.spending }} />
        <span className="saving" style={{ flexGrow: totals.saving }} />
        <span className="unassigned" style={{ flexGrow: Math.max(0, left) }} />
      </div>
      <dl className="plan-lines">
        {(['spending', 'saving'] as const).map((kind) => (
          <div key={kind} className={kind}>
            <dt>
              <i />
              {kind === 'spending' ? 'Shared spending' : 'Shared savings'}{' '}
              {net > 0 && <span>{percent(totals[kind] / net, 0)}</span>}
            </dt>
            <dd>{moneyExact(totals[kind])}</dd>
          </div>
        ))}
      </dl>
      <div className={'plan-balance' + (left < 0 ? ' error' : '')}>
        <span>{left < 0 ? 'More than take-home' : 'Left for personal budgets'}</span>
        <strong>{moneyExact(Math.abs(left))}</strong>
      </div>
      <div className="split-people">
        <h3>Each person</h3>
        {members.map((m) => {
          const pays = paysFor(m.person.userId);
          const after = m.net - pays;
          return (
            <div key={m.person.userId} className="split-person">
              <b>{m.person.isMe ? 'You' : m.person.name}</b>
              <dl className="plan-lines">
                <div>
                  <dt>Take-home</dt>
                  <dd>{moneyExact(m.net)}</dd>
                </div>
                <div>
                  <dt>Pays toward shared {m.net > 0 && <span>{percent(pays / m.net, 0)}</span>}</dt>
                  <dd>−{moneyExact(pays)}</dd>
                </div>
                <div className={after < 0 ? 'error' : undefined}>
                  <dt>Left for their own budget</dt>
                  <dd>{moneyExact(after)}</dd>
                </div>
              </dl>
            </div>
          );
        })}
        <p className="muted small">
          Take-home comes from each person’s own budget: their logged work, or the income they
          entered there.
        </p>
      </div>
    </section>
  );
}
