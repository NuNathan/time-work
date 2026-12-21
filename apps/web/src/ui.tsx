import { useRef, useState, type CSSProperties, type ReactNode } from 'react';

const paths = {
  overview: (
    <>
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </>
  ),
  workplaces: (
    <>
      <rect x="2" y="7" width="20" height="14" rx="2" />
      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
    </>
  ),
  taxes: (
    <>
      <line x1="19" y1="5" x2="5" y2="19" />
      <circle cx="6.5" cy="6.5" r="2.5" />
      <circle cx="17.5" cy="17.5" r="2.5" />
    </>
  ),
  budget: (
    <>
      <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
      <path d="M22 12A10 10 0 0 0 12 2v10z" />
    </>
  ),
  flow: (
    <>
      <path d="M3 12h6" />
      <path d="M9 12c4 0 5-6 12-6" />
      <path d="M9 12c4 0 5 6 12 6" />
    </>
  ),
  household: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  account: (
    <>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  signOut: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </>
  ),
  x: (
    <>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>
  ),
  download: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </>
  ),
  upload: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </>
  ),
  left: <polyline points="15 18 9 12 15 6" />,
  right: <polyline points="9 18 15 12 9 6" />,
  down: <polyline points="6 9 12 15 18 9" />,
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </g>
  ),
  wallet: (
    <>
      <path d="M19 8V4a1 1 0 0 0-1.2-1L5 5.5A2.5 2.5 0 0 0 3 8v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a1 1 0 0 0-1-1H3" />
      <path d="M21 12h-4a2 2 0 0 0 0 4h4" />
    </>
  ),
  savings: (
    <>
      <path d="M5 8a9 9 0 0 1 10-2l4-2-1 4q1.5 1 2 3h2v5h-3l-2 2v3h-3v-2H9v2H6v-4a7 7 0 0 1-2-6 5 5 0 0 1 1-3ZM4 12q-3 0-3-3M9 8h3M16 11h.1" />
    </>
  ),
  edit: <path d="M15 5l4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15Z" />,
  bank: (
    <>
      <path d="M3 10h18L12 4Z" />
      <line x1="5" y1="10" x2="5" y2="18" />
      <line x1="10" y1="10" x2="10" y2="18" />
      <line x1="14" y1="10" x2="14" y2="18" />
      <line x1="19" y1="10" x2="19" y2="18" />
      <line x1="3" y1="21" x2="21" y2="21" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
      <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
      <polyline points="21 3 21 8 16 8" />
      <polyline points="3 21 3 16 8 16" />
    </>
  ),
  check: <polyline points="20 6 9 17 4 12" />,
  card: (
    <>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <line x1="2.5" y1="10" x2="21.5" y2="10" />
      <line x1="6" y1="15" x2="10" y2="15" />
    </>
  ),
  loan: (
    <>
      <path d="M6 3h9l4 4v14H6Z" />
      <path d="M15 3v4h4" />
      <line x1="9" y1="12" x2="16" y2="12" />
      <line x1="9" y1="16" x2="14" y2="16" />
    </>
  ),
  trend: (
    <>
      <polyline points="3 17 9 11 13 15 21 7" />
      <polyline points="15 7 21 7 21 13" />
    </>
  ),
  retire: (
    <>
      <path d="M4 18h16" />
      <path d="M7 18a5 5 0 0 1 10 0" />
      <line x1="12" y1="6" x2="12" y2="9" />
      <line x1="5.5" y1="10.5" x2="7.5" y2="12" />
      <line x1="18.5" y1="10.5" x2="16.5" y2="12" />
      <line x1="8" y1="21" x2="16" y2="21" />
    </>
  ),
  plus: (
    <>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </>
  ),
};
export type IconName = keyof typeof paths;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export function Logo() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <path
        d="M19.8 4 A16 16 0 1 0 36 20"
        stroke="#9F8BFF"
        strokeWidth="5.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M12 19L20 25L30 10"
        fill="none"
        stroke="#9F8BFF"
        strokeWidth="5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx="31" cy="8" r="5.5" fill="#FFAF54" />
    </svg>
  );
}

export function Tabs<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select<T extends string>({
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
    <label className="select">
      {label}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Stat({
  label,
  value,
  note,
  className = 'stat',
}: {
  label: string;
  value: string;
  note?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <span className="label">{label}</span>
      <span className="value">{value}</span>
      {note && <span className="note">{note}</span>}
    </div>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {children && <p className="muted">{children}</p>}
    </header>
  );
}

export function Legend({ items }: { items: { label: string; color: string; line?: boolean }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label}>
          <i className={'swatch' + (i.line ? ' line' : '')} style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export type TipRow = { color: string; label: string; value: string };
export type TipContent = { title: string; rows: TipRow[] };

/** A tooltip positioned inside a chart's container. */
export function useTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<(TipContent & { x: number; y: number }) | null>(null);
  function show(target: Element, content: TipContent) {
    const outer = box.current?.getBoundingClientRect();
    const mark = target.getBoundingClientRect();
    if (!outer) return;
    const x = mark.left + mark.width / 2 - outer.left;
    setTip({
      ...content,
      x: Math.min(Math.max(x, 80), outer.width - 80),
      y: mark.top - outer.top,
    });
  }
  const node = tip && (
    <div
      className="tooltip"
      role="status"
      style={{
        left: tip.x,
        top: tip.y,
        transform: 'translate(-50%, calc(-100% - 10px))',
      }}
    >
      <span className="t-title">{tip.title}</span>
      {tip.rows.map((r) => (
        <span className="t-row" key={r.label}>
          <i className="key" style={{ background: r.color }} />
          <span>{r.label}</span>
          <b>{r.value}</b>
        </span>
      ))}
    </div>
  );
  return { box, show, hide: () => setTip(null), node };
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** An error message, or nothing when there is none. */
export function ErrorText({ text, children }: { text?: string; children?: ReactNode }) {
  const body = children ?? text;
  return body ? (
    <p className="error small" role="alert">
      {body}
    </p>
  ) : null;
}

/** A labelled form control. */
export function Field({
  label,
  className,
  style,
  children,
}: {
  label: ReactNode;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <label className={className ? `field ${className}` : 'field'} style={style}>
      {label}
      {children}
    </label>
  );
}

/** A page section with a heading, an optional note and actions on the right. */
export function Panel({
  title,
  icon,
  note,
  action,
  className,
  children,
}: {
  title?: ReactNode;
  icon?: IconName;
  note?: ReactNode;
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={className ? `panel ${className}` : 'panel'}>
      {title !== undefined && (
        <div className="panel-head">
          <h2>
            {icon && <Icon name={icon} size={18} />}
            {icon && ' '}
            {title}
          </h2>
          {note !== undefined && <span className="muted small">{note}</span>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
