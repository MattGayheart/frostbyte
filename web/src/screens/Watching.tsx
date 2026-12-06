import { useCallback, useEffect, useState } from 'react'
import {
  changeWatch,
  checkWatch,
  dismissWaiting,
  downloadWaiting,
  listWatches,
  stopWatching,
  type Every,
  type Watch,
  type WatchMode,
} from '../api.ts'
import { agoWords, everyWords, untilWords } from '../lookup/watching.ts'
import { EveryPicker, ModePicker, modeNote } from './WatchSetting.tsx'

/** How often the page looks again: often while a check runs, otherwise to keep "in 5 hours" right. */
const BUSY_MS = 2000
const QUIET_MS = 30_000
/** New videos named on the page before "and 12 more". */
const SHOWN_WAITING = 5

interface WatchingProps {
  onDone: () => void
  onShowDownloads: () => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'FrostByte is not answering.')

/**
 * The Watching page, opened from the header: each channel and playlist being
 * watched, when it was last checked and is next checked, and Check now, Pause,
 * Change how often and Stop watching. New videos that wait (with "Only tell
 * me", or ones that could not be downloaded) can be downloaded from here.
 */
export function Watching({ onDone, onShowDownloads }: WatchingProps) {
  const [watches, setWatches] = useState<Watch[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const answer = await listWatches()
      setWatches(answer.watches)
      setProblem(null)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }, [])

  const busy = (watches ?? []).some((w) => w.checking)
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), busy ? BUSY_MS : QUIET_MS)
    return () => clearInterval(timer)
  }, [load, busy])

  function replace(watch: Watch) {
    setWatches((old) => (old ?? []).map((w) => (w.id === watch.id ? watch : w)))
  }

  return (
    <section className="card watching" aria-labelledby="watching-title" id="watching-panel" tabIndex={-1}>
      <div className="panel-head">
        <h2 id="watching-title" className="panel-title">
          Watching
        </h2>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <p className="note">
        Channels and playlists FrostByte looks up again for new videos. It checks while it is running, so a check that was due while it was
        closed happens soon after it starts.
      </p>
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
      {!watches && !problem && <p className="note">Loading…</p>}
      {watches && watches.length === 0 && (
        <p className="note">
          Nothing is watched yet. Look up a channel or playlist, then turn on “Keep watching for new videos” in Ready to go.
        </p>
      )}
      {watches && watches.length > 0 && (
        <ul className="watch-list" aria-label="Watched channels and playlists">
          {watches.map((watch) => (
            <WatchItem
              key={watch.id}
              watch={watch}
              onChanged={replace}
              onStopped={(rest) => setWatches(rest)}
              onShowDownloads={onShowDownloads}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

interface WatchItemProps {
  watch: Watch
  onChanged: (watch: Watch) => void
  onStopped: (rest: Watch[]) => void
  onShowDownloads: () => void
}

function WatchItem({ watch, onChanged, onStopped, onShowDownloads }: WatchItemProps) {
  const [editing, setEditing] = useState(false)
  const [every, setEvery] = useState<Every | null>(watch.every)
  const [mode, setMode] = useState<WatchMode>(watch.mode)
  const [asking, setAsking] = useState(false)
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [added, setAdded] = useState(false)
  const now = Date.now() / 1000

  async function act(action: () => Promise<void>) {
    setWorking(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setWorking(false)
    }
  }

  const save = () =>
    act(async () => {
      if (!every) return
      onChanged(await changeWatch(watch.id, { every, mode }))
      setEditing(false)
    })

  const stop = () => act(async () => onStopped((await stopWatching(watch.id)).watches))

  const download = () =>
    act(async () => {
      onChanged(await downloadWaiting(watch.id))
      setAdded(true)
    })

  let when: string
  if (watch.checking) when = 'Checking now…'
  else if (watch.paused) when = 'Paused'
  else when = watch.next_check === null ? '' : `Next check ${untilWords(watch.next_check - now)}`
  const checked = watch.last_checked === null ? 'Not checked yet' : `Last checked ${agoWords(now - watch.last_checked)}`
  const waiting = watch.waiting
  const titleId = `watch-${watch.id}`

  return (
    <li className="watch-item" aria-labelledby={titleId}>
      <div className="watch-head">
        <div className="watch-name">
          <div id={titleId} className="saved-name">
            {watch.title}
          </div>
          <div className="saved-line">
            Checks {everyWords(watch.every)} · {watch.mode === 'download' ? 'Downloads new videos' : 'Only tells you'}
          </div>
          <div className="saved-line">
            {watch.what}
            {watch.place ? ` · Saving to ${watch.place}` : ''}
          </div>
          <div className="saved-line" role="status">
            {checked}
            {when ? ` · ${when}` : ''}
            {watch.last_new ? ` · Found ${watch.last_new.count} new ${agoWords(now - watch.last_new.at)}` : ''}
          </div>
          {!watch.place && (
            <p className="note tone-warn">
              Its save location was removed from Save locations, so new videos wait here instead. To save them somewhere else, stop watching and
              start again from Ready to go.
            </p>
          )}
        </div>
      </div>

      {watch.problem && (
        <div className="watch-problem">
          <p className="note tone-warn">
            <strong>{watch.problem.what}.</strong> {watch.problem.todo}
          </p>
        </div>
      )}

      {waiting.length > 0 && (
        <div className="watch-waiting">
          <div className="panel-label">{waiting.length === 1 ? '1 new video waiting' : `${waiting.length} new videos waiting`}</div>
          <ul className="watch-titles">
            {waiting.slice(0, SHOWN_WAITING).map((video) => (
              <li key={video.url}>{video.title}</li>
            ))}
            {waiting.length > SHOWN_WAITING && <li>and {waiting.length - SHOWN_WAITING} more</li>}
          </ul>
          <div className="field-row">
            <button type="button" className="button button-secondary" disabled={working || watch.checking} onClick={() => void download()}>
              {waiting.length === 1 ? 'Download it' : 'Download them'}
            </button>
            <button
              type="button"
              className="button button-quiet"
              disabled={working || watch.checking}
              onClick={() => void act(async () => onChanged(await dismissWaiting(watch.id)))}
            >
              Not these
            </button>
          </div>
        </div>
      )}
      {added && waiting.length === 0 && !watch.checking && (
        <p className="note tone-ok">
          Added to the Downloads list.{' '}
          <button type="button" className="link-button" onClick={onShowDownloads}>
            See downloads
          </button>
        </p>
      )}

      {editing ? (
        <div className="watch-form">
          <EveryPicker id={`every-${watch.id}`} every={watch.every} onEvery={setEvery} />
          <div className="panel-label">When there are new videos</div>
          <ModePicker mode={mode} onMode={setMode} />
          <p className="note">{mode === 'download' ? 'With the choices it was set up with, by themselves.' : modeNote(mode)}</p>
          <div className="field-row">
            <button type="button" className="button button-secondary" disabled={!every || working} onClick={() => void save()}>
              Save
            </button>
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                setEditing(false)
                setEvery(watch.every)
                setMode(watch.mode)
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : asking ? (
        <div className="watch-confirm" role="group" aria-label={`Stop watching ${watch.title}?`}>
          <p className="note">Stop watching {watch.title}? Videos already saved stay where they are.</p>
          <div className="field-row">
            <button type="button" className="button button-danger" disabled={working} onClick={() => void stop()}>
              Stop watching
            </button>
            <button type="button" className="button button-quiet" onClick={() => setAsking(false)}>
              Keep watching
            </button>
          </div>
        </div>
      ) : (
        <div className="saved-actions">
          <button
            type="button"
            className="link-button"
            disabled={working || watch.checking}
            onClick={() => void act(async () => onChanged(await checkWatch(watch.id)))}
          >
            Check now
          </button>
          <button
            type="button"
            className="link-button"
            disabled={working}
            onClick={() => void act(async () => onChanged(await changeWatch(watch.id, { paused: !watch.paused })))}
          >
            {watch.paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" className="link-button" onClick={() => setEditing(true)}>
            Change how often
          </button>
          <button type="button" className="link-button" onClick={() => setAsking(true)}>
            Stop watching
          </button>
        </div>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </li>
  )
}
