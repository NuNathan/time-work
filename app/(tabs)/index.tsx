import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  SafeAreaView,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Task, Workplace } from '@/store/types';
import {
  getTasks,
  getWorkplaces,
  addTask,
  toggleTimer,
  isRunning,
  getElapsedMs,
  formatDuration,
} from '@/store/storage';
import { Colors } from '@/constants/theme';

const colors = Colors.dark;

export default function TimersScreen() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [workplaces, setWorkplaces] = useState<Workplace[]>([]);
  const [tick, setTick] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [taskName, setTaskName] = useState('');
  const [selectedWp, setSelectedWp] = useState<string | null>(null);
  const [taskRate, setTaskRate] = useState('');
  const router = useRouter();

  const loadData = useCallback(async () => {
    const [t, w] = await Promise.all([getTasks(), getWorkplaces()]);
    setTasks(t.filter((task) => task.endedAt === null));
    setWorkplaces(w);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  const handleToggle = async (taskId: string) => {
    await toggleTimer(taskId);
    await loadData();
  };

  const handleCreate = async () => {
    const trimmed = taskName.trim();
    if (!trimmed || !selectedWp) return;
    const rate = taskRate.trim() ? parseFloat(taskRate) : null;
    await addTask(selectedWp, trimmed, Number.isFinite(rate) ? rate : null);
    setTaskName('');
    setTaskRate('');
    setSelectedWp(null);
    setShowForm(false);
    await loadData();
  };

  const closeForm = () => {
    setShowForm(false);
    setTaskName('');
    setTaskRate('');
    setSelectedWp(null);
  };

  const selectWorkplace = (wpId: string) => {
    setSelectedWp(wpId);
    const wp = workplaces.find((w) => w.id === wpId);
    setTaskRate(wp?.hourlyRate != null ? wp.hourlyRate.toString() : '');
  };

  const openForm = () => {
    if (workplaces.length === 0) {
      Alert.alert('No Workplaces', 'Create a workplace first in the Workplaces tab.');
      return;
    }
    selectWorkplace(workplaces[0].id);
    setShowForm(true);
  };

  const getWorkplaceName = (wpId: string) =>
    workplaces.find((w) => w.id === wpId)?.name ?? 'Unknown';

  const getWorkplaceColor = (wpId: string) =>
    workplaces.find((w) => w.id === wpId)?.color ?? '#888';

  const renderTask = ({ item }: { item: Task }) => {
    const running = isRunning(item);
    const elapsed = getElapsedMs(item);
    const wpColor = getWorkplaceColor(item.workplaceId);

    return (
      <Pressable
        style={[styles.taskCard, { borderLeftColor: wpColor, backgroundColor: '#1e2022' }]}
        onPress={() => router.push(`/task/${item.id}`)}
      >
        <View style={styles.taskHeader}>
          <View style={[styles.wpBadge, { backgroundColor: wpColor + '22' }]}>
            <Text style={[styles.wpBadgeText, { color: wpColor }]}>
              {getWorkplaceName(item.workplaceId)}
            </Text>
          </View>
        </View>
        <Text style={[styles.taskName, { color: colors.text }]}>{item.name}</Text>
        <Text style={[styles.timer, { color: running ? wpColor : colors.text }]}>
          {formatDuration(elapsed)}
        </Text>
        <Pressable
          style={[styles.toggleBtn, { backgroundColor: running ? '#e74c3c' : '#2ecc71' }]}
          onPress={() => handleToggle(item.id)}
        >
          <Text style={styles.toggleBtnText}>{running ? 'PAUSE' : 'RESUME'}</Text>
        </Pressable>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <Text style={[styles.title, { color: colors.text }]}>Active Timers</Text>
      <FlatList
        data={tasks}
        keyExtractor={(item) => item.id}
        renderItem={renderTask}
        contentContainerStyle={tasks.length === 0 ? styles.listEmpty : styles.list}
        extraData={tick}
        ListEmptyComponent={
          <Text style={[styles.emptyText, { color: colors.icon }]}>
            No active tasks yet.
          </Text>
        }
        ListFooterComponent={
          <View style={styles.footerContainer}>
            <Pressable style={styles.addBtn} onPress={openForm}>
              <Text style={styles.addBtnText}>+</Text>
            </Pressable>
          </View>
        }
      />

      <Modal visible={showForm} transparent animationType="fade" onRequestClose={closeForm}>
        <Pressable style={styles.overlay} onPress={closeForm}>
          <Pressable style={styles.modal} onPress={() => {}}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>New Task</Text>

            <Text style={[styles.modalLabel, { color: colors.icon }]}>Workplace</Text>
            <View style={styles.wpPicker}>
              {workplaces.map((wp) => (
                <Pressable
                  key={wp.id}
                  style={[
                    styles.wpOption,
                    { borderColor: wp.color },
                    selectedWp === wp.id && { backgroundColor: wp.color },
                  ]}
                  onPress={() => selectWorkplace(wp.id)}
                >
                  <Text style={[
                    styles.wpOptionText,
                    { color: selectedWp === wp.id ? '#000' : wp.color },
                  ]}>
                    {wp.name}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={[styles.modalLabel, { color: colors.icon }]}>Task Name</Text>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
              placeholder="Enter task name"
              placeholderTextColor={colors.icon}
              value={taskName}
              onChangeText={setTaskName}
              autoFocus
            />

            <Text style={[styles.modalLabel, { color: colors.icon }]}>Hourly Rate</Text>
            <TextInput
              style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
              placeholder="No rate set"
              placeholderTextColor={colors.icon}
              keyboardType="decimal-pad"
              value={taskRate}
              onChangeText={setTaskRate}
            />

            <View style={styles.formButtons}>
              <Pressable style={styles.cancelBtn} onPress={closeForm}>
                <Text style={[styles.cancelBtnText, { color: colors.icon }]}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.createBtn, { backgroundColor: selectedWp ? getWorkplaceColor(selectedWp) : '#888' }]}
                onPress={handleCreate}
              >
                <Text style={styles.createBtnText}>Create Task</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  title: { fontSize: 28, fontWeight: '700', paddingHorizontal: 20, paddingTop: 54, paddingBottom: 8 },
  list: { padding: 16, gap: 14 },
  listEmpty: { padding: 16, flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  taskCard: {
    borderLeftWidth: 5,
    borderRadius: 12,
    padding: 16,
    marginBottom: 2,
  },
  taskHeader: { flexDirection: 'row', marginBottom: 6 },
  wpBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8 },
  wpBadgeText: { fontSize: 12, fontWeight: '600' },
  taskName: { fontSize: 18, fontWeight: '600', marginBottom: 8 },
  timer: { fontSize: 42, fontWeight: '300', fontVariant: ['tabular-nums'], marginBottom: 12 },
  toggleBtn: {
    alignSelf: 'stretch',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  toggleBtnText: { color: '#fff', fontSize: 18, fontWeight: '700', letterSpacing: 1 },
  emptyText: { fontSize: 16, textAlign: 'center' },
  footerContainer: { padding: 16, alignItems: 'center' },
  addBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#1e2022',
    borderWidth: 2,
    borderColor: '#3498db',
    justifyContent: 'center',
    alignItems: 'center',
  },
  addBtnText: { fontSize: 30, color: '#3498db', fontWeight: '300', marginTop: -2 },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modal: {
    width: '100%',
    backgroundColor: '#1e2022',
    borderRadius: 16,
    padding: 24,
  },
  modalTitle: { fontSize: 22, fontWeight: '700', marginBottom: 20, textAlign: 'center' },
  modalLabel: { fontSize: 13, fontWeight: '600', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  wpPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 20 },
  wpOption: { borderWidth: 2, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  wpOptionText: { fontSize: 14, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 8, padding: 14, fontSize: 16, marginBottom: 20 },
  formButtons: { flexDirection: 'row', gap: 10 },
  cancelBtn: { flex: 1, paddingVertical: 14, borderRadius: 8, alignItems: 'center' },
  cancelBtnText: { fontSize: 16, fontWeight: '600' },
  createBtn: { flex: 2, paddingVertical: 14, borderRadius: 8, alignItems: 'center' },
  createBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
