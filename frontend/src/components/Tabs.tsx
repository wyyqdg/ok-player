export function SectionTabs({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: { key: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="section-tabs" role="group" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          aria-pressed={value === item.key}
          className={value === item.key ? 'active' : ''}
          onClick={() => onChange(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
