import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  Alert,
  TextInput,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Task, Workplace } from '@/store/types';
import {
  getTasks,
  getWorkplaces,
  toggleTimer,
  endTask,
  addManualSession,
  updateTaskRate,
  deleteSession,
  isRunning,
  getElapsedMs,
  formatDuration,
} from '@/store/storage';
import { Colors } from '@/constants/theme';

const colors = Colors.dark;

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function formatSessionDuration(startedAt: number, stoppedAt: number | null): string {
  const ms = (stoppedAt ?? Date.now()) - startedAt;
  return formatDuration(ms);
}

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [task, setTask] = useState<Task | null>(null);
  const [workplace, setWorkplace] = useState<Workplace | null>(null);
  const [tick, setTick] = useState(0);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualHours, setManualHours] = useState('');
  const [manualMinutes, setManualMinutes] = useState('');
  const [editingRate, setEditingRate] = useState(false);
  const [rateInput, setRateInput] = useState('');
  const router = useRouter();

  const loadData = useCallback(async () => {
    const tasks = await getTasks();
    const found = tasks.find((t) => t.id === id) ?? null;
    setTask(found);
    if (found) {
      const wps = await getWorkplaces();
      setWorkplace(wps.find((w) => w.id === found.workplaceId) ?? null);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  const handleToggle = async () => {
    if (!task) return;
    await toggleTimer(task.id);
    await loadData();
  };

  const handleEnd = () => {
    Alert.alert(
      'End Task',
      'Are you sure you want to end this task? This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'End Task',
          style: 'destructive',
          onPress: async () => {
            await endTask(id!);
            router.back();
          },
        },
      ]
    );
  };

  const handleAddManual = async () => {
    const h = parseInt(manualHours || '0', 10);
    const m = parseInt(manualMinutes || '0', 10);
    if (h === 0 && m === 0) return;
    await addManualSession(id!, h, m);
    setManualHours('');
    setManualMinutes('');
    setShowManualForm(false);
    await loadData();
  };

  const handleDeleteSession = (sessionIndex: number) => {
    Alert.alert(
      'Delete Session',
      `Delete session ${sessionIndex + 1}? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteSession(id!, sessionIndex);
            await loadData();
          },
        },
      ]
    );
  };

  const handleStartEditRate = () => {
    setRateInput(task?.hourlyRate != null ? task.hourlyRate.toString() : '');
    setEditingRate(true);
  };

  const handleSaveRate = async () => {
    const val = rateInput.trim() ? parseFloat(rateInput) : null;
    await updateTaskRate(id!, Number.isFinite(val) ? val : null);
    setEditingRate(false);
    await loadData();
  };

  if (!task) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ color: colors.text }}>Loading...</Text>
      </View>
    );
  }

  const running = isRunning(task);
  const elapsed = getElapsedMs(task);
  const wpColor = workplace?.color ?? '#888';
  const ended = task.endedAt !== null;
  const elapsedHours = elapsed / 3600000;
  const earnings = task.hourlyRate != null ? elapsedHours * task.hourlyRate : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.topSection}>
        <View style={[styles.wpBadge, { backgroundColor: wpColor + '22' }]}>
          <Text style={[styles.wpBadgeText, { color: wpColor }]}>
            {workplace?.name ?? 'Unknown'}
          </Text>
        </View>
        <Text style={[styles.taskName, { color: colors.text }]}>{task.name}</Text>
        <Text style={[styles.totalTime, { color: running ? wpColor : colors.text }]}>
          {formatDuration(elapsed)}
        </Text>

        <Pressable style={styles.rateRow} onPress={handleStartEditRate}>
          {editingRate ? (
            <View style={styles.rateEditRow}>
              <Text style={[styles.rateDollar, { color: colors.text }]}>$</Text>
              <TextInput
                style={[styles.rateInput, { color: colors.text, borderColor: colors.icon }]}
                keyboardType="decimal-pad"
                value={rateInput}
                onChangeText={setRateInput}
                placeholder="0"
                placeholderTextColor={colors.icon}
                autoFocus
              />
              <Text style={[styles.rateUnit, { color: colors.icon }]}>/hr</Text>
              <Pressable style={[styles.rateSaveBtn, { backgroundColor: wpColor }]} onPress={handleSaveRate}>
                <Text style={styles.rateSaveBtnText}>Save</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={[styles.rateDisplay, { color: colors.icon }]}>
              {task.hourlyRate != null ? `$${task.hourlyRate}/hr` : 'No rate set'}{earnings != null ? ` — $${earnings.toFixed(2)} earned` : ''}  ✎
            </Text>
          )}
        </Pressable>

        {!ended && (
          <View style={styles.actions}>
            <Pressable
              style={[styles.toggleBtn, { backgroundColor: running ? '#e74c3c' : '#2ecc71' }]}
              onPress={handleToggle}
            >
              <Text style={styles.toggleBtnText}>{running ? 'PAUSE' : 'RESUME'}</Text>
            </Pressable>
            <Pressable
              style={[styles.manualBtn, { borderColor: wpColor }]}
              onPress={() => setShowManualForm(!showManualForm)}
            >
              <Text style={[styles.manualBtnText, { color: wpColor }]}>
                {showManualForm ? 'Cancel' : '+ Add Manual Session'}
              </Text>
            </Pressable>
            <Pressable style={[styles.endBtn, { borderColor: '#e74c3c' }]} onPress={handleEnd}>
              <Text style={[styles.endBtnText, { color: '#e74c3c' }]}>End Task</Text>
            </Pressable>
          </View>
        )}

        {showManualForm && !ended && (
          <View style={styles.manualForm}>
            <Text style={[styles.manualLabel, { color: colors.text }]}>Enter time to add:</Text>
            <View style={styles.manualInputRow}>
              <TextInput
                style={[styles.manualInput, { color: colors.text, borderColor: colors.icon }]}
                placeholder="0"
                placeholderTextColor={colors.icon}
                keyboardType="numeric"
                value={manualHours}
                onChangeText={setManualHours}
              />
              <Text style={[styles.manualUnit, { color: colors.icon }]}>hrs</Text>
              <TextInput
                style={[styles.manualInput, { color: colors.text, borderColor: colors.icon }]}
                placeholder="0"
                placeholderTextColor={colors.icon}
                keyboardType="numeric"
                value={manualMinutes}
                onChangeText={setManualMinutes}
              />
              <Text style={[styles.manualUnit, { color: colors.icon }]}>min</Text>
            </View>
            <Pressable style={[styles.manualSubmit, { backgroundColor: wpColor }]} onPress={handleAddManual}>
              <Text style={styles.manualSubmitText}>Add Session</Text>
            </Pressable>
          </View>
        )}

        {ended && (
          <View style={[styles.endedBanner, { backgroundColor: '#e74c3c22' }]}>
            <Text style={{ color: '#e74c3c', fontWeight: '600' }}>
              Task ended on {formatDate(task.endedAt!)}
            </Text>
          </View>
        )}
      </View>

      <Text style={[styles.sectionTitle, { color: colors.text }]}>
        Time Log ({task.timeLogs.length} session{task.timeLogs.length !== 1 ? 's' : ''})
      </Text>

      <FlatList
        data={[...task.timeLogs].reverse()}
        keyExtractor={(_, i) => i.toString()}
        contentContainerStyle={styles.logList}
        extraData={tick}
        renderItem={({ item, index }) => {
          const realIndex = task.timeLogs.length - 1 - index;
          const sessionNum = task.timeLogs.length - index;
          const sessionRunning = item.stoppedAt === null;
          const isManual = item.manual === true;
          return (
            <View style={[styles.logCard, { backgroundColor: '#1e2022' }]}>
              <View style={styles.logHeader}>
                <Text style={[styles.logSession, { color: colors.icon }]}>
                  Session {sessionNum}{isManual ? ' (Manual)' : ''}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text style={[styles.logDuration, { color: sessionRunning ? wpColor : colors.text }]}>
                    {formatSessionDuration(item.startedAt, item.stoppedAt)}
                  </Text>
                  {!sessionRunning && (
                    <Pressable onPress={() => handleDeleteSession(realIndex)}>
                      <Text style={{ color: '#e74c3c', fontSize: 13, fontWeight: '600' }}>Delete</Text>
                    </Pressable>
                  )}
                </View>
              </View>
              {isManual ? (
                <Text style={[styles.logTime, { color: colors.icon }]}>
                  Added on {formatDate(item.stoppedAt!)}
                </Text>
              ) : (
                <>
                  <Text style={[styles.logTime, { color: colors.icon }]}>
                    Started: {formatDate(item.startedAt)}
                  </Text>
                  <Text style={[styles.logTime, { color: colors.icon }]}>
                    Stopped: {item.stoppedAt ? formatDate(item.stoppedAt) : 'Running...'}
                  </Text>
                </>
              )}
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topSection: { padding: 20, alignItems: 'center' },
  wpBadge: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 10, marginBottom: 8 },
  wpBadgeText: { fontSize: 13, fontWeight: '600' },
  taskName: { fontSize: 22, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  totalTime: { fontSize: 52, fontWeight: '200', fontVariant: ['tabular-nums'], marginBottom: 8 },
  rateRow: { marginBottom: 16 },
  rateDisplay: { fontSize: 15 },
  rateEditRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rateDollar: { fontSize: 18, fontWeight: '600' },
  rateInput: { borderWidth: 1, borderRadius: 6, padding: 8, fontSize: 16, width: 70, textAlign: 'center' },
  rateUnit: { fontSize: 15, marginRight: 8 },
  rateSaveBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6 },
  rateSaveBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  actions: { width: '100%', gap: 10 },
  toggleBtn: { paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  toggleBtnText: { color: '#fff', fontSize: 20, fontWeight: '700', letterSpacing: 1 },
  manualBtn: { paddingVertical: 14, borderRadius: 12, alignItems: 'center', borderWidth: 2 },
  manualBtnText: { fontSize: 16, fontWeight: '600' },
  endBtn: { paddingVertical: 14, borderRadius: 12, alignItems: 'center', borderWidth: 2 },
  endBtnText: { fontSize: 16, fontWeight: '600' },
  manualForm: { width: '100%', marginTop: 12, backgroundColor: '#1e2022', borderRadius: 12, padding: 16 },
  manualLabel: { fontSize: 15, fontWeight: '600', marginBottom: 10 },
  manualInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  manualInput: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 18, width: 60, textAlign: 'center' },
  manualUnit: { fontSize: 15 },
  manualSubmit: { paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
  manualSubmitText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  endedBanner: { paddingVertical: 10, paddingHorizontal: 20, borderRadius: 10, marginTop: 8 },
  sectionTitle: { fontSize: 18, fontWeight: '600', paddingHorizontal: 20, marginBottom: 8 },
  logList: { padding: 16, gap: 10 },
  logCard: { borderRadius: 10, padding: 14 },
  logHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  logSession: { fontSize: 13, fontWeight: '600' },
  logDuration: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  logTime: { fontSize: 13, marginBottom: 2 },
});
