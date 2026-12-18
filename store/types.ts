export interface Workplace {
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
