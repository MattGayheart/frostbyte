import { useEffect, useState, type FormEvent } from 'react'
import { getSettings, saveSettings, type Health, type Settings } from '../api.ts'
import { THEMES, type Theme } from '../theme/theme.ts'

interface SettingsPanelProps {
  theme: Theme
  onTheme: (theme: Theme) => void
  health: Health | null
  onDone: () => void
}

/**
 * The Settings panel, opened from the header.
 * So far it holds Appearance, the port and the helper tools. Presets and
 * "what is remembered" join it in stage 5.
 */
export function SettingsPanel({ theme, onTheme, health, onDone }: SettingsPanelProps) {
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
      <PortSetting />
      {health && (
        <>
          <h3 className="panel-label">Helper tools</h3>
          <ul className="tool-list">
            {[health.tools.ytdlp, health.tools.ffmpeg].map((tool) => (
              <li key={tool.key}>
                <span className="tool-name">{tool.name}</span>{' '}
                <span className="tool-version">
                  {tool.state === 'ready' ? tool.version : tool.state === 'broken' ? 'Not working' : 'Not installed yet'}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

const address = (port: number) => `http://localhost:${port}`

/** The port FrostByte listens on. A change is used the next time FrostByte starts. */
function PortSetting() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getSettings()
      .then((answer) => {
        if (!alive) return
        setSettings(answer)
        setDraft(String(answer.port))
      })
      .catch(() => {
        if (alive) setProblem('Could not load this setting. Close Settings and open it again.')
      })
    return () => {
      alive = false
    }
  }, [])

  if (!settings) {
    return (
      <>
        <h3 className="panel-label">Port</h3>
        {problem ? (
          <p className="field-problem" role="alert">
            {problem}
          </p>
        ) : (
          <p className="note">Loading…</p>
        )}
      </>
    )
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!settings) return
    setMessage(null)
    setProblem(null)
    const port = Number(draft.trim())
    if (!Number.isInteger(port) || port < settings.min_port || port > settings.max_port) {
      setProblem(`Choose a port from ${settings.min_port} to ${settings.max_port}.`)
      return
    }
    setSaving(true)
    try {
      const answer = await saveSettings({ port })
      setSettings(answer)
      setDraft(String(answer.port))
      setMessage(
        answer.port === answer.running_port
          ? `Saved. FrostByte will keep using port ${answer.port}.`
          : `Saved. Restart FrostByte to use it, then open ${address(answer.port)}.`,
      )
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save the port.')
    } finally {
      setSaving(false)
    }
  }

  const unchanged = draft.trim() === String(settings.port)

  return (
    <form className="field-form" onSubmit={save} noValidate>
      <label className="panel-label" htmlFor="port">
        Port
      </label>
      <p className="note">
        FrostByte is answering at <strong>{address(settings.running_port)}</strong>. Change the port only if another
        program needs {settings.running_port}. The usual one is {settings.default_port}.
      </p>
      <div className="field-row">
        <input
          id="port"
          className="field field-short"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={draft}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'port-problem' : undefined}
          onChange={(event) => {
            setDraft(event.target.value)
            setMessage(null)
            setProblem(null)
          }}
        />
        <button type="submit" className="button button-secondary" disabled={saving || unchanged}>
          {saving ? 'Saving…' : 'Save port'}
        </button>
      </div>
      {problem && (
        <p id="port-problem" className="field-problem" role="alert">
          {problem}
        </p>
      )}
      {message && (
        <p className="note" role="status">
          {message}
        </p>
      )}
    </form>
  )
}
