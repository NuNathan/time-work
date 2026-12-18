export interface Workplace {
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
  id: string;
  workplaceId: string;
  name: string;
  hourlyRate: number | null;
  createdAt: number;
  endedAt: number | null;
  timeLogs: TimeLog[];
}
