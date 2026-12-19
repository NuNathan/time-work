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
  note?: string;
}

// Missing means 'employee'. Use 'noEi' only for confirmed non-insurable employment.
export type Employment = 'employee' | 'self' | 'noEi';

export interface Workplace {
  employment?: Employment;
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
}
