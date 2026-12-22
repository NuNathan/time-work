import type { Backup } from './backup';
import { extraKinds, isTakeHome } from './extra';
import { lastDay } from './hours';
import { formatDuration, getElapsedMs, rateFor, sessionMs } from './time';
import type { Task } from './types';

// The files in an export ZIP: a CSV per workplace's hours, pay, shifts and
// tasks, an overview, and backup.json, which Import reads back. The phone app
// and the website zip the same files.

const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
const formatDate = (ts: number) => new Date(ts).toLocaleString();

// Different tasks can share a name or sanitize to the same filename.
function uniqueName(name: string, used: Set<string>) {
  const base = name.replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '') || 'Untitled';
  let candidate = base;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = base + ' (' + n + ')';
  used.add(candidate.toLowerCase());
  return candidate;
}

function taskCsv(task: Task, now: number): string {
  let csv = 'Session #,Type,Started,Stopped,Duration,Hourly rate,Earnings\n';
  task.timeLogs.forEach((log, i) => {
    const ms = sessionMs(log, now);
    csv +=
      [
        i + 1,
        log.manual ? 'Manual' : 'Tracked',
        esc(formatDate(log.startedAt)),
        esc(log.stoppedAt != null ? formatDate(log.stoppedAt) : 'Running'),
        formatDuration(ms),
        rateFor(task, log) ?? '',
        ((ms * (rateFor(task, log) ?? 0)) / 3600000).toFixed(2),
      ].join(',') + '\n';
  });
  return csv;
}

/** Path and contents of each file in the export. */
export function exportFiles({ workplaces, tasks }: Backup, now: number): [string, string][] {
  const files: [string, string][] = [];
  const ids = new Set(workplaces.map((w) => w.id));
  let overview = 'Workplace,Task,Status,Total Time,Sessions\n';
  const folders = new Set(['_other', 'backup.json', 'overview.csv']);
  for (const wp of workplaces) {
    const folder = uniqueName(wp.name, folders) + '/';
    const names = new Set<string>();
    if (wp.hoursEntries?.length) {
      const entries = wp.hoursEntries;
      const rows = entries.map((e) =>
        [
          e.period,
          e.day,
          lastDay(e),
          e.hours,
          e.hourlyRate ?? '',
          (e.hours * (e.hourlyRate ?? 0)).toFixed(2),
        ].join(','),
      );
      files.push([
        folder + uniqueName('Logged hours', names) + '.csv',
        'Period,From,Through,Hours,Hourly rate,Earnings\n' + rows.join('\n') + '\n',
      ]);
      overview +=
        [
          esc(wp.name),
          'Logged hours',
          wp.archived ? 'Archived' : 'Manual',
          formatDuration(Math.round(entries.reduce((n, e) => n + e.hours, 0) * 3600000)),
          entries.length,
        ].join(',') + '\n';
    }
    if (wp.extraPay?.length) {
      const rows = [...wp.extraPay]
        .sort((a, b) => a.day.localeCompare(b.day))
        .map((e) =>
          [
            e.day,
            extraKinds.find((k) => k.kind === e.kind)?.label ?? e.kind,
            e.kind === 'tips' ? (e.direct ? 'Direct' : 'Payroll') : '',
            isTakeHome(wp, e) ? 'After tax' : 'Before tax',
            e.amount.toFixed(2),
            esc(e.note ?? ''),
          ].join(','),
        );
      files.push([
        folder + uniqueName('Pay', names) + '.csv',
        'Date,Type,Paid,Tax,Amount,Note\n' + rows.join('\n') + '\n',
      ]);
    }
    for (const task of tasks.filter((t) => t.workplaceId === wp.id)) {
      overview +=
        [
          esc(wp.name),
          esc(task.name),
          task.endedAt != null ? 'Ended' : wp.archived ? 'Archived' : 'Active',
          formatDuration(getElapsedMs(task, now)),
          task.timeLogs.length,
        ].join(',') + '\n';
      files.push([folder + uniqueName(task.name, names) + '.csv', taskCsv(task, now)]);
    }
  }
  const names = new Set<string>();
  for (const task of tasks.filter((t) => !ids.has(t.workplaceId))) {
    overview +=
      [
        esc('Unknown'),
        esc(task.name),
        task.endedAt ? 'Ended' : 'Active',
        formatDuration(getElapsedMs(task, now)),
        task.timeLogs.length,
      ].join(',') + '\n';
    files.push(['_Other/' + uniqueName(task.name, names) + '.csv', taskCsv(task, now)]);
  }
  files.push(['overview.csv', overview]);
  files.push(['backup.json', JSON.stringify({ workplaces, tasks }, null, 2)]);
  return files;
}
