export const regions = {
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NT: 'Northwest Territories',
  NS: 'Nova Scotia',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
};
export type Province = keyof typeof regions;
export const provinceOptions = (Object.keys(regions) as Province[]).map((value) => ({
  value,
  label: regions[value],
}));

export function profileProblem(email: string, fullName: string, province: string) {
  if (!fullName.trim() || fullName.trim().length > 80 || /[\u0000-\u001f]/.test(fullName))
    return 'Enter your full name using up to 80 characters.';
  if (email.trim().length > 100 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim()))
    return 'Enter a valid email address using up to 100 characters.';
  if (!Object.hasOwn(regions, province)) return 'Choose your province or territory.';
  return null;
}
