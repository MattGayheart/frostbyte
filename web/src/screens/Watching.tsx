import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  BAD_LINK,
  changeWatch,
  checkWatch,
  dismissWaiting,
  downloadWaiting,
  listWatches,
  sameWatches,
  stopWatching,
  type Every,
  type Place,
  type SoundChoice,
  type Watch,
  type WatchMode,
} from '../api.ts'
import { agoWords, everyWords, untilWords, watchLink } from '../lookup/watching.ts'
import { CONTAINERS, cleanLink } from '../lookup/words.ts'
import { EveryPicker, ModePicker, modeNote } from './WatchSetting.tsx'

/** How often the page looks again: often while a check runs, otherwise to keep "in 5 hours" right. */
const BUSY_MS = 2000
const QUIET_MS = 30_000
/** New videos named on the page before "and 12 more". */
const SHOWN_WAITING = 5

const QUALITIES = [
  { id: 'best', title: 'Best' },
  { id: '1080', title: '1080p' },
  { id: '720', title: '720p' },
  { id: '480', title: '480p' },
]
const SOUNDS: { id: SoundChoice; title: string }[] = [
  { id: 'mp3', title: 'MP3' },
  { id: 'm4a', title: 'M4A' },
  { id: 'opus', title: 'Opus' },
  { id: 'flac', title: 'FLAC' },
]

interface WatchingProps {
  /** The save locations, for Edit. */
  places: Place[]
  /** Add needs the link box, which is there once the helper tools are ready. */
  canAdd: boolean
  /** Look the link up and set it up to be watched. `again`: it is already watched, and the person chose to go on. */
  onAdd: (link: string, again: boolean) => void
  onDone: () => void
  onShowDownloads: () => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'FrostByte is not answering.')

/** "Checks every 6 hours · Video · 1080p · MP4 · Saving to Downloads". */
function watchSummary(watch: Watch): string {
  const parts = [`Checks ${everyWords(watch.every)}`, watch.what]
  if (watch.place) parts.push(`Saving to ${watch.place}`)
  if (watch.paused) parts.push('Paused')
  return parts.join(' · ')
}

/**
 * The Watching page, opened from the header: each channel and playlist being
 * watched, when it was last checked and is next checked, and Check now, Pause,
 * Edit and Delete. Add starts a new one from a link. New videos that wait (with
 * "Only tell me", or ones that could not be downloaded) can be downloaded from here.
 */
export function Watching({ places, canAdd, onAdd, onDone, onShowDownloads }: WatchingProps) {
  const [watches, setWatches] = useState<Watch[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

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
      {canAdd &&
        (adding ? (
          <AddWatch onAdd={onAdd} onCancel={() => setAdding(false)} />
        ) : (
          <button type="button" className="button button-secondary watch-add-button" onClick={() => setAdding(true)}>
            Add a channel or playlist
          </button>
        ))}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
      {!watches && !problem && <p className="note">Loading…</p>}
      {watches && watches.length === 0 && !adding && (
        <p className="note">
          Nothing is watched yet. Add a channel or playlist here, or turn on “Keep watching for new videos” in Ready to go after looking one
          up.
        </p>
      )}
      {watches && watches.length > 0 && (
        <ul className="watch-list" aria-label="Watched channels and playlists">
          {watches.map((watch) => (
            <WatchItem
              key={watch.id}
              watch={watch}
              places={places}
              onChanged={replace}
              onDeleted={(rest) => setWatches(rest)}
              onShowDownloads={onShowDownloads}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

interface AddWatchProps {
  onAdd: (link: string, again: boolean) => void
  onCancel: () => void
}

/**
 * Add: the link first. If it is already watched, say so and ask before going
 * on, since watching it twice only makes sense with other choices.
 */
function AddWatch({ onAdd, onCancel }: AddWatchProps) {
  const [link, setLink] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [same, setSame] = useState<{ url: string; watches: Watch[] } | null>(null)

  async function next(event: FormEvent) {
    event.preventDefault()
    const typed = cleanLink(link)
    if (!typed) {
      setProblem(`${BAD_LINK.what}. ${BAD_LINK.todo}`)
      return
    }
    const url = watchLink(typed)
    setChecking(true)
    setProblem(null)
    try {
      const { watches } = await sameWatches(url)
      if (watches.length > 0) setSame({ url, watches })
      else onAdd(url, false)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setChecking(false)
    }
  }

  if (same) {
    const one = same.watches.length === 1
    return (
      <div className="watch-add" role="group" aria-label="Already watched">
        <p className="note tone-warn">
          <strong>FrostByte already watches this.</strong>
        </p>
        <ul className="watch-same">
          {same.watches.map((w) => (
            <li key={w.id}>
              <div className="saved-name">{w.title}</div>
              <div className="saved-line">{watchSummary(w)}</div>
            </li>
          ))}
        </ul>
        <p className="note">
          Watch it again with other choices, such as once as video and once as audio? To change {one ? 'it' : 'one'} instead, press Cancel
          and then Edit.
        </p>
        <div className="field-row">
          <button type="button" className="button button-secondary" onClick={() => onAdd(same.url, true)}>
            Continue
          </button>
          <button type="button" className="button button-quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    )
  }

  return (
    <form className="watch-add" onSubmit={(event) => void next(event)} noValidate>
      <label htmlFor="watch-add-link" className="panel-label">
        Channel or playlist link
      </label>
      <div className="field-row">
        <input
          id="watch-add-link"
          className="field watch-add-link"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://"
          autoFocus
          value={link}
          aria-invalid={problem !== null}
          aria-describedby={problem ? 'watch-add-problem' : 'watch-add-note'}
          onChange={(event) => {
            setLink(event.target.value)
            setProblem(null)
          }}
        />
        <button type="submit" className="button button-primary" disabled={checking || !link.trim()}>
          {checking ? 'Checking…' : 'Next'}
        </button>
        <button type="button" className="button button-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {problem ? (
        <p id="watch-add-problem" className="field-problem" role="alert">
          {problem}
        </p>
      ) : (
        <p id="watch-add-note" className="note">
          Next, FrostByte looks it up, and you choose what new videos are saved as and how they are named, the same steps as a download.
          For a YouTube channel, it watches the Videos tab.
        </p>
      )}
    </form>
  )
}

interface WatchItemProps {
  watch: Watch
  places: Place[]
  onChanged: (watch: Watch) => void
  onDeleted: (rest: Watch[]) => void
  onShowDownloads: () => void
}

function WatchItem({ watch, places, onChanged, onDeleted, onShowDownloads }: WatchItemProps) {
  const [editing, setEditing] = useState(false)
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

  const remove = () => act(async () => onDeleted((await stopWatching(watch.id)).watches))

  const download = () =>
    act(async () => {
      onChanged(await downloadWaiting(watch.id))
      setAdded(true)
    })

  let when: string
  if (watch.checking) when = 'Checking now…'
  else if (watch.paused) when = 'Paused, so not checked until you resume it'
  else when = watch.next_check === null ? '' : `Next check ${untilWords(watch.next_check - now)}`
  const checked = watch.last_checked === null ? 'Not checked yet' : `Last checked ${agoWords(now - watch.last_checked)}`
  const waiting = watch.waiting
  const titleId = `watch-${watch.id}`

  return (
    <li className={watch.paused ? 'watch-item watch-paused' : 'watch-item'} aria-labelledby={titleId}>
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
              Its save location was removed from Save locations, so new videos wait here instead. Press Edit to pick another one.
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
        <WatchEditor
          watch={watch}
          places={places}
          onSaved={(changed) => {
            onChanged(changed)
            setEditing(false)
          }}
          onCancel={() => setEditing(false)}
        />
      ) : asking ? (
        <div className="watch-confirm" role="group" aria-label={`Delete ${watch.title}?`}>
          <p className="note">
            Delete {watch.title} from this list? FrostByte stops checking it and forgets which videos it has seen. Videos already saved stay
            where they are.
            {watch.paused ? '' : ' To stop checking for a while and keep it here, press Pause instead.'}
          </p>
          <div className="field-row">
            <button type="button" className="button button-danger" disabled={working} onClick={() => void remove()}>
              Delete
            </button>
            <button type="button" className="button button-quiet" onClick={() => setAsking(false)}>
              Keep it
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
            Edit
          </button>
          <button type="button" className="link-button" onClick={() => setAsking(true)}>
            Delete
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

interface WatchEditorProps {
  watch: Watch
  places: Place[]
  onSaved: (watch: Watch) => void
  onCancel: () => void
}

/** Edit: its name, how often, what happens to new videos, what they are saved as and where. */
function WatchEditor({ watch, places, onSaved, onCancel }: WatchEditorProps) {
  const [title, setTitle] = useState(watch.title)
  const [every, setEvery] = useState<Every | null>(watch.every)
  const [mode, setMode] = useState<WatchMode>(watch.mode)
  const [kind, setKind] = useState(watch.choices.kind)
  const [quality, setQuality] = useState(watch.choices.quality)
  const [container, setContainer] = useState(watch.choices.container)
  const [sound, setSound] = useState<SoundChoice>(watch.choices.sound)
  const [place, setPlace] = useState(watch.choices.place ?? '')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const id = watch.id
  const noTitle = !title.trim()

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!every || noTitle || !place) return
    setSaving(true)
    setProblem(null)
    try {
      onSaved(await changeWatch(id, { title: title.trim(), every, mode, kind, quality, container, sound, place }))
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="watch-form watch-editor" aria-label={`Edit ${watch.title}`} onSubmit={(event) => void save(event)} noValidate>
      <label htmlFor={`watch-name-${id}`} className="panel-label">
        Name
      </label>
      <input
        id={`watch-name-${id}`}
        className="field"
        type="text"
        autoComplete="off"
        maxLength={500}
        value={title}
        aria-invalid={noTitle}
        onChange={(event) => setTitle(event.target.value)}
      />
      {noTitle && (
        <p className="field-problem" role="alert">
          Type a name for it.
        </p>
      )}

      <EveryPicker id={`every-${id}`} every={watch.every} onEvery={setEvery} />

      <div className="panel-label">When there are new videos</div>
      <ModePicker mode={mode} onMode={setMode} />
      <p className="note">{mode === 'download' ? 'With the choices below, by themselves.' : modeNote(mode)}</p>

      <div className="panel-label">Save new videos as</div>
      <Picks
        label="Video or audio"
        options={[
          { id: 'video', title: 'Video' },
          { id: 'audio', title: 'Audio only' },
        ]}
        value={kind}
        onPick={(value) => setKind(value as 'video' | 'audio')}
      />
      {kind === 'video' ? (
        <>
          <div className="panel-label">Picture quality</div>
          <Picks label="Picture quality" options={QUALITIES} value={quality} onPick={setQuality} />
          <div className="panel-label">File type</div>
          <Picks label="File type" options={CONTAINERS.map((c) => ({ id: c.id, title: c.title }))} value={container} onPick={setContainer} />
        </>
      ) : (
        <>
          <div className="panel-label">Sound format</div>
          <Picks label="Sound format" options={SOUNDS} value={sound} onPick={(value) => setSound(value as SoundChoice)} />
        </>
      )}

      <label htmlFor={`watch-place-${id}`} className="panel-label">
        Save to
      </label>
      <select id={`watch-place-${id}`} className="field watch-place" value={place} onChange={(event) => setPlace(event.target.value)}>
        {!place && <option value="">Pick a save location</option>}
        {places.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.path})
          </option>
        ))}
      </select>
      <p className="note">Names follow the layout and clean-ups it was set up with.</p>

      <div className="field-row">
        <button type="submit" className="button button-secondary" disabled={!every || noTitle || !place || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="button button-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </form>
  )
}

interface PicksProps {
  label: string
  options: readonly { id: string; title: string }[]
  value: string
  onPick: (value: string) => void
}

/** A short row of choices, one picked. */
function Picks({ label, options, value, onPick }: PicksProps) {
  return (
    <div className="chip-picks" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" className="chip-pick" aria-pressed={value === option.id} onClick={() => onPick(option.id)}>
          {option.title}
        </button>
      ))}
    </div>
  )
}
