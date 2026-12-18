import { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  TextInput,
  SafeAreaView,
  Alert,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Workplace } from '@/store/types';
import { getWorkplaces, addWorkplace, deleteWorkplace } from '@/store/storage';
import { Colors } from '@/constants/theme';

const colors = Colors.dark;
const PRESET_COLORS = ['#3498db', '#e74c3c', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e67e22', '#34495e'];

export default function WorkplacesScreen() {
  const [workplaces, setWorkplaces] = useState<Workplace[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [selectedColor, setSelectedColor] = useState(PRESET_COLORS[0]);
  const [hourlyRate, setHourlyRate] = useState('');
  const router = useRouter();

  const loadData = useCallback(async () => {
    setWorkplaces(await getWorkplaces());
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const handleAdd = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const rate = hourlyRate.trim() ? parseFloat(hourlyRate) : null;
    await addWorkplace(trimmed, selectedColor, Number.isFinite(rate) ? rate : null);
    setNewName('');
    setHourlyRate('');
    setShowForm(false);
    setSelectedColor(PRESET_COLORS[0]);
    await loadData();
  };

  const handleDelete = (wp: Workplace) => {
    Alert.alert(
      'Delete Workplace',
      `Delete "${wp.name}" and all its tasks?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteWorkplace(wp.id);
            await loadData();
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>Workplaces</Text>
        <Pressable
          style={[styles.addBtn, { backgroundColor: colors.tint }]}
          onPress={() => setShowForm(!showForm)}
        >
          <Text style={styles.addBtnText}>{showForm ? 'Cancel' : '+ New'}</Text>
        </Pressable>
      </View>

      {showForm && (
        <View style={[styles.form, { backgroundColor: '#1e2022' }]}>
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
            placeholder="Workplace name"
            placeholderTextColor={colors.icon}
            value={newName}
            onChangeText={setNewName}
            autoFocus
          />
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.icon }]}
            placeholder="Hourly rate (optional)"
            placeholderTextColor={colors.icon}
            keyboardType="decimal-pad"
            value={hourlyRate}
            onChangeText={setHourlyRate}
          />
          <View style={styles.colorRow}>
            {PRESET_COLORS.map((c) => (
              <Pressable
                key={c}
                style={[
                  styles.colorDot,
                  { backgroundColor: c },
                  selectedColor === c && styles.colorDotSelected,
                ]}
                onPress={() => setSelectedColor(c)}
              />
            ))}
          </View>
          <Pressable style={[styles.createBtn, { backgroundColor: selectedColor }]} onPress={handleAdd}>
            <Text style={styles.createBtnText}>Create Workplace</Text>
          </Pressable>
        </View>
      )}

      <FlatList
        data={workplaces}
        keyExtractor={(item) => item.id}
        contentContainerStyle={workplaces.length === 0 ? styles.listEmpty : styles.list}
        renderItem={({ item }) => (
          <Pressable
            style={[styles.card, { borderLeftColor: item.color, backgroundColor: '#1e2022' }]}
            onPress={() => router.push(`/workplace/${item.id}`)}
            onLongPress={() => handleDelete(item)}
          >
            <View style={[styles.colorStrip, { backgroundColor: item.color }]} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardName, { color: colors.text }]}>{item.name}</Text>
              {item.hourlyRate != null && (
                <Text style={[styles.cardRate, { color: colors.icon }]}>${item.hourlyRate}/hr</Text>
              )}
            </View>
            <Text style={[styles.arrow, { color: colors.icon }]}>›</Text>
          </Pressable>
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: colors.icon }]}>
              No workplaces yet. Tap "+ New" to create one.
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 8,
  },
  title: { fontSize: 28, fontWeight: '700' },
  addBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8 },
  addBtnText: { color: '#000', fontWeight: '600' },
  form: { margin: 16, padding: 16, borderRadius: 12 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    marginBottom: 12,
  },
  colorRow: { flexDirection: 'row', gap: 10, marginBottom: 14, flexWrap: 'wrap' },
  colorDot: { width: 32, height: 32, borderRadius: 16 },
  colorDotSelected: { borderWidth: 3, borderColor: '#fff', transform: [{ scale: 1.15 }] },
  createBtn: { paddingVertical: 12, borderRadius: 8, alignItems: 'center' },
  createBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  list: { padding: 16, gap: 10 },
  listEmpty: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderLeftWidth: 5,
    borderRadius: 12,
    padding: 16,
    marginBottom: 2,
  },
  colorStrip: { width: 4, height: 30, borderRadius: 2, marginRight: 12 },
  cardName: { fontSize: 18, fontWeight: '600' },
  cardRate: { fontSize: 13, marginTop: 2 },
  arrow: { fontSize: 24 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  emptyText: { fontSize: 16, textAlign: 'center' },
});
