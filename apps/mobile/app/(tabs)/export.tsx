import AsyncStorage from '@react-native-async-storage/async-storage';
import { useProvince, useMode } from '@/components/work/sync';
import { regions, provinceOptions, type Province } from '@timework/core/profile';
import { useEffect, useState } from 'react';
import { View, Platform, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Button,
  Copy,
  Dot,
  Heading,
  Page,
  Panel,
  Options,
  Segmented,
  Sheet,
  money,
  confirmAction,
  notice,
  ui,
} from '@/components/work/ui';
import { color as c, space as s } from '@/constants/theme';
import { useWork, useClock } from '@/hooks/use-work';
import { File, Directory, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import JSZip from 'jszip';
import { getTasks, getWorkplaces, restoreBackup } from '@/store/storage';
import { countHoursEntries, hoursLabel } from '@timework/core/hours';
import { countExtraPay } from '@timework/core/extra';
import { exportFiles } from '@timework/core/export';
import { taxWithTakeHome } from '@timework/core/taxes';
import { AccountPanel } from '@/components/work/account';
import { calcEarnings } from '@timework/core/earnings';
import { type Backup, readBackup, mergeBackup } from '@timework/core/backup';

function count(n: number, noun: string, plural = noun + 's') {
  return n + ' ' + (n === 1 ? noun : plural);
}

export default function AnalysisScreen() {
  const router = useRouter();
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Backup | null>(null);
  const [currentYearOnly, setCurrentYearOnly] = useState(true);

  const { data, reload } = useWork();
  const now = useClock(data);
  const earnings = data ? calcEarnings(data.tasks, data.workplaces, currentYearOnly, now) : null;
  const merged = preview && data ? mergeBackup(data, preview) : null;
  const handleExport = async () => {
    setExporting(true);
    try {
      const [tasks, workplaces] = await Promise.all([getTasks(), getWorkplaces()]);
      const zip = new JSZip();
      for (const [path, contents] of exportFiles({ workplaces, tasks }, Date.now()))
        zip.file(path, contents);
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
          ? 'Added new records and kept existing shifts and tasks.'
          : 'Restored the selected backup.',
      );
    } catch (e: any) {
      notice('Import failed', e.message);
    } finally {
      setImporting(false);
    }
  }
  const mode = useMode();
  const profileProvince = useProvince();
  const [localProvince, setLocalProvince] = useState<Province>('AB');
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    if (mode.kind !== 'local') return;
    let active = true;
    void AsyncStorage.getItem('local-province')
      .then((code) => {
        if (active && code && Object.hasOwn(regions, code)) setLocalProvince(code as Province);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode.kind]);
  const province = mode.kind === 'local' ? localProvince : profileProvince;
  // The full estimate, including what likely came off take-home pay.
  const taxes = earnings && province ? taxWithTakeHome(earnings.annual, earnings, province) : null;
  const taxYears = earnings ? [...earnings.annual.keys()].sort().join(', ') : '';
  const takeHome = earnings
    ? [...(earnings.takeHome?.values() ?? [])].reduce((a, b) => a + b, 0)
    : 0;
  return (
    <Page>
      <Heading
        large
        title="Analysis"
        action={
          <View style={{ minWidth: 200 }}>
            <Segmented
              label="Period"
              value={currentYearOnly ? 'year' : 'all'}
              onChange={(v) => setCurrentYearOnly(v === 'year')}
              options={[
                { value: 'year', label: String(new Date(now).getFullYear()) },
                { value: 'all', label: 'All time' },
              ]}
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
            {earnings.totalExtra > 0 && (
              <Copy tone={c.mist} kind="note">
                Includes {money(earnings.totalExtra)} in tips and extra pay
              </Copy>
            )}
          </Panel>
          <View style={ui.group}>
            <Heading title="By workplace" />
            {earnings.byWorkplace.length ? (
              <Panel>
                {earnings.byWorkplace.map((wp, i) => (
                  <View key={wp.id ?? i}>
                    {i > 0 && <View style={ui.divider} />}
                    <Pressable
                      accessibilityRole={wp.id ? 'button' : undefined}
                      disabled={!wp.id}
                      onPress={() => router.push(`/workplace/${wp.id}`)}
                      style={({ pressed }) => [
                        ui.row,
                        { padding: s.lg, opacity: pressed ? 0.65 : 1 },
                      ]}
                    >
                      <Dot color={wp.color} />
                      <View style={{ flex: 1 }}>
                        <Copy kind="action">{wp.name}</Copy>
                        <Copy tone={c.slate} kind="note">
                          {[
                            wp.hours > 0 && hoursLabel(wp.hours),
                            wp.extra > 0 && money(wp.extra) + ' tips and extra',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Copy>
                      </View>
                      <Copy kind="name" style={{ maxWidth: '50%' }}>
                        {money(wp.earnings)}
                      </Copy>
                    </Pressable>
                  </View>
                ))}
              </Panel>
            ) : (
              <Copy tone={c.slate}>No hours or pay recorded in this period.</Copy>
            )}
          </View>
          {earnings.totalEarnings > 0 && taxes && province && (
            <View style={ui.group}>
              <Heading title={`Estimated taxes (${taxYears})`} />
              <Copy tone={c.slate}>
                {regions[province]} · Annual estimate with basic credits for a single filer. The
                same residence applies to all years. Self-employment income is treated as net
                profit.
                {province === 'QC'
                  ? ' Tips are assumed to be declared in a regulated establishment.'
                  : ''}
                {taxes.borrowed
                  .map((b) => ` ${b.year} uses ${b.rates} rates until its tax tables are added.`)
                  .join('')}
              </Copy>
              <Panel style={ui.inset}>
                <Amount label="Federal tax" value={money(taxes.federal)} />
                <Amount label={regions[province] + ' tax'} value={money(taxes.provincial)} />
                <Amount
                  label={province === 'QC' ? 'QPP' : 'CPP'}
                  value={money(taxes.cpp + taxes.qpp)}
                />
                {province === 'QC' && <Amount label="QPIP" value={money(taxes.qpip)} />}
                <Amount label="EI" value={money(taxes.ei)} />
                <View style={ui.divider} />
                <Amount label="Total tax" value={money(taxes.totalTax)} strong />
                {taxes.takenOff > 0 && (
                  <Amount
                    label="Likely taken off take-home pay"
                    value={'≈ ' + money(taxes.takenOff)}
                  />
                )}
                <Amount
                  label="Estimated tax owed"
                  value={money(taxes.owed)}
                  strong
                  tone={c.danger}
                />
                <View style={ui.divider} />
                <Amount label="Take-home" value={money(taxes.netIncome)} strong />
                <Amount
                  label={takeHome > 0 ? 'Effective rate, of pay before tax' : 'Effective rate'}
                  value={(taxes.effectiveRate * 100).toFixed(1) + '%'}
                />
              </Panel>
              <Copy tone={c.slate}>
                Tax owed is for pay recorded before tax.
                {takeHome > 0
                  ? ` ${money(takeHome)} is take-home pay, recorded after tax. The total includes about ${money(taxes.takenOff)} likely taken off it before it reached you, worked out the way payroll withholds. Your pay stubs or T4 show what was actually taken off. If it was much less, you’ll owe more when you file.`
                  : ''}
              </Copy>
            </View>
          )}
        </>
      )}
      <View style={ui.group}>
        <Heading title="Account and data" />
        {mode.kind === 'local' && (
          <Button
            label={'Tax residence · ' + regions[localProvince]}
            variant="secondary"
            onPress={() => setChoosing(true)}
          />
        )}
        {choosing && (
          <Sheet title="Tax residence" onClose={() => setChoosing(false)}>
            <Options
              value={localProvince}
              options={provinceOptions}
              onChange={async (p) => {
                try {
                  await AsyncStorage.setItem('local-province', p);
                  setLocalProvince(p);
                  setChoosing(false);
                } catch {
                  notice('Save failed', 'Could not save the province on this device.');
                }
              }}
            />
          </Sheet>
        )}
        <AccountPanel />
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
            {count(countHoursEntries(preview.workplaces), 'hours entry', 'hours entries')},{' '}
            {count(countExtraPay(preview.workplaces), 'pay entry', 'pay entries')} and{' '}
            {count(preview.tasks.length, 'shift or task history', 'shift and task histories')} with{' '}
            {count(
              preview.tasks.reduce((n, t) => n + t.timeLogs.length, 0),
              'clocked session',
            )}
            .
          </Copy>
          <Copy tone={c.slate}>
            Merge adds {count(merged.workplaces.length - data.workplaces.length, 'workplace')},{' '}
            {count(
              countHoursEntries(merged.workplaces) - countHoursEntries(data.workplaces),
              'hours entry',
              'hours entries',
            )}
            ,{' '}
            {count(
              countExtraPay(merged.workplaces) - countExtraPay(data.workplaces),
              'pay entry',
              'pay entries',
            )}{' '}
            and{' '}
            {count(
              merged.tasks.length - data.tasks.length,
              'shift or task history',
              'shift and task histories',
            )}
            . It keeps local hours for overlapping dates. It skips shifts and tasks you already
            have, and any that are clocked in under archived workplaces.
          </Copy>
          <Button label="Merge new records" busy={importing} onPress={() => apply('merge')} />
          <Button
            label="Replace all data"
            variant="danger"
            disabled={importing}
            onPress={() =>
              confirmAction(
                'Replace all data?',
                `This replaces ${count(data.workplaces.length, 'local workplace')} and ${count(data.tasks.length, 'shift or task history', 'shift and task histories')}, including their logged hours and sessions. This cannot be undone.`,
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
  tone,
}: {
  label: string;
  value: string;
  strong?: boolean;
  /** Colours both the label and the value, like red for tax owed. */
  tone?: string;
}) {
  return (
    <View style={ui.row}>
      <Copy
        tone={tone ?? (strong ? c.ink : c.slate)}
        kind={strong ? 'action' : 'body'}
        style={{ flex: 1 }}
      >
        {label}
      </Copy>
      <Copy
        tone={tone}
        kind={strong ? 'name' : 'action'}
        style={{ fontVariant: ['tabular-nums'], maxWidth: '55%' }}
      >
        {value}
      </Copy>
    </View>
  );
}
