import type { TextStyle } from 'react-native';

export const color = {
  canvas: '#F6F5FB',
  paper: '#FFFFFF',
  ink: '#241F3D',
  slate: '#68647C',
  violet: '#6243D9',
  sun: '#FFCF79',
  soft: '#ECE8FF',
  edge: '#E4E1EF',
  outline: '#9690AA',
  danger: '#AB304B',
  active: '#F1EEFF',
  ruler: '#9589C1',
  night: '#27204B',
  mist: '#E0DAFF',
  scrim: 'rgba(26,20,55,0.42)',
};
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, section: 32, page: 40 };
export const radius = { field: 12, panel: 20, feature: 26, round: 999 };
export const layout = { wide: 760, max: 1040, form: 480, target: 48 };
export const face = {
  medium: 'Manrope_500Medium',
  bold: 'Manrope_700Bold',
  heavy: 'Manrope_800ExtraBold',
};
export const type = {
  title: { fontFamily: face.heavy, fontSize: 32, lineHeight: 41, letterSpacing: -1.15 },
  heading: { fontFamily: face.heavy, fontSize: 22, lineHeight: 30, letterSpacing: -0.6 },
  name: { fontFamily: face.bold, fontSize: 18, lineHeight: 25, letterSpacing: -0.35 },
  body: { fontFamily: face.medium, fontSize: 15, lineHeight: 23 },
  action: { fontFamily: face.bold, fontSize: 15, lineHeight: 21 },
  note: { fontFamily: face.medium, fontSize: 13, lineHeight: 20 },
  label: { fontFamily: face.bold, fontSize: 13, lineHeight: 19 },
  number: {
    fontFamily: face.bold,
    fontSize: 26,
    lineHeight: 34,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  display: {
    fontFamily: face.bold,
    fontSize: 48,
    letterSpacing: -1.7,
    fontVariant: ['tabular-nums'],
  },
} satisfies Record<string, TextStyle>;
export const workplaceColors = {
  Iris: color.violet,
  Ocean: '#297BBB',
  Lagoon: '#168C83',
  Meadow: '#689541',
  Honey: '#E89B24',
  Clementine: '#EC704C',
  Rose: '#D34C84',
  Plum: '#9946BA',
};

// Compatibility for the unused Expo starter components.
const legacy = {
  text: color.ink,
  background: color.canvas,
  tint: color.violet,
  icon: color.slate,
  tabIconDefault: color.slate,
  tabIconSelected: color.violet,
};
export const Colors = { light: legacy, dark: legacy };
