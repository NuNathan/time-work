export interface HoursEntry {
  id: string;
  period: 'day' | 'week';
  day: string; // Local YYYY-MM-DD, Monday for a weekly total
  hours: number;
  hourlyRate: number | null;
}

// Payments entered without hours. The workplace and province determine deductions.
export interface ExtraPay {
  id: string;
  kind: 'tips' | 'bonus' | 'salary' | 'other';
  day: string; // Local YYYY-MM-DD
  amount: number;
  direct: boolean; // Tips paid straight to the worker rather than through payroll
  // Whether this amount is after tax. Missing means it follows the workplace's
  // takeHome setting, so one workplace can have take-home paycheques and
  // before-tax tips side by side.
  takeHome?: boolean;
  note?: string;
}

// Missing means 'employee'. Use 'noEi' only for confirmed non-insurable employment.
export type Employment = 'employee' | 'self' | 'noEi';

export interface Workplace {
  employment?: Employment;
  // Pay here is recorded after tax (take-home), so it isn't taxed again.
  takeHome?: boolean;
  // 'bank': pay here counts only from bank deposits matched to it. Logged
  // hours and entries are kept for the person's records but aren't income.
  payFrom?: 'bank';
  weeklyHours?: number | null;
  hoursEntries?: HoursEntry[];
  tips?: 'direct' | 'payroll' | null; // How this job pays tips, if it does
  extraPay?: ExtraPay[];
  archived?: boolean;
  id: string;
  name: string;
  color: string;
  hourlyRate: number | null;
  createdAt: number;
}

export interface TimeLog {
  startedAt: number;
  stoppedAt: number | null;
  manual?: boolean;
  hourlyRate?: number | null;
}

export interface Task {
  // Existing records without a kind are ordinary named tasks.
  kind?: 'task' | 'shift';
  id: string;
  workplaceId: string;
  name: string;
  hourlyRate: number | null;
  createdAt: number;
  endedAt: number | null;
  timeLogs: TimeLog[];
  // Start times of sessions deleted here. Sessions have no ids of their own, so
  // this keeps a sync merge from bringing a deleted session back.
  deletedLogs?: number[];
}
