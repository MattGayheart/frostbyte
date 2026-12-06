import { useEffect, useState, type FormEvent } from 'react'
import { getSettings, isBusy, saveSettings, type Health, type Settings } from '../api.ts'
import { THEMES } from '../theme/theme.ts'
import type { Memory } from '../useMemory.ts'
import { PhoneAccess } from './PhoneAccess.tsx'
import { SaveLocations } from './SaveLocations.tsx'

interface SettingsPanelProps {
  memory: Memory
  health: Health | null
  /** Fetch the newest yt-dlp. Resolves to a reason when it cannot start. */
  onUpdate: () => Promise<string | null>
  onDone: () => void
}

/**
 * The Settings panel, opened from the header: where files are saved,
 * Appearance, phones and tablets, what is remembered, the port and the helper tools.
 */
export function SettingsPanel({ memory, health, onUpdate, onDone }: SettingsPanelProps) {
  const { theme, setTheme: onTheme } = memory
  return (
    <section className="card" aria-labelledby="settings-title" id="settings-panel" tabIndex={-1}>
      <div className="panel-head">
        <h2 id="settings-title" className="panel-title">
          Settings
        </h2>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <SaveLocations memory={memory} computer={health ? health.saving_to.computer : null} />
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
      <PhoneAccess computer={health ? health.saving_to.computer : null} />
      <Remembered />
      <PortSetting />
      {health && <HelperTools health={health} onUpdate={onUpdate} />}
    </section>
  )
}

/** What FrostByte keeps between visits, and what starts fresh. */
function Remembered() {
  return (
    <div className="remembered">
      <div className="remembered-list">
        <h3 className="remembered-title">Remembered between visits</h3>
        <ul>
          <li>Your last settings: format, extras, splitting, folder and file layout, clean-ups, find and replace, and whether the details go inside the file</li>
          <li>Your save locations</li>
          <li>The theme and these settings</li>
          <li>The Downloads list, including anything that failed</li>
        </ul>
      </div>
      <div className="remembered-list">
        <h3 className="remembered-title">Starts fresh each time</h3>
        <ul>
          <li>The link you pasted</li>
          <li>Which videos you ticked</li>
          <li>Names and details you typed by hand for one download</li>
          <li>An exact format picked from the full list</li>
        </ul>
      </div>
    </div>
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

/** The two helper tools and their versions, and "Update downloader" for yt-dlp. */
function HelperTools({ health, onUpdate }: { health: Health; onUpdate: () => Promise<string | null> }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const ytdlp = health.tools.ytdlp
  const progress = ytdlp.download
  const busy = isBusy(ytdlp)
  const custom = ytdlp.source === 'custom'
  const percent = progress.total > 0 ? Math.floor((progress.received / progress.total) * 100) : null

  async function update() {
    setProblem(null)
    setAsked(true)
    setProblem(await onUpdate())
  }

  let line: string | null = null
  if (busy) line = progress.state === 'waiting' ? 'Checking for a newer yt-dlp…' : `Downloading yt-dlp…${percent !== null ? ` ${percent}%` : ''}`
  else if (asked && progress.state === 'done' && progress.note) line = progress.note
  else if (ytdlp.update_available && ytdlp.latest) line = `A newer yt-dlp is out: ${ytdlp.latest}.`

  return (
    <>
      <h3 className="panel-label">Helper tools</h3>
      <ul className="tool-list">
        {[ytdlp, health.tools.ffmpeg].map((tool) => (
          <li key={tool.key}>
            <span className="tool-name">{tool.name}</span>{' '}
            <span className="tool-version">
              {tool.state === 'ready' ? tool.version : tool.state === 'broken' ? 'Not working' : 'Not installed yet'}
            </span>
          </li>
        ))}
      </ul>
      <p className="note">
        yt-dlp does the downloading. Sites change often and yt-dlp keeps up with them, so if links stop working, update
        it.
      </p>
      <div className="field-row">
        <button
          type="button"
          className={ytdlp.update_available ? 'button button-primary' : 'button button-secondary'}
          disabled={busy || custom || ytdlp.state === 'missing'}
          onClick={() => void update()}
        >
          {busy ? 'Updating…' : 'Update downloader'}
        </button>
      </div>
      {custom && <p className="note">FrostByte is using your own copy of yt-dlp. Update that copy yourself.</p>}
      {line && (
        <p className={ytdlp.update_available && !busy && !asked ? 'note tone-warn' : 'note'} role="status">
          {line}
        </p>
      )}
      {asked && progress.state === 'failed' && progress.error && (
        <p className="field-problem" role="alert">
          {progress.error}
        </p>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}
