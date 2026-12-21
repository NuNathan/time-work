import { useLayoutEffect, useRef, useState } from 'react';
import { Legend, useTip } from './ui';
import { moneyTick } from './format';

// Hand-built SVG charts. Specs follow the data-viz rules used across the app:
// thin marks, 4px rounded data ends square at the baseline, 2px surface gaps
// between stacked segments, hairline grid, a tooltip on every mark, and a
// table view so nothing depends on hovering.

export type Series = { key: string; label: string; color: string };
/** A second measure drawn as a line over the columns, on its own right-hand axis. */
export type Overlay = {
  label: string;
  /** One value per column. */
  values: number[];
  format: (value: number) => string;
  tick: (value: number) => string;
  color: string;
};
export type Column = {
  key: string;
  label: string;
  title: string;
  values: Record<string, number>;
};

function niceMax(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * power >= value) return step * power;
  return 10 * power;
}

/**
 * The drawn width of an SVG in CSS pixels, so its viewBox matches the screen
 * and axis text stays at its CSS size instead of scaling with the chart.
 */
function useWidth(fallback: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });
  return [ref, width] as const;
}

/** A rect with 4px rounded top corners and a square base. */
function topRounded(x: number, y: number, w: number, h: number, r = 4) {
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function ColumnChart({
  columns,
  series,
  format,
  tick = moneyTick,
  height = 260,
  caption,
  line,
  axisLabel,
}: {
  columns: Column[];
  series: Series[];
  format: (value: number) => string;
  tick?: (value: number) => string;
  height?: number;
  caption: string;
  line?: Overlay;
  /** What the left axis measures, shown above it when there's a line. */
  axisLabel?: string;
}) {
  const { box, show, hide, node } = useTip();
  const [table, setTable] = useState(false);
  const [svg, width] = useWidth(720);
  const left = 56;
  const right = line ? 48 : 0;
  const bottom = 26;
  const top = line ? 26 : 8;
  const plotH = height - bottom - top;
  const plotRight = width - right;
  const totals = columns.map((c) => series.reduce((sum, s) => sum + (c.values[s.key] ?? 0), 0));
  const max = niceMax(Math.max(0, ...totals));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const band = (plotRight - left) / Math.max(columns.length, 1);
  const barW = Math.min(28, band * 0.56);
  const y = (v: number) => top + plotH - (v / max) * plotH;
  // The line's own scale. Too few units to split into whole steps reads as 0–4.
  const lineMax = line ? Math.max(4, niceMax(Math.max(0, ...line.values))) : 1;
  const yLine = (v: number) => top + plotH - (v / lineMax) * plotH;
  const center = (i: number) => left + i * band + band / 2;
  const linePath = line
    ?.values.map((v, i) => `${i ? 'L' : 'M'}${center(i).toFixed(1)},${yLine(v).toFixed(1)}`)
    .join('');
  const lineRow = (i: number) =>
    line ? [{ color: line.color, label: line.label, value: line.format(line.values[i] ?? 0) }] : [];
  // Text keeps its size on narrow charts, so label every month only when ~30px fits each.
  const labelEvery = Math.max(Math.ceil(columns.length / 12), Math.ceil(30 / band));
  return (
    <div className="chart" ref={box}>
      {(series.length > 1 || line) && (
        <Legend
          items={[
            ...series,
            ...(line ? [{ label: line.label, color: line.color, line: true }] : []),
          ]}
        />
      )}
      {table ? (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table>
            <caption className="muted small" style={{ textAlign: 'left', marginBottom: 8 }}>
              {caption}
            </caption>
            <thead>
              <tr>
                <th>Period</th>
                {series.map((s) => (
                  <th className="r" key={s.key}>
                    {s.label}
                  </th>
                ))}
                {series.length > 1 && <th className="r">Total</th>}
                {line && <th className="r">{line.label}</th>}
              </tr>
            </thead>
            <tbody>
              {columns.map((c, i) => (
                <tr key={c.key}>
                  <td>{c.title}</td>
                  {series.map((s) => (
                    <td className="r" key={s.key}>
                      {format(c.values[s.key] ?? 0)}
                    </td>
                  ))}
                  {series.length > 1 && <td className="r">{format(totals[i])}</td>}
                  {line && <td className="r">{line.format(line.values[i] ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <svg
          ref={svg}
          viewBox={`0 0 ${width} ${height}`}
          height={height}
          role="img"
          aria-label={caption}
          style={{ marginTop: series.length > 1 || line ? 14 : 0 }}
        >
          {line && (
            <>
              <text x={left - 10} y={10} textAnchor="end" className="axis-title">
                {axisLabel ?? 'Pay'}
              </text>
              <text x={plotRight + 10} y={10} className="axis-title" style={{ fill: line.color }}>
                {line.label}
              </text>
              {ticks.map((_, k) => {
                const v = (k / 4) * lineMax;
                return (
                  <text key={'r' + k} x={plotRight + 10} y={yLine(v) + 4} className="num" style={{ fill: line.color }}>
                    {line.tick(v)}
                  </text>
                );
              })}
            </>
          )}
          {ticks.map((t) => (
            <g key={t}>
              <line className="axis-line" x1={left} x2={plotRight} y1={y(t)} y2={y(t)} />
              <text x={left - 10} y={y(t) + 4} textAnchor="end" className="num">
                {tick(t)}
              </text>
            </g>
          ))}
          {columns.map((c, i) => {
            const x = left + i * band + (band - barW) / 2;
            let acc = 0;
            const parts = series
              .map((s) => ({ s, v: c.values[s.key] ?? 0 }))
              .filter((p) => p.v > 0);
            return (
              <g key={c.key}>
                {parts.map((p, j) => {
                  const y0 = y(acc);
                  acc += p.v;
                  const y1 = y(acc);
                  const last = j === parts.length - 1;
                  // 2px surface gap between stacked segments
                  const h = Math.max(0, y0 - y1 - (j > 0 ? 2 : 0));
                  return last ? (
                    <path key={p.s.key} d={topRounded(x, y1, barW, h)} fill={p.s.color} />
                  ) : (
                    <rect key={p.s.key} x={x} y={y1} width={barW} height={h} fill={p.s.color} />
                  );
                })}
                {i % labelEvery === 0 && (
                  <text x={x + barW / 2} y={height - 6} textAnchor="middle">
                    {c.label}
                  </text>
                )}
                <rect
                  className="hit"
                  x={left + i * band}
                  y={top}
                  width={band}
                  height={plotH}
                  tabIndex={0}
                  aria-label={`${c.title}: ${format(totals[i])}${line ? `, ${line.label.toLowerCase()} ${line.format(line.values[i] ?? 0)}` : ''}`}
                  onPointerEnter={(e) =>
                    show(e.currentTarget, {
                      title: c.title,
                      rows: [
                        ...series
                          .filter((s) => (c.values[s.key] ?? 0) > 0)
                          .map((s) => ({
                            color: s.color,
                            label: s.label,
                            value: format(c.values[s.key]),
                          })),
                        ...(series.length > 1
                          ? [
                              {
                                color: 'transparent',
                                label: 'Total',
                                value: format(totals[i]),
                              },
                            ]
                          : []),
                        ...lineRow(i),
                      ],
                    })
                  }
                  onFocus={(e) =>
                    show(e.currentTarget, {
                      title: c.title,
                      rows: [
                        {
                          color: 'transparent',
                          label: 'Total',
                          value: format(totals[i]),
                        },
                        ...lineRow(i),
                      ],
                    })
                  }
                  onPointerLeave={hide}
                  onBlur={hide}
                />
              </g>
            );
          })}
          <line className="axis-line" x1={left} x2={plotRight} y1={y(0)} y2={y(0)} stroke="#d6d2e4" />
          {line && linePath && (
            <g className="overlay" pointerEvents="none">
              <path d={linePath} fill="none" stroke="#fff" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
              <path d={linePath} fill="none" stroke={line.color} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
              {line.values.map((v, i) => (
                <circle key={i} cx={center(i)} cy={yLine(v)} r={3.5} fill={line.color} stroke="#fff" strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
      )}
      {node}
      <button
        type="button"
        className="button quiet small"
        style={{ marginTop: 6 }}
        onClick={() => setTable(!table)}
      >
        {table ? 'Show chart' : 'Show table'}
      </button>
    </div>
  );
}

/** One whole split into parts, with shares printed where they fit. */
export function SegmentedBar({
  parts,
}: {
  parts: { label: string; value: number; color: string; ink: string }[];
}) {
  const sum = parts.reduce((a, p) => a + Math.max(0, p.value), 0) || 1;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div
        className="segbar"
        role="img"
        aria-label={parts.map((p) => `${p.label} ${Math.round((p.value / sum) * 100)}%`).join(', ')}
      >
        {parts
          .filter((p) => p.value > 0)
          .map((p) => {
            const share = p.value / sum;
            return (
              <div
                key={p.label}
                title={`${p.label}: ${Math.round(share * 100)}%`}
                style={{
                  flex: `${share} 1 0`,
                  background: p.color,
                  color: p.ink,
                }}
              >
                {share > 0.07 ? Math.round(share * 100) + '%' : ''}
              </div>
            );
          })}
      </div>
      <Legend items={parts.map((p) => ({ label: p.label, color: p.color }))} />
    </div>
  );
}

/**
 * How much of a budget line's plan is used, drawn so that overspending shows
 * its size. The plan fills the first 1/scale of the track; anything past it
 * runs on as a hatched overrun, so $15 over and $800 over no longer look the
 * same. Rows that are compared share one `scale` (see `paceScale`).
 */
export function PaceBar({
  used,
  planned,
  pace,
  tone,
  scale = 1,
}: {
  used: number;
  planned: number;
  /** How far through the month it is, 0 to 1. Omit for no pace mark. */
  pace?: number;
  tone: 'ok' | 'ahead' | 'over' | 'idle';
  scale?: number;
}) {
  const pct = (f: number) => `${Math.max(0, Math.min(1, f)) * 100}%`;
  const planEnd = planned > 0 ? 1 / scale : 0;
  const ratio = planned > 0 ? used / planned : 0;
  const overrun = planned > 0 ? (Math.min(ratio, scale) - 1) / scale : used > 0 ? 1 : 0;
  const clipped = planned > 0 ? ratio > scale : used > 0;
  return (
    <span className={'pace-bar ' + tone + (clipped ? ' clipped' : '')} aria-hidden="true">
      {planned > 0 && (
        <span className="pace-plan" style={{ width: pct(planEnd) }}>
          <span className="pace-fill" style={{ width: pct(ratio) }} />
        </span>
      )}
      {overrun > 0 && (
        <span
          className="pace-over"
          style={{ left: planned > 0 ? `calc(${pct(planEnd)} + 2px)` : 0, width: pct(overrun) }}
        />
      )}
      {planned > 0 && pace !== undefined && (
        <span className="pace-mark" style={{ left: pct(pace * planEnd) }} />
      )}
    </span>
  );
}

/** One scale for a set of PaceBars: the biggest overrun, from 1× to 3× the plan. */
export function paceScale(lines: { used: number; planned: number }[]) {
  const worst = Math.max(1, ...lines.filter((l) => l.planned > 0).map((l) => l.used / l.planned));
  return Math.min(3, worst);
}
