import { useMemo, useRef, useState } from 'react';
import { sankey, sankeyLeft, sankeyLinkHorizontal } from 'd3-sankey';
import { money } from './format';

const dollars = (v: number) => '$' + Math.round(v).toLocaleString('en-CA');

// Money flow: gross income splits into taxes and take-home, and take-home into
// budget categories. Income is teal and spending is red, after the reference
// chart; taxes are amber and savings green so each kind of outflow reads apart.
// Colors are attributes, not CSS, so exported files match.

type Kind = 'income' | 'tax' | 'spending' | 'saving';
const COLORS: Record<Kind, { node: string; link: string }> = {
  income: { node: '#4D8584', link: '#A0CFD1' },
  tax: { node: '#C7772A', link: '#F2CFA4' },
  spending: { node: '#B45050', link: '#E6AEAE' },
  saving: { node: '#2F8A5B', link: '#AEDCC1' },
};
const INK = '#241F3D';
const SLATE = '#68647C';
const FONT = "'Manrope Variable', Manrope, system-ui, sans-serif";

export type FlowInput = {
  gross: number;
  taxes: number;
  categories: { name: string; amount: number; kind: 'spending' | 'saving' }[];
  /** What take-home left after the categories is called. */
  leftLabel?: string;
};

type N = { name: string; kind: Kind };
type L = { source: number; target: number; value: number };

export function MoneyFlow({ flow, title }: { flow: FlowInput; title: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const width = 980;
  const net = Math.max(0, flow.gross - flow.taxes);
  const planned = flow.categories.filter((c) => c.amount > 0);
  const spent = planned.reduce((a, c) => a + c.amount, 0);
  const left = net - spent;
  const height = Math.max(380, (planned.length + 2) * 34);

  const graph = useMemo(() => {
    const nodes: N[] = [
      { name: 'Gross income', kind: 'income' },
      { name: 'Take-home pay', kind: 'income' },
      { name: 'Taxes', kind: 'tax' },
    ];
    const links: L[] = [];
    if (net > 0) links.push({ source: 0, target: 1, value: net });
    if (flow.taxes > 0) links.push({ source: 0, target: 2, value: flow.taxes });
    // When the plan spends more than take-home, the flow scales to fit and
    // the labels keep the real amounts.
    const scale = spent > net && spent > 0 ? net / spent : 1;
    for (const c of planned) {
      nodes.push({ name: c.name, kind: c.kind });
      links.push({
        source: 1,
        target: nodes.length - 1,
        value: c.amount * scale,
      });
    }
    if (left > 0.005) {
      nodes.push({ name: flow.leftLabel ?? 'Not yet planned', kind: 'income' });
      links.push({ source: 1, target: nodes.length - 1, value: left });
    }
    const layout = sankey<N, L>()
      .nodeWidth(14)
      .nodePadding(20)
      .nodeAlign(sankeyLeft)
      .nodeSort(null)
      .extent([
        [2, 8],
        [width - 230, height - 8],
      ]);
    return layout({
      nodes: nodes.map((n) => ({ ...n })),
      links: links.map((l) => ({ ...l })),
    });
  }, [flow, net, planned, spent, left, height]);

  // Labels show real amounts, as a share of gross income.
  const amountFor = (index: number) => {
    if (index === 0) return flow.gross;
    if (index === 1) return net;
    if (index === 2) return flow.taxes;
    return index - 3 < planned.length ? planned[index - 3].amount : left;
  };
  const pct = (v: number) => (flow.gross ? ((v / flow.gross) * 100).toFixed(1) : '0.0') + '%';
  const path = sankeyLinkHorizontal();

  function download(kind: 'svg' | 'png') {
    const node = svg.current;
    if (!node) return;
    const text = new XMLSerializer().serializeToString(node);
    const name = title.replace(/[^\w-]+/g, '-').toLowerCase();
    const save = (href: string, ext: string) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = `${name}.${ext}`;
      a.click();
    };
    const blob = new Blob([text], { type: 'image/svg+xml' });
    const href = URL.createObjectURL(blob);
    if (kind === 'svg') {
      save(href, 'svg');
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = (width + 48) * 2;
      canvas.height = (height + 100) * 2;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(href);
      save(canvas.toDataURL('image/png'), 'png');
    };
    img.src = href;
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="sankey-wrap">
        <svg
          ref={svg}
          xmlns="http://www.w3.org/2000/svg"
          viewBox={`-24 -20 ${width + 48} ${height + 100}`}
          role="img"
          aria-label={`${title}. Gross income ${money(flow.gross)}: taxes ${money(flow.taxes)}, take-home ${money(net)}${planned.map((c) => `, ${c.name} ${money(c.amount)}`).join('')}.`}
          fontFamily={FONT}
        >
          <rect x={-24} y={-20} width={width + 48} height={height + 100} fill="#FFFFFF" />
          <text x={2} y={22} fontSize={18} fontWeight={800} fill={INK}>
            {title}
          </text>
          <g transform="translate(0, 48)">
            {graph.links.map((l, i) => {
              const target = l.target as unknown as N & { index: number };
              const active = hover === null || hover === i;
              return (
                <path
                  key={i}
                  d={path(l) ?? undefined}
                  fill="none"
                  stroke={COLORS[target.kind].link}
                  strokeOpacity={active ? 0.85 : 0.35}
                  strokeWidth={Math.max(1, l.width ?? 1)}
                  onPointerEnter={() => setHover(i)}
                  onPointerLeave={() => setHover(null)}
                >
                  <title>
                    {`${(l.source as unknown as N).name} → ${target.name}: ${money(amountFor(target.index))}`}
                  </title>
                </path>
              );
            })}
            {graph.nodes.map((n, i) => {
              const x0 = n.x0 ?? 0;
              const x1 = n.x1 ?? 0;
              const y0 = n.y0 ?? 0;
              const y1 = n.y1 ?? 0;
              const value = amountFor(i);
              const mid = (y0 + y1) / 2;
              return (
                <g key={i}>
                  <rect
                    x={x0}
                    y={y0}
                    width={x1 - x0}
                    height={Math.max(1, y1 - y0)}
                    rx={2}
                    fill={COLORS[n.kind].node}
                  />
                  {/* A white halo keeps labels readable where they cross a flow. */}
                  <text
                    x={x1 + 8}
                    y={mid + 4.5}
                    fontSize={13}
                    stroke="#FFFFFF"
                    strokeWidth={4}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                  >
                    <tspan fontWeight={700} fill={INK}>
                      {n.name}
                    </tspan>
                    <tspan fill={SLATE}>{`  ${dollars(value)} (${pct(value)})`}</tspan>
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="row">
        <button type="button" className="button secondary small" onClick={() => download('png')}>
          Download PNG
        </button>
        <button type="button" className="button secondary small" onClick={() => download('svg')}>
          Download SVG
        </button>
        {spent > net && (
          <span className="error small">
            Your plan spends {money(spent - net)} more than your take-home pay.
          </span>
        )}
      </div>
    </div>
  );
}
