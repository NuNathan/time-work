import { useEffect, useState } from 'react';
import { ActivityIndicator, View, useWindowDimensions } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useConvexConnectionState } from 'convex/react';
import { color as c, radius, space as s } from '@/constants/theme';
import { chooseLocal } from '@/store/mode';
import { readOutbox } from '@/store/sync-engine';
import { Brand, Landscape } from './art';
import { AuthSheet, statusLine, useSignOut } from './account';
import { syncAvailable, useMode, useSyncStatus } from './sync';
import { Button, Copy, Page, Panel, ui, useWide, type IconName } from './ui';

function Hero({ title, body }: { title: string; body: string }) {
  const wide = useWide();
  const { width } = useWindowDimensions();
  return (
    <View
      style={{
        borderRadius: radius.feature,
        overflow: 'hidden',
        backgroundColor: c.night,
        paddingHorizontal: wide ? 36 : 20,
        paddingTop: wide ? 40 : 28,
        paddingBottom: wide ? 120 : 96,
      }}
    >
      <Landscape wide={wide} />
      <Copy
        kind="title"
        accessibilityRole="header"
        tone={c.paper}
        style={{
          fontSize: wide ? 44 : Math.min(32, width * 0.08),
          lineHeight: wide ? 54 : 40,
          maxWidth: wide ? '62%' : '80%',
        }}
      >
        {title}
      </Copy>
      <Copy tone={c.mist} style={{ marginTop: s.sm, maxWidth: wide ? '55%' : '68%' }}>
        {body}
      </Copy>
    </View>
  );
}

function Point({ icon, children }: { icon: IconName; children: string }) {
  return (
    <View style={[ui.row, { alignItems: 'flex-start' }]}>
      <Feather name={icon} size={18} color={c.violet} style={{ marginTop: 2 }} />
      <Copy style={{ flex: 1 }}>{children}</Copy>
    </View>
  );
}

/** First launch, and after signing out: an account, or this phone only. */
export function Welcome() {
  const [sheet, setSheet] = useState<'up' | 'in' | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const wide = useWide();
  // Unsynced edits from an account whose session ended. They upload when it
  // signs in again.
  useEffect(() => {
    let live = true;
    void readOutbox().then((box) => {
      if (live) setWaiting(box?.changes.length ?? 0);
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!syncAvailable) void chooseLocal();
  }, []);
  async function local() {
    setBusy(true);
    try {
      await chooseLocal();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page detail back={false}>
      <Brand />
      <Hero
        title="Your hours and pay, sorted."
        body="Log shifts, tips and pay, and review estimated taxes."
      />
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: s.lg }}>
        <Panel style={[ui.inset, { flex: wide ? 1 : undefined, gap: s.md }]}>
          <Copy kind="name">Create an account</Copy>
          <Point icon="cloud">Your hours and pay are saved to your account, not this phone.</Point>
          <Point icon="smartphone">Open them on any phone you sign in on.</Point>
          <Point icon="pie-chart">
            Use the Timework website for deeper analysis, taxes, household totals and budgets.
          </Point>
          <View style={{ flex: 1 }} />
          <Button label="Create account" icon="user-plus" onPress={() => setSheet('up')} />
          <Button
            label="I already have an account"
            variant="secondary"
            onPress={() => setSheet('in')}
          />
          {waiting > 0 && (
            <Copy kind="note" tone={c.slate}>
              {waiting} {waiting === 1 ? 'change' : 'changes'} from your last session will upload
              when you sign in again.
            </Copy>
          )}
        </Panel>
        <Panel style={[ui.inset, { flex: wide ? 1 : undefined, gap: s.md }]}>
          <Copy kind="name">Use on this phone only</Copy>
          <Point icon="lock">Everything stays on this phone. Nothing is uploaded.</Point>
          <Point icon="download">Export a ZIP backup from Analysis whenever you like.</Point>
          <Point icon="user-plus">Create an account later and your data moves to it.</Point>
          <View style={{ flex: 1 }} />
          <Button
            label="Continue without an account"
            variant="secondary"
            busy={busy}
            onPress={local}
          />
        </Panel>
      </View>
      {sheet && <AuthSheet mode={sheet} onClose={() => setSheet(null)} />}
    </Page>
  );
}

/**
 * Shown while an account loads. The account is the only full copy of the data,
 * so the app opens once it has downloaded.
 */
export function Connecting() {
  const status = useSyncStatus();
  const connection = useConvexConnectionState();
  const { busy, confirm } = useSignOut();
  const [slow, setSlow] = useState(false);
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!slow) return;
    let live = true;
    void readOutbox().then((box) => {
      if (live) setWaiting(box?.changes.length ?? 0);
    });
    return () => {
      live = false;
    };
  }, [slow, status]);
  const offline = slow && !connection.isWebSocketConnected;
  return (
    <Page detail back={false}>
      <Brand />
      <Hero
        title={offline ? 'You’re offline' : 'Loading your account'}
        body={
          offline
            ? 'Your hours and pay live in your account. Connect to the internet to open them.'
            : 'Getting your latest hours and pay.'
        }
      />
      <Panel style={ui.inset}>
        <View style={ui.row}>
          {offline ? (
            <Feather name="wifi-off" size={20} color={c.violet} />
          ) : (
            <ActivityIndicator color={c.violet} />
          )}
          <Copy style={{ flex: 1 }}>
            {offline ? 'Waiting for a connection…' : statusLine(status)}
          </Copy>
        </View>
        {slow && waiting > 0 && (
          <Copy kind="note" tone={c.slate}>
            {waiting} {waiting === 1 ? 'change' : 'changes'} made on this phone will upload when you
            reconnect.
          </Copy>
        )}
        {slow && <Button label="Sign out" variant="quiet" busy={busy} onPress={confirm} />}
      </Panel>
    </Page>
  );
}

export function Start() {
  const mode = useMode();
  return mode.kind === 'cloud' ? <Connecting /> : <Welcome />;
}
