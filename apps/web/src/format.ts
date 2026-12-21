const whole = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  currencyDisplay: 'narrowSymbol',
  maximumFractionDigits: 0,
});
const cents = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const compact = new Intl.NumberFormat('en-CA', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Dollars, rounded to the dollar from $1,000 up. */
export const money = (value: number) =>
  Math.abs(value) >= 1000 ? whole.format(value) : cents.format(value);
export const moneyExact = (value: number) => cents.format(value);
export const moneyTick = (value: number) =>
  Math.abs(value) >= 10000 ? '$' + compact.format(value) : whole.format(value);
export { hoursLabel as hours } from '@timework/core/hours';
export const percent = (value: number, digits = 1) => (value * 100).toFixed(digits) + '%';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthShort = (key: string) => months[Number(key.slice(5, 7)) - 1];
export const monthLong = (key: string) =>
  new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1).toLocaleDateString('en-CA', {
    month: 'long',
    year: 'numeric',
  });
export const dayLabel = (day: string) =>
  new Date(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
  ).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });

const pad = (n: number) => String(n).padStart(2, '0');
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export function shiftMonth(key: string, by: number) {
  const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + by, 1);
  return monthOf(d);
}
/** Every month key from `from` to `to`, inclusive. */
export function monthRange(from: string, to: string) {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 600; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

/** Parses "$1,250.50" style input. Null when it isn't a valid amount. */
export function parseMoney(input: string) {
  const clean = input.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  const value = Number(clean);
  return Number.isFinite(value) ? value : null;
}

/** A number of months as years and months, like "4 yrs 3 mo". */
export function duration(months: number) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const y = years ? `${years} yr${years === 1 ? '' : 's'}` : '';
  const m = rest || !years ? `${rest} mo` : '';
  return [y, m].filter(Boolean).join(' ');
}
