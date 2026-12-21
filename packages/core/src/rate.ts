/** An hourly rate in dollars and cents, or blank for none. */
export const validRate = (value: string) =>
  !value.trim() || /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value.trim());

export const parseRate = (value: string) => (value.trim() ? Number(value.trim()) : null);
