import { useId } from "react";
import { setAppearance, useAppearance, type Appearance } from "../../shared/appearance";

const options = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const satisfies ReadonlyArray<{ value: Appearance; label: string }>;

export function AppearanceSettingsSection() {
  const appearance = useAppearance();
  const name = useId();

  return (
    <div className="settings-section">
      <div className="settings-section-header"><h2>Appearance</h2></div>
      <fieldset className="settings-card settings-appearance">
        <legend className="settings-card-title">Theme</legend>
        <div className="settings-appearance-options">
          {options.map(({ value, label }) => (
            <label className="settings-appearance-option" key={value}>
              <input type="radio" name={name} value={value} checked={appearance === value}
                onChange={() => setAppearance(value)} />
              <span className="settings-theme-preview" data-preview-theme={value} aria-hidden="true" />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
