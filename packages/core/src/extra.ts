import { localTimestamp } from './time';
import type { ExtraPay, Workplace } from './types';

export const extraKinds: { kind: ExtraPay['kind']; label: string }[] = [
  { kind: 'tips', label: 'Tips' },
  { kind: 'salary', label: 'Salary' },
  { kind: 'bonus', label: 'Bonus' },
  { kind: 'other', label: 'Other' },
];

export function extraLabel(entry: Pick<ExtraPay, 'kind' | 'note'>) {
  const kind = extraKinds.find((k) => k.kind === entry.kind)?.label ?? 'Other';
  return entry.note ? kind + ' · ' + entry.note : kind;
}

// Dollars and cents, as typed. Accepts "$85", "85.5" and "1,250.00".
export function parseAmount(input: string) {
  const value = input
    .trim()
    .replace(/^\$/, '')
    .replace(/,(?=\d{3}(?:\D|$))/g, '');
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const amount = Number(value);
  return amount > 0 && amount <= 1000000 ? amount : null;
}

export const maxNote = 60;

export function validExtra(entry: ExtraPay) {
  return (
    extraKinds.some((k) => k.kind === entry?.kind) &&
    typeof entry.day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(entry.day) &&
    localTimestamp(entry.day, '12:00') >= 0 &&
    typeof entry.amount === 'number' &&
    parseAmount(entry.amount.toFixed(2)) === entry.amount &&
    typeof entry.direct === 'boolean' &&
    (!entry.direct || entry.kind === 'tips') &&
    (entry.takeHome === undefined || typeof entry.takeHome === 'boolean') &&
    (entry.note === undefined || (typeof entry.note === 'string' && entry.note.length <= maxNote))
  );
}

/** Whether a pay entry is after tax: its own setting, or else its workplace's. */
export const isTakeHome = (place: Pick<Workplace, 'takeHome'> | undefined, entry: ExtraPay) =>
  entry.takeHome ?? !!place?.takeHome;

/** Notes the tax on an entry that differs from the rest of its workplace's pay. */
export function taxNote(place: Pick<Workplace, 'takeHome'>, entry: ExtraPay) {
  if (entry.takeHome === undefined || entry.takeHome === !!place.takeHome) return '';
  return entry.takeHome ? 'after tax' : 'before tax';
}

export function countExtraPay(workplaces: Workplace[]) {
  return workplaces.reduce((sum, w) => sum + (w.extraPay?.length ?? 0), 0);
}
