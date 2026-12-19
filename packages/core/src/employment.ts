import type { Employment, Workplace } from './types';

// The employment types a workplace can have, with the wording both apps show.
// See estimateTaxes for how each is taxed.
export const employmentTypes: {
  value: Employment;
  label: string;
  note: string;
}[] = [
  {
    value: 'employee',
    label: 'Employee',
    note: 'Regular employment with payroll deductions and a T4.',
  },
  {
    value: 'self',
    label: 'Self-employed',
    note: 'Freelance, contract or gig work. Both portions of CPP or QPP apply. Optional EI coverage is excluded.',
  },
  {
    value: 'noEi',
    label: 'Employee, no EI',
    note: 'Choose this only if your job is exempt from EI. Pension contributions may still apply.',
  },
];

export const employmentOf = (w: Pick<Workplace, 'employment'>): Employment =>
  w.employment ?? 'employee';

export const employmentLabel = (w: Pick<Workplace, 'employment'>) =>
  employmentTypes.find((t) => t.value === employmentOf(w))!.label;
