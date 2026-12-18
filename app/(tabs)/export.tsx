import { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  SafeAreaView,
  ActivityIndicator,
  Alert,
  ScrollView,
  TextInput,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { File, Directory, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import JSZip from 'jszip';
import {
  getTasks,
  getWorkplaces,
  saveWorkplaces,
  saveTasks,
  formatDuration,
  getElapsedMs,
} from '@/store/storage';
import { Task, Workplace } from '@/store/types';
import { Colors } from '@/constants/theme';
import taxConfig from '@/constants/tax-brackets.json';

const colors = Colors.dark;

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function sanitize(name: string): string {
  return name.replace(/[\/\\:*?"<>|]/g, '_');
}

function buildTaskCsv(task: Task): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  let csv = 'Session #,Type,Started,Stopped,Duration\n';
  for (let i = 0; i < task.timeLogs.length; i++) {
    const log = task.timeLogs[i];
    const type = log.manual ? 'Manual' : 'Tracked';
    const started = log.manual ? '' : formatDate(log.startedAt);
    const stopped = log.manual ? '' : (log.stoppedAt ? formatDate(log.stoppedAt) : 'Running');
    const durationMs = (log.stoppedAt ?? Date.now()) - log.startedAt;
    csv += [i + 1, type, esc(started), esc(stopped), formatDuration(durationMs)].join(',') + '\n';
  }
  return csv;
}

function calcBracketTax(income: number, brackets: { min: number; max: number | null; rate: number }[], personalAmount: number): number {
  const taxable = Math.max(0, income - personalAmount);
  let tax = 0;
  for (const b of brackets) {
    const upper = b.max ?? Infinity;
    if (taxable <= b.min) break;
    const amountInBracket = Math.min(taxable, upper) - b.min;
    tax += amountInBracket * b.rate;
  }
  return tax;
}

function estimateTaxes(grossIncome: number) {
  const federal = calcBracketTax(grossIncome, taxConfig.federal.brackets, taxConfig.federal.basicPersonalAmount);
  const provincial = calcBracketTax(grossIncome, taxConfig.provincial.brackets, taxConfig.provincial.basicPersonalAmount);

  const cppPensionable = Math.min(grossIncome, taxConfig.cpp.maxPensionableEarnings);
  const cpp = Math.max(0, cppPensionable - taxConfig.cpp.basicExemption) * taxConfig.cpp.rate;

  const eiInsurable = Math.min(grossIncome, taxConfig.ei.maxInsurableEarnings);
  const ei = eiInsurable * taxConfig.ei.rate;

  const totalTax = federal + provincial + cpp + ei;
  const netIncome = grossIncome - totalTax;
  const effectiveRate = grossIncome > 0 ? totalTax / grossIncome : 0;

  return { federal, provincial, cpp, ei, totalTax, netIncome, effectiveRate };
}

interface EarningsData {
  totalEarnings: number;
  byWorkplace: { name: string; color: string; earnings: number; hours: number }[];
}

function getFilteredElapsedMs(task: Task, yearStart?: number, yearEnd?: number): number {
  let total = 0;
  for (const log of task.timeLogs) {
    const end = log.stoppedAt ?? Date.now();
    if (yearStart != null && yearEnd != null) {
      const clampedStart = Math.max(log.startedAt, yearStart);
      const clampedEnd = Math.min(end, yearEnd);
      if (clampedEnd > clampedStart) total += clampedEnd - clampedStart;
    } else {
      total += end - log.startedAt;
    }
  }
  return total;
}

function calcEarnings(tasks: Task[], workplaces: Workplace[], currentYearOnly: boolean): EarningsData {
  const wpMap = new Map(workplaces.map((w) => [w.id, w]));
  const wpEarnings = new Map<string, { earnings: number; hours: number }>();

  let yearStart: number | undefined;
  let yearEnd: number | undefined;
  if (currentYearOnly) {
    const now = new Date();
    yearStart = new Date(now.getFullYear(), 0, 1).getTime();
    yearEnd = new Date(now.getFullYear() + 1, 0, 1).getTime();
  }

  let totalEarnings = 0;

  for (const task of tasks) {
    const hours = getFilteredElapsedMs(task, yearStart, yearEnd) / 3600000;
    const rate = task.hourlyRate;
    const earned = rate != null ? hours * rate : 0;
    totalEarnings += earned;

    const wpId = task.workplaceId;
    const existing = wpEarnings.get(wpId) ?? { earnings: 0, hours: 0 };
    existing.earnings += earned;
    existing.hours += hours;
    wpEarnings.set(wpId, existing);
  }

  const byWorkplace: EarningsData['byWorkplace'] = [];
  for (const [wpId, data] of wpEarnings) {
    if (data.hours === 0 && data.earnings === 0) continue;
    const wp = wpMap.get(wpId);
    byWorkplace.push({
      name: wp?.name ?? 'Unknown',
      color: wp?.color ?? '#888',
      earnings: data.earnings,
      hours: data.hours,
    });
  }
  byWorkplace.sort((a, b) => b.earnings - a.earnings);

  return { totalEarnings, byWorkplace };
}

export default function AnalysisScreen() {
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [earnings, setEarnings] = useState<EarningsData | null>(null);
  const [savingsPercent, setSavingsPercent] = useState('');
  const [savingsPreTax, setSavingsPreTax] = useState(true);
  const [currentYearOnly, setCurrentYearOnly] = useState(true);

  const loadData = useCallback(async () => {
    const [tasks, workplaces] = await Promise.all([getTasks(), getWorkplaces()]);
    setEarnings(calcEarnings(tasks, workplaces, currentYearOnly));
  }, [currentYearOnly]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const handleExport = async () => {
    setExporting(true);
    try {
      const [tasks, workplaces] = await Promise.all([getTasks(), getWorkplaces()]);
      const wpMap = new Map(workplaces.map((w) => [w.id, w]));
      const zip = new JSZip();
      let overview = 'Workplace,Task,Status,Total Time,Sessions\n';
      const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;

      for (const wp of workplaces) {
        const wpFolder = zip.folder(sanitize(wp.name))!;
        const wpTasks = tasks.filter((t) => t.workplaceId === wp.id);
        for (const task of wpTasks) {
          overview += [esc(wp.name), esc(task.name), task.endedAt ? 'Ended' : 'Active', formatDuration(getElapsedMs(task)), task.timeLogs.length].join(',') + '\n';
          wpFolder.file(sanitize(task.name) + '.csv', buildTaskCsv(task));
        }
      }

      const orphanTasks = tasks.filter((t) => !wpMap.has(t.workplaceId));
      if (orphanTasks.length > 0) {
        const otherFolder = zip.folder('_Other')!;
        for (const task of orphanTasks) {
          overview += [esc('Unknown'), esc(task.name), task.endedAt ? 'Ended' : 'Active', formatDuration(getElapsedMs(task)), task.timeLogs.length].join(',') + '\n';
          otherFolder.file(sanitize(task.name) + '.csv', buildTaskCsv(task));
        }
      }

      zip.file('overview.csv', overview);
      zip.file('backup.json', JSON.stringify({ workplaces, tasks }, null, 2));
      const base64 = await zip.generateAsync({ type: 'base64' });

      const dir = new Directory(Paths.cache, 'time-work-export');
      if (!dir.exists) dir.create();
      const zipFile = new File(dir, 'time_logs.zip');
      zipFile.create({ overwrite: true });
      zipFile.write(base64, { encoding: 'base64' });

      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(zipFile.uri, { mimeType: 'application/zip', dialogTitle: 'Export Time Logs' });
      } else {
        Alert.alert('Exported', `File saved to:\n${zipFile.uri}`);
      }
    } catch (e: any) {
      Alert.alert('Export Failed', e.message);
    } finally {
      setExporting(false);
    }
  };

  const handleImport = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/zip', copyToCacheDirectory: true });
      if (result.canceled) return;

      const source = new File(result.assets[0].uri);
      const base64 = source.text({ encoding: 'base64' });
      const zip = await JSZip.loadAsync(base64, { base64: true });
      const backupFile = zip.file('backup.json');
      if (!backupFile) {
        Alert.alert('Invalid File', 'This zip does not contain a valid backup.');
        return;
      }

      const data = JSON.parse(await backupFile.async('string')) as { workplaces: Workplace[]; tasks: Task[] };
      if (!Array.isArray(data.workplaces) || !Array.isArray(data.tasks)) {
        Alert.alert('Invalid File', 'The backup data is corrupted.');
        return;
      }

      Alert.alert(
        'Replace All Data?',
        `This will replace all current data.\n\n${data.workplaces.length} workplace(s) and ${data.tasks.length} task(s) will be restored.\n\nThis cannot be undone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Replace Data',
            style: 'destructive',
            onPress: async () => {
              setImporting(true);
              try {
                await saveWorkplaces(data.workplaces);
                await saveTasks(data.tasks);
                await loadData();
                Alert.alert('Import Complete', `Restored ${data.workplaces.length} workplace(s) and ${data.tasks.length} task(s).`);
              } catch (e: any) {
                Alert.alert('Import Failed', e.message);
              } finally {
                setImporting(false);
              }
            },
          },
        ]
      );
    } catch (e: any) {
      Alert.alert('Import Failed', e.message);
    }
  };

  const taxes = earnings ? estimateTaxes(earnings.totalEarnings) : null;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.title, { color: colors.text }]}>Analysis</Text>

        <View style={styles.periodToggleRow}>
          <Pressable
            style={[styles.periodToggle, currentYearOnly && styles.periodToggleActive]}
            onPress={() => setCurrentYearOnly(true)}
          >
            <Text style={[styles.periodToggleText, currentYearOnly && styles.periodToggleTextActive]}>
              {new Date().getFullYear()}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.periodToggle, !currentYearOnly && styles.periodToggleActive]}
            onPress={() => setCurrentYearOnly(false)}
          >
            <Text style={[styles.periodToggleText, !currentYearOnly && styles.periodToggleTextActive]}>All Time</Text>
          </Pressable>
        </View>

        {earnings && (
          <>
            <View style={styles.card}>
              <Text style={[styles.cardLabel, { color: colors.icon }]}>Total Earnings</Text>
              <Text style={[styles.cardValue, { color: '#2ecc71' }]}>${earnings.totalEarnings.toFixed(2)}</Text>
            </View>

            <Text style={[styles.sectionTitle, { color: colors.text }]}>By Workplace</Text>
            {earnings.byWorkplace.map((wp) => (
              <View key={wp.name} style={[styles.wpRow, { borderLeftColor: wp.color }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.wpName, { color: colors.text }]}>{wp.name}</Text>
                  <Text style={[styles.wpDetail, { color: colors.icon }]}>{wp.hours.toFixed(1)} hrs</Text>
                </View>
                <Text style={[styles.wpEarnings, { color: wp.earnings > 0 ? '#2ecc71' : colors.icon }]}>
                  ${wp.earnings.toFixed(2)}
                </Text>
              </View>
            ))}
            {earnings.byWorkplace.length === 0 && (
              <Text style={[styles.emptyNote, { color: colors.icon }]}>No data yet.</Text>
            )}

            {earnings.totalEarnings > 0 && (
              <>
                <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 24 }]}>Savings Calculator</Text>
                <View style={styles.taxTable}>
                  <View style={styles.savingsInputRow}>
                    <Text style={[styles.taxLabel, { color: colors.text }]}>Save</Text>
                    <TextInput
                      style={[styles.savingsInput, { color: colors.text, borderColor: colors.icon }]}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      placeholderTextColor={colors.icon}
                      value={savingsPercent}
                      onChangeText={setSavingsPercent}
                    />
                    <Text style={[styles.taxLabel, { color: colors.text }]}>%</Text>
                  </View>
                  <View style={styles.savingsToggleRow}>
                    <Pressable
                      style={[styles.savingsToggle, savingsPreTax && styles.savingsToggleActive]}
                      onPress={() => setSavingsPreTax(true)}
                    >
                      <Text style={[styles.savingsToggleText, savingsPreTax && styles.savingsToggleTextActive]}>Pre-Tax</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.savingsToggle, !savingsPreTax && styles.savingsToggleActive]}
                      onPress={() => setSavingsPreTax(false)}
                    >
                      <Text style={[styles.savingsToggleText, !savingsPreTax && styles.savingsToggleTextActive]}>Post-Tax</Text>
                    </Pressable>
                  </View>
                  {(() => {
                    const pct = parseFloat(savingsPercent) || 0;
                    if (pct <= 0) return null;
                    const base = savingsPreTax ? earnings.totalEarnings : (taxes ? taxes.netIncome : earnings.totalEarnings);
                    const saved = base * (pct / 100);
                    return (
                      <View style={[styles.taxRow, { borderTopWidth: 1, borderTopColor: '#333', marginTop: 10, paddingTop: 10 }]}>
                        <Text style={[styles.taxLabel, { color: colors.text, fontWeight: '700' }]}>
                          You should save
                        </Text>
                        <Text style={[styles.taxAmount, { color: '#3498db', fontWeight: '700', fontSize: 16 }]}>
                          ${saved.toFixed(2)}
                        </Text>
                      </View>
                    );
                  })()}
                </View>
              </>
            )}

            {taxes && earnings.totalEarnings > 0 && (
              <>
                <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 24 }]}>
                  Estimated Taxes ({taxConfig.year})
                </Text>
                <Text style={[styles.taxNote, { color: colors.icon }]}>{taxConfig.location}</Text>

                <View style={styles.taxTable}>
                  <View style={styles.taxRow}>
                    <Text style={[styles.taxLabel, { color: colors.icon }]}>Federal Tax</Text>
                    <Text style={[styles.taxAmount, { color: '#e74c3c' }]}>${taxes.federal.toFixed(2)}</Text>
                  </View>
                  <View style={styles.taxRow}>
                    <Text style={[styles.taxLabel, { color: colors.icon }]}>Provincial Tax</Text>
                    <Text style={[styles.taxAmount, { color: '#e74c3c' }]}>${taxes.provincial.toFixed(2)}</Text>
                  </View>
                  <View style={styles.taxRow}>
                    <Text style={[styles.taxLabel, { color: colors.icon }]}>CPP</Text>
                    <Text style={[styles.taxAmount, { color: '#e74c3c' }]}>${taxes.cpp.toFixed(2)}</Text>
                  </View>
                  <View style={styles.taxRow}>
                    <Text style={[styles.taxLabel, { color: colors.icon }]}>EI</Text>
                    <Text style={[styles.taxAmount, { color: '#e74c3c' }]}>${taxes.ei.toFixed(2)}</Text>
                  </View>
                  <View style={[styles.taxRow, styles.taxTotalRow]}>
                    <Text style={[styles.taxLabel, { color: colors.text, fontWeight: '700' }]}>Total Tax</Text>
                    <Text style={[styles.taxAmount, { color: '#e74c3c', fontWeight: '700' }]}>${taxes.totalTax.toFixed(2)}</Text>
                  </View>
                  <View style={styles.taxRow}>
                    <Text style={[styles.taxLabel, { color: colors.text, fontWeight: '700' }]}>Est. Net Income</Text>
                    <Text style={[styles.taxAmount, { color: '#2ecc71', fontWeight: '700' }]}>${taxes.netIncome.toFixed(2)}</Text>
                  </View>
                  <View style={styles.taxRow}>
                    <Text style={[styles.taxLabel, { color: colors.icon }]}>Effective Rate</Text>
                    <Text style={[styles.taxAmount, { color: colors.icon }]}>{(taxes.effectiveRate * 100).toFixed(1)}%</Text>
                  </View>
                </View>
              </>
            )}
          </>
        )}

        <Text style={[styles.sectionTitle, { color: colors.text, marginTop: 28 }]}>Data</Text>

        <View style={styles.buttons}>
          <Pressable
            style={[styles.btn, { backgroundColor: '#3498db' }]}
            onPress={handleExport}
            disabled={exporting || importing}
          >
            {exporting ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Export as ZIP</Text>}
          </Pressable>

          <Pressable
            style={[styles.btn, { backgroundColor: '#e67e22' }]}
            onPress={handleImport}
            disabled={exporting || importing}
          >
            {importing ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Import from ZIP</Text>}
          </Pressable>
        </View>

        <Text style={[styles.sectionTitle, { color: '#e74c3c', marginTop: 20 }]}>Danger Zone</Text>
        <Pressable
          style={[styles.btn, { backgroundColor: '#e74c3c' }]}
          onPress={() => {
            Alert.alert(
              'Wipe All Data',
              'This will permanently delete all workplaces, tasks, and time logs. This cannot be undone.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Wipe Everything',
                  style: 'destructive',
                  onPress: () => {
                    Alert.alert('Are you really sure?', 'All data will be lost forever.', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Yes, Wipe All',
                        style: 'destructive',
                        onPress: async () => {
                          await saveWorkplaces([]);
                          await saveTasks([]);
                          await loadData();
                          Alert.alert('Done', 'All data has been wiped.');
                        },
                      },
                    ]);
                  },
                },
              ]
            );
          }}
        >
          <Text style={styles.btnText}>Wipe All Data</Text>
        </Pressable>
        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20 },
  title: { fontSize: 28, fontWeight: '700', paddingTop: 54, marginBottom: 16 },
  card: { backgroundColor: '#1e2022', borderRadius: 12, padding: 20, alignItems: 'center', marginBottom: 20 },
  cardLabel: { fontSize: 14, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 },
  cardValue: { fontSize: 36, fontWeight: '200', fontVariant: ['tabular-nums'] },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 10 },
  wpRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1e2022', borderLeftWidth: 4, borderRadius: 8, padding: 14, marginBottom: 8 },
  wpName: { fontSize: 15, fontWeight: '600' },
  wpDetail: { fontSize: 12, marginTop: 2 },
  wpEarnings: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  emptyNote: { fontSize: 14, textAlign: 'center', padding: 16 },
  taxNote: { fontSize: 12, marginBottom: 10 },
  taxTable: { backgroundColor: '#1e2022', borderRadius: 10, padding: 14, marginBottom: 8 },
  taxRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
  taxTotalRow: { borderTopWidth: 1, borderTopColor: '#333', marginTop: 4, paddingTop: 10 },
  taxLabel: { fontSize: 14 },
  taxAmount: { fontSize: 14, fontVariant: ['tabular-nums'] },
  periodToggleRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  periodToggle: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: '#2a2d2f' },
  periodToggleActive: { backgroundColor: '#3498db' },
  periodToggleText: { color: '#888', fontWeight: '600', fontSize: 15 },
  periodToggleTextActive: { color: '#fff' },
  savingsInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  savingsInput: { borderWidth: 1, borderRadius: 6, padding: 8, fontSize: 16, width: 60, textAlign: 'center' },
  savingsToggleRow: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  savingsToggle: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: '#2a2d2f' },
  savingsToggleActive: { backgroundColor: '#3498db' },
  savingsToggleText: { color: '#888', fontWeight: '600', fontSize: 14 },
  savingsToggleTextActive: { color: '#fff' },
  buttons: { gap: 12, marginTop: 8, marginBottom: 40 },
  btn: { paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 18, fontWeight: '700' },
});
