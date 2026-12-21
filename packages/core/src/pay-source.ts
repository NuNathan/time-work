import type { ExtraPay, Workplace } from './types';

// Where a workplace's pay comes from. Most count what the person logs. A
// workplace set to bank deposits counts only the entries made from deposits
// (importPay in convex/bankStore.ts), so logged work there is just a record.

/** A pay entry made from a bank deposit. */
export const fromBank = (entry: Pick<ExtraPay, 'id'>) => entry.id.startsWith('bank-');

/** Whether logged work, or a pay entry, counts as pay at a workplace. */
export const countsAsPay = (
  place: Pick<Workplace, 'payFrom'> | undefined,
  entry?: Pick<ExtraPay, 'id'>,
) => place?.payFrom !== 'bank' || (!!entry && fromBank(entry));
