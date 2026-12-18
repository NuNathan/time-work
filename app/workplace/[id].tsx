import { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  TextInput,
  Alert,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Task, Workplace } from '@/store/types';
import { getTasks, getWorkplaces, addTask, updateWorkplace, formatDuration, getElapsedMs, isRunning } from '@/store/storage';
import { Colors } from '@/constants/theme';

const colors = Colors.dark;
const PRESET_COLORS = ['#3498db', '#e74c3c', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e67e22', '#34495e'];

export default function WorkplaceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [workplace, setWorkplace] = useState<Workplace | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [taskName, setTaskName] = useState('');
  const [taskRate, setTaskRate] = useState('');
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editRate, setEditRate] = useState('');
  const [editColor, setEditColor] = useState('');
  const router = useRouter();

  const loadData = useCallback(async () => {
    const wps = await getWorkplaces();
    setWorkplace(wps.find((w) => w.id === id) ?? null);
    const allTasks = await getTasks();
    setTasks(allTasks.filter((t) => t.workplaceId === id));
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const startEditing = () => {
    if (!workplace) return;
    setEditName(workplace.name);
    setEditRate(workplace.hourlyRate != null ? workplace.hourlyRate.toString() : '');
    setEditColor(workplace.color);
    setEditing(true);
  };

  const handleSaveEdit = async () => {
    const name = editName.trim();
    if (!name) return;
    const rate = editRate.trim() ? parseFloat(editRate) : null;
    await updateWorkplace(id!, { name, color: editColor, hourlyRate: Number.isFinite(rate) ? rate : null });
    setEditing(false);
    await loadData();
  };

  const handleAddTask = async () => {
    const trimmed = taskName.trim();
    if (!trimmed) return;
    const rate = taskRate.trim() ? parseFloat(taskRate) : workplace?.hourlyRate ?? null;
    await addTask(id!, trimmed, Number.isFinite(rate) ? rate : null);
    setTaskName('');
    setTaskRate('');
    setShowForm(false);
    await loadData();
    Alert.alert('Task Created', 'Head to the Timers tab to start tracking.');
  };

  const activeTasks = tasks.filter((t) => t.endedAt === null);
  const endedTasks = tasks.filter((t) => t.endedAt !== null);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <View style={[styles.colorBar, { backgroundColor: workplace?.color ?? '#888' }]} />
        <Text style={[styles.title, { color: colors.text, flex: 1 }]}>{workplace?.name ?? 'Workplace'}</Text>
        {workplace?.hourlyRate != null && (
          <Text style={[styles.headerRate, { color: colors.icon }]}>${workplace.hourlyRate}/hr</Text>
        )}
        <Pressable onPress={startEditing}>
          <Text style={{ color: colors.tint, fontSize: 15, fontWeight: '600', marginLeft: 12 }}>Edit</Text>
        </Pressable>
      </View>

      {editing && (
        <View style={[styles.form, { backgroundColor: '#1e2022' }]}>
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
            placeholder="Workplace name"
            placeholderTextColor={colors.icon}
            value={editName}
            onChangeText={setEditName}
            autoFocus
          />
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
            placeholder="Hourly rate (optional)"
            placeholderTextColor={colors.icon}
            keyboardType="decimal-pad"
            value={editRate}
            onChangeText={setEditRate}
          />
          <View style={styles.colorRow}>
            {PRESET_COLORS.map((c) => (
              <Pressable
                key={c}
                style={[
                  styles.colorDot,
                  { backgroundColor: c },
                  editColor === c && styles.colorDotSelected,
                ]}
                onPress={() => setEditColor(c)}
              />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable style={[styles.createBtn, { backgroundColor: '#888', flex: 1 }]} onPress={() => setEditing(false)}>
              <Text style={styles.createBtnText}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.createBtn, { backgroundColor: editColor || colors.tint, flex: 1 }]} onPress={handleSaveEdit}>
              <Text style={styles.createBtnText}>Save</Text>
            </Pressable>
          </View>
        </View>
      )}

      <Pressable
        style={[styles.addBtn, { backgroundColor: workplace?.color ?? colors.tint }]}
        onPress={() => setShowForm(!showForm)}
      >
        <Text style={styles.addBtnText}>{showForm ? 'Cancel' : '+ New Task'}</Text>
      </Pressable>

      {showForm && (
        <View style={[styles.form, { backgroundColor: '#1e2022' }]}>
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
            placeholder="Task name"
            placeholderTextColor={colors.icon}
            value={taskName}
            onChangeText={setTaskName}
            autoFocus
          />
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
            placeholder={workplace?.hourlyRate != null ? `Hourly rate (default: $${workplace.hourlyRate})` : 'Hourly rate (optional)'}
            placeholderTextColor={colors.icon}
            keyboardType="decimal-pad"
            value={taskRate}
            onChangeText={setTaskRate}
          />
          <Pressable
            style={[styles.createBtn, { backgroundColor: workplace?.color ?? colors.tint }]}
            onPress={handleAddTask}
          >
            <Text style={styles.createBtnText}>Create Task</Text>
          </Pressable>
        </View>
      )}

      <FlatList
        data={[...activeTasks, ...endedTasks]}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const ended = item.endedAt !== null;
          const running = isRunning(item);
          return (
            <Pressable
              style={[
                styles.taskCard,
                {
                  backgroundColor: '#1e2022',
                  opacity: ended ? 0.6 : 1,
                },
              ]}
              onPress={() => router.push(`/task/${item.id}`)}
            >
              <View style={styles.taskRow}>
                <View style={styles.taskInfo}>
                  <Text style={[styles.taskName, { color: colors.text }]}>{item.name}</Text>
                  <Text style={[styles.taskTime, { color: running ? workplace?.color : colors.icon }]}>
                    {formatDuration(getElapsedMs(item))}
                  </Text>
                </View>
                <View style={[styles.statusDot, { backgroundColor: ended ? '#888' : running ? '#2ecc71' : '#f39c12' }]} />
              </View>
              {ended && <Text style={[styles.endedLabel, { color: colors.icon }]}>Ended</Text>}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <Text style={[styles.emptyText, { color: colors.icon }]}>No tasks yet.</Text>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', padding: 20, gap: 12 },
  colorBar: { width: 6, height: 30, borderRadius: 3 },
  title: { fontSize: 24, fontWeight: '700' },
  headerRate: { fontSize: 14 },
  colorRow: { flexDirection: 'row', gap: 10, marginBottom: 14, flexWrap: 'wrap' },
  colorDot: { width: 32, height: 32, borderRadius: 16 },
  colorDotSelected: { borderWidth: 3, borderColor: '#fff', transform: [{ scale: 1.15 }] },
  addBtn: { marginHorizontal: 20, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  addBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  form: { margin: 16, padding: 16, borderRadius: 12 },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16, marginBottom: 12 },
  createBtn: { paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
  createBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  list: { padding: 16, gap: 10 },
  taskCard: { borderRadius: 12, padding: 16, marginBottom: 2 },
  taskRow: { flexDirection: 'row', alignItems: 'center' },
  taskInfo: { flex: 1 },
  taskName: { fontSize: 16, fontWeight: '600', marginBottom: 4 },
  taskTime: { fontSize: 14 },
  statusDot: { width: 12, height: 12, borderRadius: 6 },
  endedLabel: { fontSize: 12, marginTop: 4 },
  emptyText: { textAlign: 'center', padding: 40, fontSize: 16 },
});
