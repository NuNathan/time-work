import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { color as c } from '@/constants/theme';
import { Copy, ui } from './ui';

export function Brand() {
  return (
    <View style={[ui.row, { gap: 9 }]}>
      <Svg width={36} height={36} viewBox="0 0 40 40">
        <Path
          d="M19.8 4 A16 16 0 1 0 36 20"
          stroke={c.violet}
          strokeWidth={5.6}
          strokeLinecap="round"
          fill="none"
        />
        <Path
          d="M12 19L20 25L30 10"
          fill="none"
          stroke={c.violet}
          strokeWidth={5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <Circle cx="31" cy="8" r="5.5" fill="#FFAF54" />
      </Svg>
      <Copy kind="heading" style={{ fontSize: 24, letterSpacing: -1 }}>
        Timework
      </Copy>
    </View>
  );
}

// Each ridge has a different density of firs and its own silhouette.
function grove(
  from: number,
  to: number,
  step: number,
  ground: (x: number) => number,
  height: number,
) {
  let d = '';
  for (let x = from; x < to; x += step) {
    const y = ground(x),
      h = height * (0.23 + Math.abs(Math.sin(x * 14.813) * Math.cos(x * 4.54))),
      w = h * 0.19;
    d += 'M' + x + ' ' + (y - h);
    for (const dir of [1, -1]) {
      const pts = [
        [0, 0],
        [0.46, 0.4],
        [0.24, 0.36],
        [0.75, 0.67],
        [0.43, 0.61],
        [1, 0.98],
        [0.09, 0.94],
        [0.09, 1.15],
      ];
      for (const [a, b] of dir === 1 ? pts : pts.reverse())
        d += 'L' + (x + dir * w * a).toFixed(1) + ' ' + (y - h + b * h).toFixed(1);
    }
    d += 'Z';
  }
  return d;
}
const near = grove(845, 1010, 5, (x) => 192 - (x - 845) * 0.39 + 6 * Math.sin(x / 20), 58);
const far = grove(422, 701, 4, (x) => 155 + (x - 422) * 0.118, 23);
const shore = grove(800, 1000, 3, (x) => 178 - (x - 800) * 0.26, 23);
const lights = Array.from({ length: 50 }, (_, i) => ({
  x: (i * 293) % 745,
  y: 5 + ((i * 107) % 105),
  r: (i % 5) * 0.24 + 0.45,
}));
const reflection = Array.from({ length: 17 }, (_, i) => ({
  x: 759 + 13 * Math.sin(i * 9.1),
  y: 173 + i * 2.4,
  r: 5 + 22 * Math.abs(Math.sin(i * 17)),
}));

// The sky and foreground scale independently so the sun always stays round.
export const Landscape = memo(function Landscape({ wide }: { wide: boolean }) {
  const viewBox = wide ? '0 0 1000 300' : '145 0 855 300';
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
      <Svg
        width="100%"
        height="100%"
        viewBox={viewBox}
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <RadialGradient id="sky" cx="76%" cy="53%" r="65%">
            <Stop offset="0" stopColor="#FFE995" />
            <Stop offset="0.16" stopColor="#FFB27E" />
            <Stop offset="0.34" stopColor="#E383A6" />
            <Stop offset="0.56" stopColor="#9467CA" />
            <Stop offset="0.82" stopColor="#503F9B" />
            <Stop offset="1" stopColor="#35296F" />
          </RadialGradient>
        </Defs>
        <Rect width={1000} height={300} fill="url(#sky)" />
        {lights.map(({ x, y, r }, i) => (
          <Circle key={i} cx={x} cy={y} r={r} fill="#FFF3CF" opacity={i % 2 ? 0.65 : 0.35} />
        ))}
        <Path
          d="M514 67l1.7 6 5 1-5 1.6-1.7 6-1.5-6-5-1.6 5-1z M888 30l1 4 4 1-4 1-1 4-1-4-4-1 4-1z"
          fill="#FFF8DE"
        />
        <G fill="#FFE1BC" opacity={0.44}>
          <Path d="M537 96q26-8 63-7l81-2-25 3 46 1-116 4zM840 65q49-2 73-10l72 2-38 6zM685 117l84-6 52 3-42 4z" />
          <Path d="M593 58l80-7 31 2-97 6z M834 80l44-3 34 1z" />
        </G>
      </Svg>
      <View style={{ position: 'absolute', left: wide ? '76%' : '74%', top: '36%' }}>
        <Svg
          width={wide ? 114 : 86}
          height={wide ? 114 : 86}
          style={{
            transform: [{ translateX: wide ? -57 : -43 }, { translateY: wide ? -57 : -43 }],
          }}
          viewBox="0 0 100 100"
        >
          <Circle cx="50" cy="50" r="49" fill="#FFE1AD" opacity={0.18} />
          <Circle cx="50" cy="50" r="40" fill="#FFF1BB" />
        </Svg>
      </View>
      <Svg
        width="100%"
        height="100%"
        viewBox={viewBox}
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <LinearGradient id="water" x1="0" y1="0" x2="0" y2="100%">
            <Stop offset="0" stopColor="#FFB392" />
            <Stop offset="1" stopColor="#705AAB" />
          </LinearGradient>
          <LinearGradient id="shade" x1="0" y1="0" x2="100%" y2="0">
            <Stop offset="0" stopColor="#30245F" />
            <Stop offset={wide ? 0.25 : 0.36} stopColor="#342765" stopOpacity="0.93" />
            <Stop offset={wide ? 0.55 : 0.6} stopColor="#3F3277" stopOpacity="0.55" />
            <Stop offset="0.75" stopColor="#46367F" stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="100%">
            <Stop offset="0" stopColor="#241F4D" stopOpacity="0" />
            <Stop offset="1" stopColor="#241F4D" />
          </LinearGradient>
        </Defs>
        <Path
          fill="#AC699D"
          d="M0 126L300 95 438 126 490 110 583 134 606 127 654 145 683 129 706 140 732 132 763 148 788 133 812 126 833 105 866 114 971 68 1000 94V214H0Z"
        />
        <Path
          fill="#79559D"
          d="M0 160L236 106 314 137 383 118 425 129 501 83 520 95 542 103 594 132 620 131 646 142 671 145 711 162 782 151 824 137 873 102 888 99 939 68 961 84 1000 95V200H0Z"
        />
        <Path
          fill="#D487A7"
          d="M500 83L523 99 510 95 554 126 517 109 520 116 493 99 476 109z M939 68L927 89 932 87 917 98 920 92 876 119 890 106 866 115 888 99z"
        />
        <Path
          fill="#59448A"
          d="M0 127L311 142 369 135 420 145 468 129 495 124 524 135 544 134 606 154 682 165 747 170 812 153 843 143 885 134 948 95 1000 83V230H0Z"
        />
        <Rect x="505" y="170" width="495" height="65" fill="url(#water)" />
        {reflection.map(({ x, y, r }, i) => (
          <Ellipse key={i} cx={x} cy={y} rx={r} ry={1} opacity={1 - i / 19} fill="#FFE5A9" />
        ))}
        <Path
          fill="#403477"
          d={'M0 128L409 149 710 185 738 190H0ZM793 178L1000 122V188L786 181Z' + far + shore}
        />
        <Path
          fill="#2C255C"
          d={
            'M0 166Q420 144 613 192L736 214 825 201 853 185 873 186 934 151 1000 130V300H0Z' + near
          }
        />
        <Path
          fill="#231F4C"
          d={
            grove(960, 1030, 14, (x) => 202 - (x - 960) * 0.3, 115) +
            'M0 210L500 204Q745 252 1000 167V300H0Z'
          }
        />
        <Path
          transform={wide ? undefined : 'translate(5 -21)'}
          d="M624 78q8-1 12 5 2-7 10-9M656 64q6 0 9 4 1-5 7-6M651 90q4 0 7 4 2-5 6-5"
          stroke="#443269"
          strokeWidth={2.2}
          fill="none"
          strokeLinecap="round"
        />
        <Rect width="1000" height="300" fill="url(#shade)" />
        <Rect y={176} width={1000} height={91} fill="url(#fade)" />
        <Rect y={266} width={1000} height={34} fill={c.night} />
      </Svg>
    </View>
  );
});

export function TimeSlip() {
  return (
    <Svg width={160} height={105} viewBox="0 0 160 105">
      <Ellipse cx={80} cy={94} rx={55} ry={5} fill="#E4DFF6" />
      <Path
        d="M31 72C-18 37 47 27 76 48S159 86 149 37"
        stroke="#B3A6EB"
        strokeWidth={1.6}
        strokeDasharray="4 5"
        fill="none"
      />
      <G rotation="-11" origin="72,53">
        <Rect
          x="41"
          y="15"
          width="62"
          height="75"
          rx={9}
          fill="#B4A5F7"
          stroke={c.night}
          strokeWidth={2.4}
        />
        <Rect
          x="46"
          y="10"
          width="62"
          height="76"
          rx={9}
          fill={c.paper}
          stroke={c.night}
          strokeWidth={2.4}
        />
        <Rect
          x="60"
          y="5"
          width="32"
          height="11"
          rx={4}
          fill={c.sun}
          stroke={c.night}
          strokeWidth={2.4}
        />
        {[33, 49, 65].map((y) => (
          <G key={y}>
            <Circle cx={58} cy={y} r="3" fill={c.violet} />
            <Line
              x1={68}
              x2={95}
              y1={y}
              y2={y}
              stroke="#BAAEEE"
              strokeWidth={4}
              strokeLinecap="round"
            />
          </G>
        ))}
      </G>
      <Circle cx="106" cy="68" r="26" fill={c.sun} stroke={c.night} strokeWidth={2.6} />
      <Circle cx="106" cy="68" r="20" fill="#FFFAEC" stroke={c.night} strokeWidth={2} />
      <Path
        d="M106 54V68L115 73"
        fill="none"
        stroke={c.night}
        strokeWidth="3"
        strokeLinecap="round"
      />
      <Path
        d="M26 13l2.5 8L36 23l-7.5 2L26 33l-2-8-8-2 8-2z M127 8l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"
        fill={c.violet}
      />
    </Svg>
  );
}
