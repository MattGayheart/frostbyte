import { useEffect, useState, type FormEvent } from 'react'
import { getSettings, isBusy, saveSettings, type DataKind, type Health, type Settings } from '../api.ts'
import { THEMES } from '../theme/theme.ts'
import type { Memory } from '../useMemory.ts'
import { ClearData } from './ClearData.tsx'
import { PhoneAccess } from './PhoneAccess.tsx'
import { SaveLocations } from './SaveLocations.tsx'
import { SigninSetting } from './SigninSetting.tsx'

interface SettingsPanelProps {
  memory: Memory
  health: Health | null
  /** Fetch the newest yt-dlp. Resolves to a reason when it cannot start. */
  onUpdate: () => Promise<string | null>
  /** Ask the server for its status again, after a change it reports on. */
  onHealthChanged: () => void
  onDone: () => void
}

/**
 * The Settings panel, opened from the header: where files are saved,
 * Appearance, browser sign-in, phones and tablets, the port, new versions and the helper tools.
 */
export function SettingsPanel({ memory, health, onUpdate, onHealthChanged, onDone }: SettingsPanelProps) {
  const { theme, setTheme: onTheme } = memory
  // Clearing phone access remounts that section, so it shows the switch off and no PIN.
  const [phonesCleared, setPhonesCleared] = useState(0)
  // Clearing the last settings also turns browser sign-in off.
  const [settingsCleared, setSettingsCleared] = useState(0)

  function cleared(items: DataKind[]) {
    if (items.some((item) => item === 'settings' || item === 'places')) void memory.reload()
    if (items.includes('settings')) setSettingsCleared((n) => n + 1)
    if (items.includes('phones')) setPhonesCleared((n) => n + 1)
  }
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
      <SaveLocations memory={memory} computer={health ? health.saving_to.computer : null} here={health?.here ?? false} />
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
      <SigninSetting key={settingsCleared} here={health?.here ?? false} />
      <PhoneAccess key={phonesCleared} computer={health ? health.saving_to.computer : null} />
      <PortSetting />
      {health && <NewVersions health={health} onChanged={onHealthChanged} />}
      {health && <HelperTools health={health} onUpdate={onUpdate} />}
      <ClearData onCleared={cleared} />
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

/** The helper tools and their versions, and "Update downloader" for yt-dlp. */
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
        {[ytdlp, health.tools.ffmpeg, health.tools.deno].map((tool) => (
          <li key={tool.key}>
            <span className="tool-name">{tool.name}</span>{' '}
            <span className="tool-version">
              {tool.state === 'ready' ? tool.version : tool.state === 'broken' ? 'Not working' : 'Not installed yet'}
            </span>
          </li>
        ))}
      </ul>
      <p className="note">
        yt-dlp does the downloading, and deno answers the JavaScript checks YouTube uses. Sites change often and yt-dlp
        keeps up with them, so if links stop working, update it.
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

/** "Tell me when a new FrostByte is out": FrostByte looks once a day, and says so at the top of the page. */
function NewVersions({ health, onChanged }: { health: Health; onChanged: () => void }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getSettings()
      .then((answer) => alive && setOn(answer.check_updates))
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function flip() {
    if (on === null) return
    setProblem(null)
    setSaving(true)
    try {
      const answer = await saveSettings({ check_updates: !on })
      setOn(answer.check_updates)
      onChanged()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  const update = health.app.update
  return (
    <section aria-labelledby="versions-title">
      <h3 id="versions-title" className="panel-label">
        New versions
      </h3>
      <div className="extra-row">
        <div className="extra-text">
          <div id="check-updates" className="extra-title">
            Tell me when a new FrostByte is out
          </div>
          <div id="check-updates-sub" className="extra-sub">
            FrostByte looks once a day. You have {health.app.version}.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={on ?? false}
          aria-labelledby="check-updates"
          aria-describedby="check-updates-sub"
          disabled={on === null || saving || !health.here}
          onClick={() => void flip()}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {on && update && (
        <p className="note" role="status">
          FrostByte {update.version} is out.{' '}
          <a href={update.url} target="_blank" rel="noreferrer">
            See what’s new
          </a>
        </p>
      )}
      {!health.here && <p className="note">Change this on the computer running FrostByte.</p>}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
