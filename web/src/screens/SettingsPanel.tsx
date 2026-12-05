import { useEffect, useState, type FormEvent } from 'react'
import { getSettings, isBusy, saveSettings, type Health, type Preset, type Settings } from '../api.ts'
import { BinIcon, PencilIcon } from '../components/icons.tsx'
import { describeSetup, matchPreset, presetDescription, presetName } from '../presets/setup.ts'
import { THEMES } from '../theme/theme.ts'
import type { Memory } from '../useMemory.ts'
import { PhoneAccess } from './PhoneAccess.tsx'
import { PresetStatus } from './PresetCard.tsx'

interface SettingsPanelProps {
  memory: Memory
  health: Health | null
  /** Fetch the newest yt-dlp. Resolves to a reason when it cannot start. */
  onUpdate: () => Promise<string | null>
  onDone: () => void
}

/**
 * The Settings panel, opened from the header: Appearance, presets, phones and
 * tablets, what is remembered, the port and the helper tools.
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
      <PresetManager memory={memory} />
      <PhoneAccess />
      <Remembered />
      <PortSetting />
      {health && <HelperTools health={health} onUpdate={onUpdate} />}
    </section>
  )
}

/** One compact row per preset: tap to use it, the pencil to rename or describe it, the bin to delete it. */
function PresetManager({ memory }: { memory: Memory }) {
  const [editing, setEditing] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null)
  const match = matchPreset(memory.setup, memory.presets)
  const only = memory.presets.length < 2

  async function remove(preset: Preset) {
    setProblem(null)
    try {
      await memory.deletePreset(preset.id)
      if (editing === preset.id) setEditing(null)
    } catch (error) {
      setProblem({ id: preset.id, text: error instanceof Error ? error.message : 'The preset was not deleted.' })
    }
  }

  return (
    <>
      <h3 className="panel-label">Presets</h3>
      <p className="note">FrostByte always reopens with the settings you used last. Rename, describe or remove your presets here.</p>
      <div className="preset-list">
        {memory.presets.map((preset) => {
          const inUse = match?.id === preset.id
          const open = editing === preset.id
          return (
            <div key={preset.id} className="preset-entry">
              <div className="preset-entry-row">
                <button
                  type="button"
                  className="place-choice"
                  aria-pressed={inUse}
                  onClick={() => memory.applyPreset(preset)}
                >
                  <span className="place-dot" aria-hidden="true" />
                  <span className="place-text">
                    <span className="place-name">{presetName(preset)}</span>
                    <span className="place-sub">{presetDescription(preset, memory.places)}</span>
                  </span>
                  {inUse && <span className="place-tag">In use</span>}
                </button>
                <button
                  type="button"
                  className="icon-button icon-button-tall"
                  aria-label={`Rename or describe ${presetName(preset)}`}
                  aria-expanded={open}
                  onClick={() => setEditing(open ? null : preset.id)}
                >
                  <PencilIcon />
                </button>
                <button
                  type="button"
                  className="icon-button icon-button-tall"
                  aria-label={`Delete the preset ${presetName(preset)}`}
                  disabled={only}
                  onClick={() => void remove(preset)}
                >
                  <BinIcon />
                </button>
              </div>
              {open && <PresetEditor memory={memory} preset={preset} onDone={() => setEditing(null)} />}
              {problem?.id === preset.id && (
                <p className="field-problem" role="alert">
                  {problem.text}
                </p>
              )}
            </div>
          )
        })}
      </div>
      <PresetStatus memory={memory} />
    </>
  )
}

function PresetEditor({ memory, preset, onDone }: { memory: Memory; preset: Preset; onDone: () => void }) {
  const [name, setName] = useState(preset.name)
  const [description, setDescription] = useState(preset.description)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (name.trim() === preset.name && description.trim() === preset.description) {
      onDone()
      return
    }
    if (!name.trim()) {
      setProblem('Give the preset a name.')
      return
    }
    setSaving(true)
    setProblem(null)
    try {
      await memory.changePreset(preset.id, { name: name.trim(), description: description.trim() })
      onDone()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The change was not saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="preset-form" onSubmit={save} noValidate>
      <div className="preset-form-fields">
        <label className="preset-form-field">
          <span className="panel-label">Name</span>
          <input
            className="field"
            type="text"
            value={name}
            maxLength={60}
            autoFocus
            aria-invalid={problem ? true : undefined}
            onChange={(event) => {
              setName(event.target.value)
              setProblem(null)
            }}
          />
        </label>
        <label className="preset-form-field preset-form-wide">
          <span className="panel-label">Short description</span>
          <input
            className="field"
            type="text"
            value={description}
            placeholder="What it is for"
            maxLength={200}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <div className="preset-form-buttons">
          <button type="submit" className="button button-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Done'}
          </button>
        </div>
      </div>
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
      <p className="note">Contains: {describeSetup(preset.setup, memory.places)}</p>
    </form>
  )
}

/** What FrostByte keeps between visits, and what starts fresh. */
function Remembered() {
  return (
    <div className="remembered">
      <div className="remembered-list">
        <h3 className="remembered-title">Remembered between visits</h3>
        <ul>
          <li>Presets: format, extras, splitting, folder and file layout, clean-ups, find and replace</li>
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
          <li>Names you typed by hand for one download</li>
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
