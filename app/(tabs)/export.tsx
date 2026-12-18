import { useState } from 'react';
import { View, Platform } from 'react-native';
import {
  Button,
  Choice,
  Copy,
  Dot,
  Field,
  Heading,
  Page,
  Panel,
  Sheet,
  confirmAction,
  money,
  notice,
  ui,
} from '@/components/work/ui';
import { color as c, space as s } from '@/constants/theme';
import { useWork, useClock } from '@/hooks/use-work';
import { File, Directory, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import JSZip from 'jszip';
import {
  getTasks,
  getWorkplaces,
  restoreBackup,
  formatDuration,
  getElapsedMs,
} from '@/store/storage';
import type { Task } from '@/store/types';
import { sessionMs, rateFor } from '@/store/time';
import { estimateTaxes } from '@/store/taxes';
import { calcEarnings } from '@/store/earnings';
import { type Backup, readBackup, mergeBackup } from '@/store/backup';

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function count(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's');
}

// Different tasks can share a name or sanitize to the same filename.
function uniqueName(name: string, used: Set<string>) {
  const base = name.replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '') || 'Untitled';
  let candidate = base;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = base + ' (' + n + ')';
  used.add(candidate.toLowerCase());
  return candidate;
}

function buildTaskCsv(task: Task, now: number): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  let csv = 'Session #,Type,Started,Stopped,Duration,Hourly rate,Earnings\n';
  for (let i = 0; i < task.timeLogs.length; i++) {
    const log = task.timeLogs[i];
    const type = log.manual ? 'Manual' : 'Tracked';
    const started = formatDate(log.startedAt);
    const stopped = log.stoppedAt != null ? formatDate(log.stoppedAt) : 'Running';
    const durationMs = sessionMs(log, now);
    csv +=
      [
        i + 1,
        type,
        esc(started),
        esc(stopped),
        formatDuration(durationMs),
        rateFor(task, log) ?? '',
        ((durationMs * (rateFor(task, log) ?? 0)) / 3600000).toFixed(2),
      ].join(',') + '\n';
  }
  return csv;
}

export default function AnalysisScreen() {
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Backup | null>(null);
  const [savingsPercent, setSavingsPercent] = useState('');
  const [savingsPreTax, setSavingsPreTax] = useState(true);
  const [currentYearOnly, setCurrentYearOnly] = useState(true);

  const { data, reload } = useWork();
  const now = useClock(data);
  const earnings = data ? calcEarnings(data.tasks, data.workplaces, currentYearOnly, now) : null;
  const merged = preview && data ? mergeBackup(data, preview) : null;
  const handleExport = async () => {
    setExporting(true);
    try {
      const [tasks, workplaces] = await Promise.all([getTasks(), getWorkplaces()]);
      const wpMap = new Map(workplaces.map((w) => [w.id, w]));
      const zip = new JSZip();
      const exportedAt = Date.now();
      let overview = 'Workplace,Task,Status,Total Time,Sessions\n';
      const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;

      const folders = new Set(['_other', 'backup.json', 'overview.csv']);
      for (const wp of workplaces) {
        const wpFolder = zip.folder(uniqueName(wp.name, folders))!;
        const files = new Set<string>();
        const wpTasks = tasks.filter((t) => t.workplaceId === wp.id);
        for (const task of wpTasks) {
          overview +=
            [
              esc(wp.name),
              esc(task.name),
              task.endedAt != null ? 'Ended' : wp.archived ? 'Archived' : 'Active',
              formatDuration(getElapsedMs(task, exportedAt)),
              task.timeLogs.length,
            ].join(',') + '\n';
          wpFolder.file(uniqueName(task.name, files) + '.csv', buildTaskCsv(task, exportedAt));
        }
      }

      const orphanTasks = tasks.filter((t) => !wpMap.has(t.workplaceId));
      if (orphanTasks.length > 0) {
        const otherFolder = zip.folder('_Other')!;
        const files = new Set<string>();
        for (const task of orphanTasks) {
          overview +=
            [
              esc('Unknown'),
              esc(task.name),
              task.endedAt ? 'Ended' : 'Active',
              formatDuration(getElapsedMs(task, exportedAt)),
              task.timeLogs.length,
            ].join(',') + '\n';
          otherFolder.file(uniqueName(task.name, files) + '.csv', buildTaskCsv(task, exportedAt));
        }
      }

      zip.file('overview.csv', overview);
      zip.file('backup.json', JSON.stringify({ workplaces, tasks }, null, 2));
      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(await zip.generateAsync({ type: 'blob' }));
        const download = document.createElement('a');
        download.href = url;
        download.download = 'time_logs.zip';
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        return;
      }
      const bytes = await zip.generateAsync({ type: 'uint8array' });

      const dir = new Directory(Paths.cache, 'time-work-export');
      if (!dir.exists) dir.create();
      const zipFile = new File(dir, 'time_logs.zip');
      zipFile.create({ overwrite: true });
      await zipFile.write(bytes);

      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(zipFile.uri, {
          mimeType: 'application/zip',
          dialogTitle: 'Export Time Logs',
        });
      } else {
        notice('Exported', `File saved to:\n${zipFile.uri}`);
      }
    } catch (e: any) {
      notice('Export Failed', e.message);
    } finally {
      setExporting(false);
    }
  };

  const handleImport = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/zip',
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;

      const asset = result.assets[0];
      const bytes = asset.file ? await asset.file.arrayBuffer() : await new File(asset.uri).bytes();
      const zip = await JSZip.loadAsync(bytes);
      const backupFile = zip.file('backup.json');
      if (!backupFile) {
        notice('Invalid File', 'This zip does not contain a valid backup.');
        return;
      }

      setPreview(readBackup(await backupFile.async('string')));
    } catch (e: any) {
      notice('Import failed', e.message);
    }
  };
  async function apply(mode: 'merge' | 'replace') {
    if (!preview || importing) return;
    setImporting(true);
    try {
      await restoreBackup(preview, mode);
      await reload();
      setPreview(null);
      notice(
        'Import complete',
        mode === 'merge'
          ? 'Added new records and kept existing tasks.'
          : 'Restored the selected backup.',
      );
    } catch (e: any) {
      notice('Import failed', e.message);
    } finally {
      setImporting(false);
    }
  }
  const taxes = earnings ? estimateTaxes(earnings.annual) : null;
  const taxYears = earnings ? [...earnings.annual.keys()].sort().join(', ') : '';
  const percent = parseFloat(savingsPercent) || 0;
  const base = savingsPreTax || !taxes ? earnings?.totalEarnings : taxes?.netIncome;
  const wipe = () =>
    confirmAction(
      'Delete all data?',
      'This permanently deletes all workplaces, tasks and time logs.',
      'Continue',
      () => {
        confirmAction(
          'Permanently delete everything?',
          'This cannot be undone.',
          'Delete all data',
          async () => {
            await restoreBackup({ workplaces: [], tasks: [] }, 'replace');
            await reload();
            notice('Data deleted', 'All workplaces, tasks and time logs have been deleted.');
          },
        );
      },
    );
  return (
    <Page>
      <Heading
        large
        title="Analysis"
        action={
          <View style={ui.wrap}>
            <Choice
              label={String(new Date(now).getFullYear())}
              selected={currentYearOnly}
              onPress={() => setCurrentYearOnly(true)}
            />
            <Choice
              label="All time"
              selected={!currentYearOnly}
              onPress={() => setCurrentYearOnly(false)}
            />
          </View>
        }
      />
      {earnings && (
        <>
          <Panel style={[ui.inset, { backgroundColor: c.night, gap: s.xs }]}>
            <Copy tone={c.mist} kind="action">
              Total earnings
            </Copy>
            <Copy tone={c.paper} kind="display" adjustsFontSizeToFit numberOfLines={1}>
              {money(earnings.totalEarnings)}
            </Copy>
          </Panel>
          <View style={ui.group}>
            <Heading title="By workplace" />
            {earnings.byWorkplace.length ? (
              <Panel>
                {earnings.byWorkplace.map((wp, i) => (
                  <View key={i}>
                    {i > 0 && <View style={ui.divider} />}
                    <View style={[ui.row, { padding: s.lg }]}>
                      <Dot color={wp.color} />
                      <View style={{ flex: 1 }}>
                        <Copy kind="action">{wp.name}</Copy>
                        <Copy tone={c.slate} kind="note">
                          {wp.hours.toFixed(1)} hrs
                        </Copy>
                      </View>
                      <Copy kind="name" style={{ maxWidth: '50%' }}>
                        {money(wp.earnings)}
                      </Copy>
                    </View>
                  </View>
                ))}
              </Panel>
            ) : (
              <Copy tone={c.slate}>No time logged in this period.</Copy>
            )}
          </View>
          {earnings.totalEarnings > 0 && (
            <>
              <View style={ui.group}>
                <Heading title="Savings calculator" />
                <Panel style={ui.inset}>
                  <Field
                    label="Amount to save (%)"
                    value={savingsPercent}
                    onChangeText={setSavingsPercent}
                    keyboardType="decimal-pad"
                    placeholder="0"
                  />
                  {taxes ? (
                    <View style={ui.wrap}>
                      <Choice
                        label="Pre-tax"
                        selected={savingsPreTax}
                        onPress={() => setSavingsPreTax(true)}
                      />
                      <Choice
                        label="Post-tax"
                        selected={!savingsPreTax}
                        onPress={() => setSavingsPreTax(false)}
                      />
                    </View>
                  ) : (
                    <Copy tone={c.slate}>
                      Pre-tax only. Tax estimates support 2025 and 2026. This period includes an
                      unsupported year.
                    </Copy>
                  )}
                  {percent > 0 && (
                    <Amount label="Savings" value={money(((base ?? 0) * percent) / 100)} strong />
                  )}
                </Panel>
              </View>
              {taxes && (
                <View style={ui.group}>
                  <Heading title={`Estimated taxes (${taxYears})`} />
                  <Copy tone={c.slate}>
                    Alberta employee estimate based on tracked earnings in each calendar year.
                    Actual deductions may differ.
                  </Copy>
                  <Panel style={ui.inset}>
                    <Amount label="Federal tax" value={money(taxes.federal)} />
                    <Amount label="Provincial tax" value={money(taxes.provincial)} />
                    <Amount label="CPP" value={money(taxes.cpp)} />
                    <Amount label="EI" value={money(taxes.ei)} />
                    <View style={ui.divider} />
                    <Amount label="Total tax" value={money(taxes.totalTax)} strong />
                    <Amount label="Estimated net income" value={money(taxes.netIncome)} strong />
                    <Amount
                      label="Effective rate"
                      value={(taxes.effectiveRate * 100).toFixed(1) + '%'}
                    />
                  </Panel>
                </View>
              )}
            </>
          )}
        </>
      )}
      <View style={ui.group}>
        <Heading title="Data" />
        <Panel style={ui.inset}>
          <Button
            label="Export as ZIP"
            icon="download"
            busy={exporting}
            disabled={importing}
            onPress={handleExport}
          />
          <Button
            label="Import from ZIP"
            icon="upload"
            variant="secondary"
            busy={importing}
            disabled={exporting}
            onPress={handleImport}
          />
        </Panel>
        <Button variant="danger" label="Delete all data" icon="trash-2" onPress={wipe} />
      </View>
      {preview && merged && data && (
        <Sheet
          title="Review backup"
          onClose={() => {
            if (!importing) setPreview(null);
          }}
        >
          <Copy>
            This ZIP contains {count(preview.workplaces.length, 'workplace')},{' '}
            {count(preview.tasks.length, 'task')} and{' '}
            {count(
              preview.tasks.reduce((n, t) => n + t.timeLogs.length, 0),
              'session',
            )}
            .
          </Copy>
          <Copy tone={c.slate}>
            Merge adds {count(merged.workplaces.length - data.workplaces.length, 'workplace')} and{' '}
            {count(merged.tasks.length - data.tasks.length, 'task')}. It skips existing tasks and
            their sessions, plus running timers under archived workplaces.
          </Copy>
          <Button label="Merge new records" busy={importing} onPress={() => apply('merge')} />
          <Button
            label="Replace all data"
            variant="danger"
            disabled={importing}
            onPress={() =>
              confirmAction(
                'Replace all data?',
                `This replaces ${count(data.workplaces.length, 'local workplace')} and ${count(data.tasks.length, 'task')}, including all timers. This cannot be undone.`,
                'Replace all data',
                () => apply('replace'),
              )
            }
          />
        </Sheet>
      )}
    </Page>
  );
}

function Amount({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View style={ui.row}>
      <Copy tone={strong ? c.ink : c.slate} kind={strong ? 'action' : 'body'} style={{ flex: 1 }}>
        {label}
      </Copy>
      <Copy
        kind={strong ? 'name' : 'action'}
        style={{ fontVariant: ['tabular-nums'], maxWidth: '55%' }}
      >
        {value}
      </Copy>
    </View>
  );
}
