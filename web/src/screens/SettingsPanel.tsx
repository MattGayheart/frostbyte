import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  getNotifications,
  getSettings,
  inCharge,
  isBusy,
  quitFrostByte,
  saveSettings,
  testWebhook,
  type DataKind,
  type Health,
  type Settings,
  type StartWithComputer,
  type ToolStatus,
} from '../api.ts'
import { PathText } from '../components/PathText.tsx'
import { THEMES } from '../theme/theme.ts'
import { canNotify } from '../useBrowserNotifications.ts'
import type { Memory } from '../useMemory.ts'
import { ClearData } from './ClearData.tsx'
import { PhoneAccess } from './PhoneAccess.tsx'
import { SaveLocations } from './SaveLocations.tsx'
import { SigninSetting } from './SigninSetting.tsx'

interface SettingsPanelProps {
  memory: Memory
  health: Health | null
  /** Fetch whichever helper tools have a newer copy out. Resolves to a reason when it cannot start. */
  onUpdate: () => Promise<string | null>
  /** Ask the server for its status again, after a change it reports on. */
  onHealthChanged: () => void
  onDone: () => void
}

/**
 * The Settings panel, opened from the header: where files are saved,
 * Appearance, browser sign-in, phones and tablets, the port, downloads at once, finishing files,
 * notifications, new versions and the helper tools.
 */
export function SettingsPanel({ memory, health, onUpdate, onHealthChanged, onDone }: SettingsPanelProps) {
  const { theme, setTheme: onTheme } = memory
  // Clearing phone access remounts that section, so it shows the switch off and no PIN.
  const [phonesCleared, setPhonesCleared] = useState(0)
  // Clearing the last settings also turns browser sign-in off.
  const [settingsCleared, setSettingsCleared] = useState(0)
  // Running as a server, such as in Docker on a NAS (see api.ts, Health.server).
  const server = !!health?.server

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
      <SaveLocations
        memory={memory}
        computer={health ? health.saving_to.computer : null}
        here={health?.here ?? false}
        canBrowse={!!health && inCharge(health)}
      />
      <div className="setting-group">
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
      </div>
      {/* A server has no browsers to sign in through, and its port is set where it is started. */}
      {!server && <SigninSetting key={settingsCleared} here={health?.here ?? false} />}
      <PhoneAccess key={phonesCleared} computer={health ? health.saving_to.computer : null} />
      {!server && <PortSetting />}
      {health && <DownloadsAtOnce here={inCharge(health)} />}
      {health && <SpeedLimit here={inCharge(health)} />}
      {health && (
        <section className="setting-group" aria-labelledby="pause-between">
          <SettingSwitch
            id="pause-between"
            setting="pause_between"
            title="Pause between downloads"
            sub="Waits a few seconds before each download starts, so sites like YouTube are less likely to take FrostByte for a bot and slow it down or ask you to sign in. Off, downloads go as fast as they can."
            here={inCharge(health)}
            extra={(on) => on && <PauseSeconds here={inCharge(health)} />}
          />
        </section>
      )}
      {health && (
        <section className="setting-group" aria-labelledby="finishing-title">
          <h3 id="finishing-title" className="panel-label">
            Finishing files
          </h3>
          <SettingSwitch
            id="one-step-finish"
            setting="one_step_finish"
            title="Finish files in one step"
            sub="Adds the details, chapters, subtitles and cover in one go instead of copying the file once for each, so big videos finish about twice as fast. If a finished file ever looks wrong, turn this off to let yt-dlp add them one at a time."
            here={inCharge(health)}
          />
        </section>
      )}
      {/* A server is started where it runs, and its notifications go to Discord. */}
      {health && !server && <StartSetting here={health.here} />}
      {health && <NotificationsSetting here={inCharge(health)} local={health.here} server={server} />}
      {health && <NewVersions health={health} onChanged={onHealthChanged} />}
      {health && <HelperTools health={health} onUpdate={onUpdate} onChanged={onHealthChanged} />}
      <ClearData onCleared={cleared} />
      {health?.here && !server && <QuitSetting />}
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
      <div className="setting-group">
        <h3 className="panel-label">Port</h3>
        {problem ? (
          <p className="field-problem" role="alert">
            {problem}
          </p>
        ) : (
          <p className="note">Loading…</p>
        )}
      </div>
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
    <form className="field-form setting-group" onSubmit={save} noValidate>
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

/** One line about a tool for the helper tools list: fetching it, what an update did, or that a newer one is out. */
function toolLine(tool: ToolStatus, asked: boolean): { text: string; newer: boolean } | null {
  const progress = tool.download
  const percent = progress.total > 0 ? Math.floor((progress.received / progress.total) * 100) : null
  if (progress.state === 'waiting') return { text: `Checking for a newer ${tool.name}…`, newer: false }
  if (progress.state === 'downloading') return { text: `Downloading ${tool.name}…${percent !== null ? ` ${percent}%` : ''}`, newer: false }
  if (progress.state === 'unpacking') return { text: `Unpacking ${tool.name}…`, newer: false }
  // "Updated ..." shows whoever started it; "up to date" only answers a press of the button.
  if (progress.state === 'done' && progress.note && (asked || progress.note.startsWith('Updated'))) {
    return { text: progress.note, newer: false }
  }
  if (tool.update_available) {
    return { text: tool.latest ? `A newer ${tool.name} is out: ${tool.latest}.` : `A newer ${tool.name} build is out.`, newer: true }
  }
  return null
}

/** The helper tools and their versions, "Keep helper tools up to date", and "Update helper tools". */
function HelperTools({
  health,
  onUpdate,
  onChanged,
}: {
  health: Health
  onUpdate: () => Promise<string | null>
  /** Ask for the status again: turning the switch on can start an update. */
  onChanged: () => void
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const list = [health.tools.ytdlp, health.tools.ffmpeg, health.tools.deno]
  const busy = list.some(isBusy)
  const allCustom = list.every((tool) => tool.source === 'custom')
  const newer = list.some((tool) => tool.update_available)

  async function update() {
    setProblem(null)
    setAsked(true)
    setProblem(await onUpdate())
  }

  return (
    <div className="setting-group">
      <h3 className="panel-label">Helper tools</h3>
      <ul className="tool-list">
        {list.map((tool) => (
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
        keeps up with them, so if links stop working, update them.
      </p>
      <SettingSwitch
        id="auto-update-tools"
        setting="auto_update_tools"
        title="Keep helper tools up to date"
        sub="FrostByte looks once a day and fetches newer ones while nothing is downloading."
        here={inCharge(health)}
        onChanged={() => {
          // The server looks at once; ask again shortly to see an update it starts.
          onChanged()
          setTimeout(onChanged, 1500)
        }}
      />
      <div className="field-row">
        <button
          type="button"
          className={newer ? 'button button-primary' : 'button button-secondary'}
          disabled={busy || allCustom}
          onClick={() => void update()}
        >
          {busy ? 'Updating…' : 'Update helper tools'}
        </button>
      </div>
      {list.map((tool) => {
        if (tool.source === 'custom') {
          return (
            <p key={tool.key} className="note">
              FrostByte is using your own copy of {tool.name}. Update that copy yourself.
            </p>
          )
        }
        const line = toolLine(tool, asked)
        return (
          <div key={tool.key}>
            {line && (
              <p className={line.newer && !asked ? 'note tone-warn' : 'note'} role="status">
                {line.text}
              </p>
            )}
            {asked && tool.download.state === 'failed' && tool.download.error && (
              <p className="field-problem" role="alert">
                {tool.download.error}
              </p>
            )}
          </div>
        )
      })}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

/** "Tell me when a new FrostByte is out": FrostByte looks once a day, and says so at the top of the page. */
function NewVersions({ health, onChanged }: { health: Health; onChanged: () => void }) {
  const update = health.app.update
  return (
    <section className="setting-group" aria-labelledby="versions-title">
      <h3 id="versions-title" className="panel-label">
        New versions
      </h3>
      <SettingSwitch
        id="check-updates"
        setting="check_updates"
        title="Tell me when a new FrostByte is out"
        sub={`FrostByte looks once a day. You have ${health.app.version}.`}
        here={inCharge(health)}
        onChanged={onChanged}
        extra={(on) =>
          on &&
          update && (
            <p className="note" role="status">
              FrostByte {update.version} is out.{' '}
              <a href={update.url} target="_blank" rel="noreferrer">
                See what’s new
              </a>
            </p>
          )
        }
      />
    </section>
  )
}

const START_TITLE = {
  windows: 'Start FrostByte with Windows',
  mac: 'Open FrostByte when you log in',
  linux: 'Start FrostByte when you log in',
} as const

/**
 * Starting with the computer: only the icon next to the clock shows, so
 * FrostByte is ready for phones and checks watched channels without being
 * opened first. Only the packaged app can, and only the computer can change it.
 */
function StartSetting({ here }: { here: boolean }) {
  const [start, setStart] = useState<StartWithComputer | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getSettings()
      .then((answer) => alive && setStart(answer.start_with_computer))
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function flip(on: boolean) {
    setProblem(null)
    setSaving(true)
    try {
      setStart((await saveSettings({ start_with_computer: on })).start_with_computer)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  const title = START_TITLE[start?.system ?? 'windows']
  return (
    <section className="setting-group" aria-labelledby="start-title">
      <h3 className="panel-label">Starting up</h3>
      <div className="extra-row setting-switch">
        <div className="extra-text">
          <div id="start-title" className="extra-title">
            {title}
          </div>
          <div id="start-sub" className="extra-sub">
            Only its icon shows next to the clock, so it is ready for phones and checks watched channels without being opened first.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={start?.on ?? false}
          aria-labelledby="start-title"
          aria-describedby="start-sub"
          disabled={!start || !start.available || saving || !here}
          onClick={() => start && void flip(!start.on)}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {start && !start.available && here && (
        <p className="note">Only the FrostByte app can do this. This copy runs from the source code.</p>
      )}
      {start?.on && start.elsewhere && (
        <p className="note tone-warn">
          It starts the FrostByte at <PathText text={start.elsewhere} />, not this one. Turn this off and on again to start this one instead.
        </p>
      )}
      {!here && <p className="note">Change this on the computer running FrostByte.</p>}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}

/**
 * "Quit FrostByte", on the computer only. The icon's menu has it too, except
 * on Linux, whose icon has no menu.
 */
function QuitSetting() {
  const [asked, setAsked] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function quit() {
    setProblem(null)
    setAsked(true)
    try {
      await quitFrostByte()
      setStopped(true)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'FrostByte did not stop. Try again.')
      setAsked(false)
    }
  }

  return (
    <section className="setting-group" aria-labelledby="quit-title">
      <h3 id="quit-title" className="panel-label">
        Quit FrostByte
      </h3>
      {stopped ? (
        <p className="note" role="status">
          FrostByte has stopped. Start it again to use it.
        </p>
      ) : (
        <>
          <p className="note">Stops FrostByte on this computer, and any download still running. Phones cannot reach it until it starts again.</p>
          <button type="button" className="button button-quiet" disabled={asked} onClick={() => void quit()}>
            Quit FrostByte
          </button>
        </>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}

/**
 * "Downloads at once": how many downloads run at the same time, or 0 for all of
 * them. One at a time is kindest to the site; more finish a long list sooner on
 * a fast connection.
 */
function DownloadsAtOnce({ here }: { here: boolean }) {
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
        setDraft(String(answer.downloads_at_once))
      })
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    setProblem(null)
    const text = draft.trim()
    const count = Number(text)
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(count)) {
      setProblem('Type a whole number, such as 3, or 0 to download everything at the same time.')
      return
    }
    setSaving(true)
    try {
      const answer = await saveSettings({ downloads_at_once: count })
      setSettings(answer)
      setDraft(String(answer.downloads_at_once))
      setMessage(atOnceWords(answer.downloads_at_once))
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  const unchanged = settings !== null && draft.trim() === String(settings.downloads_at_once)
  return (
    <form className="field-form setting-group" onSubmit={save} noValidate>
      <label className="panel-label" htmlFor="at-once">
        Downloads at once
      </label>
      <p className="note">
        How many run at the same time. 0 downloads everything on the list at the same time, each starting a few seconds after the last.
        Fewer is kinder to the site; more can finish a long list sooner on a fast connection, but sites may ask FrostByte to slow down.
      </p>
      <div className="field-row">
        <input
          id="at-once"
          className="field field-short"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={draft}
          disabled={!settings || !here}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'at-once-problem' : undefined}
          onChange={(event) => {
            setDraft(event.target.value)
            setMessage(null)
            setProblem(null)
          }}
        />
        <button type="submit" className="button button-secondary" disabled={!settings || !here || saving || unchanged}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {!here && <p className="note">Change this on the computer running FrostByte.</p>}
      {problem && (
        <p id="at-once-problem" className="field-problem" role="alert">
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

/**
 * "Speed limit": the most all downloads together may use, in MB/s, so they do
 * not slow down everything else on the internet. 0 is no limit.
 */
function SpeedLimit({ here }: { here: boolean }) {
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
        setDraft(String(answer.speed_limit))
      })
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    setProblem(null)
    const text = draft.trim()
    if (!/^\d+(\.\d+)?$/.test(text)) {
      setProblem('Type a speed in MB/s, such as 5 or 2.5, or 0 for no limit.')
      return
    }
    setSaving(true)
    try {
      const answer = await saveSettings({ speed_limit: Number(text) })
      setSettings(answer)
      setDraft(String(answer.speed_limit))
      setMessage(answer.speed_limit > 0 ? `Saved. Downloads use at most ${answer.speed_limit} MB/s together.` : 'Saved. No speed limit.')
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  const unchanged = settings !== null && draft.trim() !== '' && Number(draft.trim()) === settings.speed_limit
  return (
    <form className="field-form setting-group" onSubmit={save} noValidate>
      <label className="panel-label" htmlFor="speed-limit">
        Speed limit (MB/s)
      </label>
      <p className="note">
        The most all downloads together may use, so they do not slow down everything else on your internet. It is shared between the
        downloads running at the same time, and counts for downloads that start after you save it. 0 is no limit.
      </p>
      <div className="field-row">
        <input
          id="speed-limit"
          className="field field-short"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft}
          disabled={!settings || !here}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'speed-limit-problem' : undefined}
          onChange={(event) => {
            setDraft(event.target.value)
            setMessage(null)
            setProblem(null)
          }}
        />
        <button type="submit" className="button button-secondary" disabled={!settings || !here || saving || unchanged}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {!here && <p className="note">Change this on the computer running FrostByte.</p>}
      {problem && (
        <p id="speed-limit-problem" className="field-problem" role="alert">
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

/** "1 second", "3 seconds", "1.5 seconds". */
const secondsWords = (seconds: number) => (seconds === 1 ? '1 second' : `${seconds} seconds`)

/** How long "Pause between downloads" waits, shown while it is on. Any length can be typed; one is recommended. */
function PauseSeconds({ here }: { here: boolean }) {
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
        setDraft(String(answer.pause_seconds))
      })
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setMessage(null)
    setProblem(null)
    const text = draft.trim()
    if (!/^\d+(\.\d+)?$/.test(text)) {
      setProblem('Type how many seconds to wait, such as 3 or 1.5.')
      return
    }
    setSaving(true)
    try {
      const answer = await saveSettings({ pause_seconds: Number(text) })
      setSettings(answer)
      setDraft(String(answer.pause_seconds))
      setMessage(`Saved. FrostByte waits ${secondsWords(answer.pause_seconds)} between downloads.`)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  const unchanged = settings !== null && draft.trim() !== '' && Number(draft.trim()) === settings.pause_seconds
  const recommended = settings?.recommended_pause ?? 3
  return (
    <form className="field-form pause-seconds" onSubmit={save} noValidate>
      <label className="panel-label" htmlFor="pause-seconds">
        Seconds to wait
      </label>
      <div className="field-row">
        <input
          id="pause-seconds"
          className="field field-short"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft}
          disabled={!settings || !here}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? 'pause-seconds-problem' : 'pause-seconds-note'}
          onChange={(event) => {
            setDraft(event.target.value)
            setMessage(null)
            setProblem(null)
          }}
        />
        <button type="submit" className="button button-secondary" disabled={!settings || !here || saving || unchanged}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <p id="pause-seconds-note" className="note">
        Recommended: {secondsWords(recommended)}. Longer is safer for a long playlist; shorter is faster.
      </p>
      {problem && (
        <p id="pause-seconds-problem" className="field-problem" role="alert">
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

/** What a saved "Downloads at once" means, in words. */
function atOnceWords(count: number): string {
  if (count === 0) return 'Saved. Everything on the list downloads at the same time.'
  return count === 1 ? 'Saved. One download at a time.' : `Saved. Up to ${count} downloads at the same time.`
}

/** An on/off setting kept on the computer, which only the computer can change. */
function SettingSwitch({
  id,
  setting,
  title,
  sub,
  here,
  onChanged,
  extra,
}: {
  id: string
  setting: 'check_updates' | 'auto_update_tools' | 'notifications' | 'one_step_finish' | 'pause_between'
  title: string
  sub: string
  here: boolean
  onChanged?: () => void
  /** More to show under the switch, depending on whether it is on. */
  extra?: (on: boolean) => ReactNode
}) {
  const [on, setOn] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getSettings()
      .then((answer) => alive && setOn(answer[setting]))
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [setting])

  async function flip() {
    if (on === null) return
    setProblem(null)
    setSaving(true)
    try {
      const answer = await saveSettings({ [setting]: !on })
      setOn(answer[setting])
      onChanged?.()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="extra-row setting-switch">
        <div className="extra-text">
          <div id={id} className="extra-title">
            {title}
          </div>
          <div id={`${id}-sub`} className="extra-sub">
            {sub}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={on ?? false}
          aria-labelledby={id}
          aria-describedby={`${id}-sub`}
          disabled={on === null || saving || !here}
          onClick={() => void flip()}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {extra?.(on ?? false)}
      {!here && <p className="note">Change this on the computer running FrostByte.</p>}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}

/**
 * "Notifications": one on this computer when the Downloads list has finished,
 * and when a watched channel has something new. They show through the icon next
 * to the clock; without it, through this browser, which has to allow them first.
 * A webhook gets them too (see WebhookSetting): on a server, only it does.
 */
function NotificationsSetting({ here, local, server }: { here: boolean; local: boolean; server: boolean }) {
  const [system, setSystem] = useState<boolean | null>(null)
  const [permission, setPermission] = useState<NotificationPermission | null>(canNotify() ? Notification.permission : null)

  useEffect(() => {
    let alive = true
    getNotifications()
      .then((answer) => alive && setSystem(answer.system))
      .catch(() => alive && setSystem(null))
    return () => {
      alive = false
    }
  }, [])

  async function allow() {
    setPermission(await Notification.requestPermission())
  }

  // Without the icon, the page shows them: say whether this browser lets it.
  const viaBrowser = local && system === false
  return (
    <section className="setting-group" aria-labelledby="notifications-title">
      <h3 id="notifications-title" className="panel-label">
        Notifications
      </h3>
      <SettingSwitch
        id="notifications"
        setting="notifications"
        title="Tell me when downloads finish"
        sub={
          server
            ? 'One message once the Downloads list has finished, and when a watched channel or playlist has something new. A server has no screen of its own, so they go to Discord: set it up below.'
            : 'One notification on this computer once the Downloads list has finished, and when a watched channel or playlist has something new.'
        }
        here={here}
        extra={(on) => {
          if (!on || !viaBrowser) return null
          if (permission === null) {
            return <p className="note">This browser cannot show notifications. Start FrostByte with its icon to get them.</p>
          }
          if (permission === 'denied') {
            return (
              <p className="note tone-warn">
                This browser is blocking FrostByte’s notifications. Allow them in the browser’s settings for this page.
              </p>
            )
          }
          if (permission === 'default') {
            return (
              <div className="field-row">
                <button type="button" className="button button-secondary" onClick={() => void allow()}>
                  Allow notifications in this browser
                </button>
              </div>
            )
          }
          return <p className="note">They show in this browser while FrostByte is open in it.</p>
        }}
      />
      <WebhookSetting here={here} server={server} />
    </section>
  )
}

const WEBHOOK_SHAPE = /^https?:\/\/\S+$/

/**
 * "Post them to Discord": a webhook each notification is also posted to, as a
 * message, so it reaches every phone and computer with Discord, even with
 * FrostByte closed. Any address that takes Discord's messages works, such as a
 * relay on the home network. The page is only told the end of a saved one: the
 * whole URL works like a password (see notify.py).
 */
function WebhookSetting({ here, server }: { here: boolean; server: boolean }) {
  const [hint, setHint] = useState<string | null | undefined>(undefined)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getSettings()
      .then((answer) => alive && setHint(answer.webhook ?? null))
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  const typing = hint === null || editing
  const typed = draft.trim()

  async function act(kind: 'save' | 'test' | 'remove', work: () => Promise<string>) {
    setMessage(null)
    setProblem(null)
    if (kind !== 'remove' && typing && !WEBHOOK_SHAPE.test(typed)) {
      setProblem('Paste the whole webhook URL, starting with https://.')
      return
    }
    setBusy(kind)
    try {
      setMessage(await work())
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(null)
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void act('save', async () => {
      const answer = await saveSettings({ webhook: typed })
      setHint(answer.webhook ?? null)
      setEditing(false)
      setDraft('')
      return 'Saved. Notifications are posted there from now on.'
    })
  }

  const test = () =>
    act('test', async () => {
      await testWebhook(typing ? typed : undefined)
      return 'Sent. Look for “FrostByte is connected” in the channel.'
    })

  const remove = () =>
    act('remove', async () => {
      const answer = await saveSettings({ webhook: null })
      setHint(answer.webhook ?? null)
      return 'Removed. Nothing is posted to Discord now.'
    })

  const loading = hint === undefined
  return (
    <form className="field-form webhook-setting" onSubmit={save} noValidate aria-labelledby="webhook-title">
      <h4 id="webhook-title" className="remembered-title">
        Post them to Discord
      </h4>
      <p className="note">
        {server ? 'Get them on every phone and computer with Discord. ' : 'Get them on your phone too, even with FrostByte closed. '}
        In Discord, open a channel’s settings, then <strong>Integrations</strong>, <strong>Webhooks</strong>, <strong>New Webhook</strong>{' '}
        and <strong>Copy Webhook URL</strong>, and paste it here. A relay on your network that takes Discord’s messages works too.
      </p>
      {!typing && (
        <>
          <p className="note">
            Posting to <span className="webhook-hint">{hint}</span>
          </p>
          {here && (
            <div className="field-row">
              <button type="button" className="button button-secondary" disabled={busy !== null} onClick={() => void test()}>
                {busy === 'test' ? 'Sending…' : 'Send a test'}
              </button>
              <button
                type="button"
                className="button button-quiet"
                disabled={busy !== null}
                onClick={() => {
                  setEditing(true)
                  setMessage(null)
                  setProblem(null)
                }}
              >
                Change
              </button>
              <button type="button" className="button button-quiet" disabled={busy !== null} onClick={() => void remove()}>
                {busy === 'remove' ? 'Removing…' : 'Remove'}
              </button>
            </div>
          )}
        </>
      )}
      {typing && (
        <>
          <label className="visually-hidden" htmlFor="webhook">
            Webhook URL
          </label>
          <div className="field-row">
            <input
              id="webhook"
              className="field webhook-field"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://discord.com/api/webhooks/…"
              value={draft}
              disabled={loading || !here}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'webhook-problem' : undefined}
              onChange={(event) => {
                setDraft(event.target.value)
                setMessage(null)
                setProblem(null)
              }}
            />
            <button type="submit" className="button button-secondary" disabled={loading || !here || busy !== null || !typed}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="button button-quiet" disabled={loading || !here || busy !== null || !typed} onClick={() => void test()}>
              {busy === 'test' ? 'Sending…' : 'Send a test'}
            </button>
            {editing && (
              <button
                type="button"
                className="button button-quiet"
                disabled={busy !== null}
                onClick={() => {
                  setEditing(false)
                  setDraft('')
                  setMessage(null)
                  setProblem(null)
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </>
      )}
      {!here && <p className="note">Change this on the computer running FrostByte.</p>}
      {problem && (
        <p id="webhook-problem" className="field-problem" role="alert">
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
