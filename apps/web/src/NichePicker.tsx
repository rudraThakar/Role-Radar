import type { NicheSummary } from "./api.js";

interface NichePickerProps {
  options: NicheSummary[];
  selected: string[];
  onToggle: (niche: string) => void;
}

/** Niches grouped by field, collapsed so a long list stays scannable. */
export function NichePicker({ options, selected, onToggle }: NichePickerProps): JSX.Element {
  const groups = [...new Set(options.map((option) => option.group))];
  return (
    <fieldset className="niche-picker">
      <legend>Niches (optional): only show jobs in these</legend>
      {groups.map((group) => {
        const members = options.filter((option) => option.group === group);
        const chosen = members.filter((option) => selected.includes(option.niche)).length;
        return (
          <details key={group} open={chosen > 0 || undefined}>
            <summary>
              {group}
              {chosen > 0 && ` (${chosen} selected)`}
            </summary>
            <div className="toggle-group">
              {members.map((option) => (
                <label key={option.niche}>
                  <input checked={selected.includes(option.niche)} onChange={() => onToggle(option.niche)} type="checkbox" />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
          </details>
        );
      })}
    </fieldset>
  );
}
