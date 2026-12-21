import { Select } from './ui';
import { useViewer, type Scope } from './viewer';

/** Choose whose numbers to see: yours, a household member's, or everyone's. */
export function ScopeSelect({ allowHousehold = true }: { allowHousehold?: boolean }) {
  const { people, scope, setScope, household } = useViewer();
  if (people.length < 2) return null;
  const options = [
    ...people.map((p) => ({
      value: p.userId as Scope,
      label: p.isMe ? `${p.name} (you)` : p.name,
    })),
    ...(allowHousehold && household
      ? [{ value: 'household' as Scope, label: `${household.name}, together` }]
      : []),
  ];
  const value = options.some((o) => o.value === scope) ? scope : people[0].userId;
  return <Select label="Showing" value={value} options={options} onChange={setScope} />;
}
