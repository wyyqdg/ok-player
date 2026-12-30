import { accountLabel, paired, symbolFor, type Overview, type Profile } from '../types';

export function PairPicker({
  data,
  profile,
  accountId,
  pair,
  onChange,
  onSwap,
  disabled,
}: {
  data: Overview;
  profile: Profile;
  accountId: string;
  pair: string[];
  onChange: (value: string[]) => void;
  onSwap?: () => void;
  disabled: boolean;
}) {
  if (!paired(profile)) return null;
  return (
    <div className="pair-fields">
      {['一起听房主', '一起听成员'].map((label, index) => {
        if (index === 0 && profile === 'together') return null;
        const other = pair[1 - index];
        const value = pair[index];
        const options = data.accounts.filter((entry) => entry.id !== accountId && entry.bound);
        return (
          <label className="field" key={label}>
            {label}
            <select
              aria-label={label}
              value={value}
              disabled={disabled}
              onChange={(event) => {
                const next = [...pair];
                if (event.target.value === other) next[1 - index] = value;
                next[index] = event.target.value;
                onChange(next);
              }}
            >
              {!options.some((entry) => entry.id === value) && (
                <option value={value} disabled>
                  {value ? symbolFor(value) + ' · 未绑定' : '请选择账号'}
                </option>
              )}
              {options.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {accountLabel(entry)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {(profile === 'full' || onSwap) && (
        <button
          className="link-button"
          type="button"
          disabled={
            disabled ||
            !pair.every((id) => data.accounts.some((entry) => entry.id === id && entry.bound))
          }
          onClick={onSwap ?? (() => onChange([pair[1], pair[0]]))}
        >
          交换房主与成员
        </button>
      )}
    </div>
  );
}

export function AccountPicker({
  data,
  ids,
  onChange,
  disabled,
  single,
  label = '执行账号',
  name = 'manual-account',
}: {
  data: Overview;
  ids: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
  single: boolean;
  label?: string;
  name?: string;
}) {
  const accounts = data.accounts.filter((entry) => entry.bound);
  if (!accounts.length) return null;
  const all = accounts.every((entry) => ids.includes(entry.id));
  return (
    <fieldset disabled={disabled}>
      <legend>
        {label} · 已选 {ids.length}
      </legend>
      <div className="account-choices">
        {accounts.map((entry) => (
          <label key={entry.id} className={ids.includes(entry.id) ? 'chosen' : ''}>
            <input
              type={single ? 'radio' : 'checkbox'}
              name={name}
              value={entry.id}
              checked={ids.includes(entry.id)}
              onChange={(event) =>
                onChange(
                  single
                    ? [entry.id]
                    : event.target.checked
                      ? [...ids, entry.id]
                      : ids.filter((id) => id !== entry.id),
                )
              }
            />
            <span>{accountLabel(entry)}</span>
          </label>
        ))}
      </div>
      {!single && accounts.length > 1 && (
        <button
          type="button"
          className="link-button"
          onClick={() => onChange(all ? [] : accounts.map((entry) => entry.id))}
        >
          {all ? '清空选择' : '全选账号'}
        </button>
      )}
    </fieldset>
  );
}
