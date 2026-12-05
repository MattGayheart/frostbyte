import { THEMES, type Theme } from '../theme/theme.ts'

interface SettingsPanelProps {
  theme: Theme
  onTheme: (theme: Theme) => void
  onDone: () => void
}

/**
 * The Settings panel, opened from the header.
 * So far it holds Appearance. Presets and "what is remembered" join it in stage 5.
 */
export function SettingsPanel({ theme, onTheme, onDone }: SettingsPanelProps) {
  return (
    <section className="card" aria-labelledby="settings-title">
      <div className="panel-head">
        <h2 id="settings-title" className="panel-title">
          Settings
        </h2>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <h3 className="panel-label">Appearance</h3>
      <div className="choices" role="group" aria-label="Appearance">
        {THEMES.map((option) => (
          <button
            key={option.id}
            type="button"
            className="choice"
            aria-pressed={theme === option.id}
            onClick={() => onTheme(option.id)}
          >
            <div className="choice-title">{option.title}</div>
            <div className="choice-sub">{option.sub}</div>
          </button>
        ))}
      </div>
    </section>
  )
}
