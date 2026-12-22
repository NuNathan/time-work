import Feather from '@expo/vector-icons/Feather';
import { useRouter } from 'expo-router';
import { type ReactNode, type ComponentProps, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type TextProps,
  type TextInputProps,
  type ViewStyle,
  type StyleProp,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color as c, layout, radius, space as s, type as scale } from '@/constants/theme';

export type IconName = ComponentProps<typeof Feather>['name'];
export const useWide = () => useWindowDimensions().width >= layout.wide;
export const money = (value: number) =>
  '$' + value.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function Copy({
  kind = 'body',
  tone = c.ink,
  style,
  ...props
}: TextProps & { kind?: keyof typeof scale; tone?: string }) {
  return <Text {...props} style={[scale[kind], { color: tone }, style]} />;
}

export function Page({
  children,
  detail = false,
  back = detail,
}: {
  children: ReactNode;
  detail?: boolean;
  back?: boolean;
}) {
  const wide = useWide();
  const router = useRouter();
  return (
    // Android apps are edge-to-edge, so the window no longer shrinks for the
    // keyboard. Padding the page lifts the focused field above it.
    <KeyboardAvoidingView behavior="padding" style={ui.fill}>
      <SafeAreaView
        style={ui.fill}
        edges={
          detail
            ? ['top', 'bottom', 'left', 'right']
            : wide
              ? ['left', 'right', 'bottom']
              : ['left', 'right', 'top']
        }
      >
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
          <View
            style={[
              ui.column,
              {
                maxWidth: detail ? 780 : layout.max,
                paddingHorizontal: wide ? s.section : s.lg,
                paddingTop: wide ? s.section : s.lg,
              },
            ]}
          >
            {back && (
              <View style={ui.row}>
                <Button
                  label="Back"
                  icon="arrow-left"
                  variant="quiet"
                  onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
                />
              </View>
            )}
            {children}
          </View>
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

export function Heading({
  title,
  action,
  large = false,
}: {
  title: string;
  action?: ReactNode;
  large?: boolean;
}) {
  return (
    <View style={[ui.row, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
      <Copy accessibilityRole="header" kind={large ? 'title' : 'heading'} style={{ flexShrink: 1 }}>
        {title}
      </Copy>
      {action}
    </View>
  );
}

export function Button({
  label,
  icon,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
  style,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const ink = variant === 'primary' ? c.paper : variant === 'danger' ? c.danger : c.violet;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        ui.button,
        {
          backgroundColor:
            variant === 'primary' ? c.violet : variant === 'secondary' ? c.soft : 'transparent',
          opacity: disabled ? 0.48 : pressed ? 0.72 : 1,
        },
        variant === 'quiet' && { paddingHorizontal: 4 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={ink} />
      ) : (
        icon && <Feather name={icon} size={18} color={ink} />
      )}
      <Copy kind="action" tone={ink} style={{ textAlign: 'center', flexShrink: 1 }}>
        {label}
      </Copy>
    </Pressable>
  );
}

export function IconButton({
  name,
  label,
  onPress,
  tone = c.slate,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
  tone?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [ui.target, { backgroundColor: pressed ? c.soft : 'transparent' }]}
    >
      <Feather name={name} size={20} color={tone} />
    </Pressable>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: s.sm }}>
      <Copy kind="action">{label}</Copy>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.slate}
        selectionColor={c.violet}
        {...props}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        style={[scale.body, ui.field, { borderColor: focus ? c.violet : c.outline }, style]}
      />
    </View>
  );
}

export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const wide = useWide();
  return (
    <Modal transparent statusBarTranslucent onRequestClose={onClose}>
      {/* Both platforms need padding: on edge-to-edge Android the window
          doesn't resize for the keyboard, so without it fields stay hidden. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <SafeAreaView style={[ui.overlay, { justifyContent: wide ? 'center' : 'flex-end' }]}>
          <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={onClose} />
          <View style={ui.sheet} accessibilityViewIsModal>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: s.xl, padding: wide ? s.section : s.xl }}
            >
              {/* Close stays beside the title, which wraps on narrow screens. */}
              <View style={[ui.row, { justifyContent: 'space-between' }]}>
                <Copy accessibilityRole="header" kind="heading" style={{ flex: 1 }}>
                  {title}
                </Copy>
                <IconButton name="x" label="Close" onPress={onClose} />
              </View>
              {children}
            </ScrollView>
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A segmented control for two or three short options, like the website's tabs. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        padding: 3,
        gap: 2,
        borderRadius: 14,
        backgroundColor: c.soft,
      }}
    >
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            aria-checked={selected}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 42,
              paddingHorizontal: s.sm,
              paddingVertical: 6,
              borderRadius: 11,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: selected ? c.paper : pressed ? c.active : 'transparent',
            })}
          >
            <Copy kind="action" tone={selected ? c.ink : c.slate} style={{ textAlign: 'center' }}>
              {o.label}
            </Copy>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A list of cards to pick one from, each with an optional note or color, like the website's. */
export function Options<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: { value: T; label: string; note?: string; dot?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: s.sm }}>
      {!!label && <Copy kind="action">{label}</Copy>}
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.note ? o.label + '. ' + o.note : o.label}
            aria-checked={selected}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: o.note ? 'flex-start' : 'center',
              gap: s.md,
              minHeight: layout.target,
              paddingHorizontal: 14,
              paddingVertical: o.note ? s.md : s.sm,
              borderWidth: 1.5,
              borderRadius: radius.field,
              borderColor: selected ? c.violet : c.edge,
              backgroundColor: selected ? '#F7F5FF' : pressed ? c.canvas : c.paper,
            })}
          >
            <View
              style={{
                width: 20,
                height: 20,
                marginTop: o.note ? 1 : 0,
                borderRadius: 10,
                borderWidth: 2,
                borderColor: selected ? c.violet : c.outline,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {selected && (
                <View
                  style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.violet }}
                />
              )}
            </View>
            {o.dot && <Dot color={o.dot} />}
            <View style={{ flex: 1, gap: 2 }}>
              <Copy kind="action">{o.label}</Copy>
              {!!o.note && (
                <Copy kind="note" tone={c.slate}>
                  {o.note}
                </Copy>
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Dot({ color }: { color: string }) {
  return <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: color }} />;
}

export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[ui.panel, style]}>{children}</View>;
}

export function confirmAction(title: string, body: string, action: string, accept: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(title + '\n\n' + body)) accept();
  } else
    Alert.alert(title, body, [
      { text: 'Cancel', style: 'cancel' },
      { text: action, style: 'destructive', onPress: accept },
    ]);
}
export function notice(title: string, message: string) {
  if (Platform.OS === 'web') window.alert(title + '\n\n' + message);
  else Alert.alert(title, message);
}

export const ui = StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.canvas },
  column: { width: '100%', alignSelf: 'center', gap: s.xl, paddingBottom: 48, flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: s.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: s.sm },
  group: { gap: s.md },
  panel: {
    backgroundColor: c.paper,
    borderWidth: 1,
    borderColor: c.edge,
    borderRadius: radius.panel,
    overflow: 'hidden',
  },
  divider: { height: 1, backgroundColor: c.edge, marginHorizontal: s.lg },
  inset: { padding: s.xl, gap: s.lg },
  button: {
    minHeight: layout.target,
    paddingHorizontal: 20,
    paddingVertical: s.md,
    flexDirection: 'row',
    gap: s.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.round,
  },
  target: {
    height: layout.target,
    width: layout.target,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.round,
  },
  field: {
    borderWidth: 1.5,
    borderRadius: radius.field,
    paddingHorizontal: s.lg,
    paddingVertical: s.md,
    minHeight: 52,
    color: c.ink,
    backgroundColor: c.paper,
  },
  overlay: { flex: 1, backgroundColor: c.scrim, alignItems: 'center', padding: s.md },
  sheet: {
    backgroundColor: c.paper,
    maxHeight: '100%',
    width: '100%',
    maxWidth: layout.form,
    borderRadius: radius.feature,
    overflow: 'hidden',
  },
});
