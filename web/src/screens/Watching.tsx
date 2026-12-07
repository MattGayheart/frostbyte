import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  BAD_LINK,
  changeWatch,
  checkWatch,
  dismissWaiting,
  downloadWaiting,
  listWatches,
  previewWatch,
  stopWatching,
  watchFromLink,
  type Every,
  type Place,
  type SoundChoice,
  type Watch,
  type WatchChange,
  type WatchMode,
  type WatchPreview,
} from '../api.ts'
import {
  DEFAULT_EVERY,
  agoWords,
  checkWords,
  filterText,
  filterWords,
  foundWords,
  nextAt,
  timeOfDay,
  timeWords,
  untilWords,
  watchFilters,
  type FilterText,
} from '../lookup/watching.ts'
import { CONTAINERS, cleanLink } from '../lookup/words.ts'
import type { Setup } from '../setup.ts'
import { EveryPicker, FilterFields, ModePicker, modeNote } from './WatchSetting.tsx'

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

/** What new videos are saved as, and where. */
interface SaveAs {
  kind: 'video' | 'audio'
  quality: string
  container: string
  sound: SoundChoice
  /** The save location's id, or '' while none is picked. */
  place: string
}

interface WatchingProps {
  /** The save locations, for Add and Edit. */
  places: Place[]
  /** The setup saved last: what Add starts from. */
  setup: Setup
  /** Add looks links up, which needs the helper tools. */
  canAdd: boolean
  onDone: () => void
  onShowDownloads: () => void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'FrostByte is not answering.')

/** "Checks every day at 6:00 PM · Video · 1080p · MP4 · Saving to Downloads". */
function watchSummary(watch: Watch): string {
  const parts = [`Checks ${checkWords(watch.every, watch.start)}`, watch.what]
  if (watch.place) parts.push(`Saving to ${watch.place}`)
  if (watch.paused) parts.push('Paused')
  return parts.join(' · ')
}

/**
 * The Watching page, opened from the header: each channel and playlist being
 * watched, when it was last checked and is next checked, and Check now, Pause,
 * Edit and Delete. Add watches a link from now on. New videos that wait (with
 * "Only tell me", or ones that could not be downloaded) can be downloaded from here.
 */
export function Watching({ places, setup, canAdd, onDone, onShowDownloads }: WatchingProps) {
  const [watches, setWatches] = useState<Watch[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [added, setAdded] = useState<string | null>(null)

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
      <p className="note">Watches channels and playlists for newly posted videos.</p>
      {canAdd &&
        (adding ? (
          <AddWatch
            places={places}
            setup={setup}
            onAdded={(watch) => {
              setWatches((old) => [...(old ?? []), watch])
              setAdded(watch.title)
              setAdding(false)
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <button
            type="button"
            className="button button-secondary watch-add-button"
            onClick={() => {
              setAdding(true)
              setAdded(null)
            }}
          >
            Add a channel or playlist
          </button>
        ))}
      {added && !adding && (
        <p className="note tone-ok" role="status">
          Watching {added}. Only videos posted from now on are new.
        </p>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
      {!watches && !problem && <p className="note">Loading…</p>}
      {watches && watches.length === 0 && !adding && (
        <p className="note">Nothing is watched yet. Add a channel or playlist here.</p>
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
  places: Place[]
  setup: Setup
  onAdded: (watch: Watch) => void
  onCancel: () => void
}

/**
 * Add: the link, then how often and from when, and what new videos are saved
 * as. Nothing already on the channel or playlist is downloaded: what is there
 * now counts as seen. If it is already watched, it says so and asks first.
 */
function AddWatch({ places, setup, onAdded, onCancel }: AddWatchProps) {
  const [link, setLink] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const [preview, setPreview] = useState<WatchPreview | null>(null)
  // Already watched: shown until Continue.
  const [asking, setAsking] = useState(false)

  async function next(event: FormEvent) {
    event.preventDefault()
    const url = cleanLink(link)
    if (!url) {
      setProblem(`${BAD_LINK.what}. ${BAD_LINK.todo}`)
      return
    }
    setLooking(true)
    setProblem(null)
    try {
      const found = await previewWatch(url)
      setPreview(found)
      setAsking(found.same.length > 0)
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setLooking(false)
    }
  }

  if (preview && asking) {
    const one = preview.same.length === 1
    return (
      <div className="watch-add" role="group" aria-label="Already watched">
        <p className="note tone-warn">
          <strong>FrostByte already watches this.</strong>
        </p>
        <ul className="watch-same">
          {preview.same.map((w) => (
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
          <button type="button" className="button button-secondary" onClick={() => setAsking(false)}>
            Continue
          </button>
          <button type="button" className="button button-quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    )
  }

  if (preview) {
    return <NewWatchForm preview={preview} places={places} setup={setup} onAdded={onAdded} onCancel={onCancel} />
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
        <button type="submit" className="button button-primary" disabled={looking || !link.trim()}>
          {looking ? 'Looking…' : 'Next'}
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
          Only videos posted from now on are downloaded. What is there already is left alone; to download some of it, look it up in the link
          box below.
        </p>
      )}
    </form>
  )
}

interface NewWatchFormProps {
  preview: WatchPreview
  places: Place[]
  setup: Setup
  onAdded: (watch: Watch) => void
  onCancel: () => void
}

/** Add, second step: what was found, then how often, from when, and what new videos are saved as. */
function NewWatchForm({ preview, places, setup, onAdded, onCancel }: NewWatchFormProps) {
  // A channel's Videos tab is called "Markiplier - Videos": the channel's name reads better.
  const [title, setTitle] = useState(preview.newest_first && preview.channel ? preview.channel : preview.title)
  const [every, setEvery] = useState<Every | null>(DEFAULT_EVERY)
  const [time, setTime] = useState<string | null>(null)
  const [mode, setMode] = useState<WatchMode>('download')
  const [filtersTyped, setFiltersTyped] = useState<FilterText | null>(null)
  const filters = watchFilters(filtersTyped)
  const [saveAs, setSaveAs] = useState<SaveAs>({
    ...setup.choice,
    place: places.some((p) => p.id === setup.place) ? setup.place : (places[0]?.id ?? ''),
  })
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const noTitle = !title.trim()

  async function start(event: FormEvent) {
    event.preventDefault()
    if (!every || noTitle || !saveAs.place || filters.problem) return
    setStarting(true)
    setProblem(null)
    try {
      onAdded(
        await watchFromLink({
          url: preview.url,
          title: title.trim(),
          every,
          start: time ? nextAt(time) : null,
          mode,
          ...saveAs,
          again: preview.same.length > 0,
          filters: filters.filters,
        }),
      )
    } catch (error) {
      setProblem(messageOf(error))
      setStarting(false)
    }
  }

  return (
    <form className="watch-add watch-form" aria-label="Add a watch" onSubmit={(event) => void start(event)} noValidate>
      <div className="watch-found">
        {preview.thumbnail && <img className="watch-thumb" src={preview.thumbnail} alt="" />}
        <div className="watch-name">
          <div className="saved-name">{preview.title}</div>
          <div className="saved-line">
            {preview.latest
              ? `Newest video now: ${preview.latest.title}. Only videos posted after it are new.`
              : 'Everything in it now counts as seen. Only videos added from now on are new.'}
          </div>
        </div>
      </div>

      <label htmlFor="watch-add-name" className="panel-label">
        Name
      </label>
      <input
        id="watch-add-name"
        className="field"
        type="text"
        autoComplete="off"
        maxLength={500}
        value={title}
        aria-invalid={noTitle}
        aria-describedby="watch-add-name-note"
        onChange={(event) => setTitle(event.target.value)}
      />
      <p id="watch-add-name-note" className={noTitle ? 'field-problem' : 'note'} role={noTitle ? 'alert' : undefined}>
        {noTitle ? 'Type a name for it.' : 'New videos are saved in a folder with this name.'}
      </p>

      <EveryPicker id="watch-add-every" every={DEFAULT_EVERY} onEvery={setEvery} />
      <CheckTime id="watch-add-time" time={time} every={every} onTime={setTime} />

      <div className="panel-label">When there are new videos</div>
      <ModePicker mode={mode} onMode={setMode} />
      <p className="note">{mode === 'download' ? 'They go on the Downloads list by themselves.' : modeNote(mode)}</p>
      <FilterFields id="watch-add-filters" text={filtersTyped} onText={setFiltersTyped} />

      <SaveAsFields id="watch-add" saveAs={saveAs} places={places} onSaveAs={setSaveAs} />
      <p className="note">Extras and name clean-ups are the ones you used last.</p>

      <div className="field-row">
        <button
          type="submit"
          className="button button-primary"
          disabled={!every || noTitle || !saveAs.place || filters.problem !== null || starting}
        >
          {starting ? 'Starting…' : 'Start watching'}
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

interface CheckTimeProps {
  id: string
  /** "18:30", or null to check one "every" after the last check. */
  time: string | null
  every: Every | null
  onTime: (time: string | null) => void
}

/** "Check at a set time", and the time. */
function CheckTime({ id, time, every, onTime }: CheckTimeProps) {
  function nextHour(): string {
    const hour = (new Date().getHours() + 1) % 24
    return `${String(hour).padStart(2, '0')}:00`
  }

  return (
    <div className="check-time">
      <div className="extra-row">
        <div className="extra-text">
          <div id={`${id}-title`} className="extra-title">
            At a set time
          </div>
          <div id={`${id}-sub`} className="extra-sub">
            {time && every
              ? `First at ${timeWords(time)}, then ${checkWords(every, nextAt(time))}.`
              : 'Otherwise the first check is one round from now.'}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={time !== null}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-sub`}
          onClick={() => onTime(time === null ? nextHour() : null)}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {time !== null && (
        <div className="field-row">
          <label htmlFor={id} className="every-label">
            Check at
          </label>
          <input id={id} className="field check-time-input" type="time" value={time} onChange={(event) => event.target.value && onTime(event.target.value)} />
        </div>
      )}
    </div>
  )
}

interface SaveAsFieldsProps {
  id: string
  saveAs: SaveAs
  places: Place[]
  onSaveAs: (saveAs: SaveAs) => void
}

/** Video or audio, its quality and format, and the save location. */
function SaveAsFields({ id, saveAs, places, onSaveAs }: SaveAsFieldsProps) {
  const set = (change: Partial<SaveAs>) => onSaveAs({ ...saveAs, ...change })
  return (
    <>
      <div className="panel-label">Save new videos as</div>
      <Picks
        label="Video or audio"
        options={[
          { id: 'video', title: 'Video' },
          { id: 'audio', title: 'Audio only' },
        ]}
        value={saveAs.kind}
        onPick={(kind) => set({ kind: kind as 'video' | 'audio' })}
      />
      {saveAs.kind === 'video' ? (
        <>
          <div className="panel-label">Picture quality</div>
          <Picks label="Picture quality" options={QUALITIES} value={saveAs.quality} onPick={(quality) => set({ quality })} />
          <div className="panel-label">File type</div>
          <Picks
            label="File type"
            options={CONTAINERS.map((c) => ({ id: c.id, title: c.title }))}
            value={saveAs.container}
            onPick={(container) => set({ container })}
          />
        </>
      ) : (
        <>
          <div className="panel-label">Sound format</div>
          <Picks label="Sound format" options={SOUNDS} value={saveAs.sound} onPick={(sound) => set({ sound: sound as SoundChoice })} />
        </>
      )}
      <label htmlFor={`${id}-place`} className="panel-label">
        Save to
      </label>
      <select id={`${id}-place`} className="field watch-place" value={saveAs.place} onChange={(event) => set({ place: event.target.value })}>
        {!saveAs.place && <option value="">Pick a save location</option>}
        {places.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.path})
          </option>
        ))}
      </select>
    </>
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
            Checks {checkWords(watch.every, watch.start)} · {watch.mode === 'download' ? 'Downloads new videos' : 'Only tells you'}
          </div>
          <div className="saved-line">
            {watch.what}
            {watch.place ? ` · Saving to ${watch.place}` : ''}
          </div>
          {watch.filters && <div className="saved-line">{filterWords(watch.filters)}</div>}
          <div className="saved-line" role="status">
            {checked}
            {when ? ` · ${when}` : ''}
            {watch.last_new ? ` · ${foundWords(watch.last_new, agoWords(now - watch.last_new.at))}` : ''}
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

/** Edit: its name, how often and from when, what happens to new videos, what they are saved as and where. */
function WatchEditor({ watch, places, onSaved, onCancel }: WatchEditorProps) {
  const setTime = watch.start ? timeOfDay(watch.start) : null
  const [title, setTitle] = useState(watch.title)
  const [every, setEvery] = useState<Every | null>(watch.every)
  const [time, setTimeOfDay] = useState<string | null>(setTime)
  const [mode, setMode] = useState<WatchMode>(watch.mode)
  const [filtersTyped, setFiltersTyped] = useState<FilterText | null>(filterText(watch.filters))
  const filters = watchFilters(filtersTyped)
  const [saveAs, setSaveAs] = useState<SaveAs>({ ...watch.choices, place: watch.choices.place ?? '' })
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const id = watch.id
  const noTitle = !title.trim()

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!every || noTitle || !saveAs.place || filters.problem) return
    setSaving(true)
    setProblem(null)
    const change: WatchChange = { title: title.trim(), every, mode, ...saveAs, filters: filters.filters ?? { words: [], longer_than: null } }
    if (time !== setTime) change.start = time ? nextAt(time) : 0
    try {
      onSaved(await changeWatch(id, change))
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
      <CheckTime id={`time-${id}`} time={time} every={every} onTime={setTimeOfDay} />

      <div className="panel-label">When there are new videos</div>
      <ModePicker mode={mode} onMode={setMode} />
      <p className="note">{mode === 'download' ? 'With the choices below, by themselves.' : modeNote(mode)}</p>
      <FilterFields id={`filters-${id}`} text={filtersTyped} onText={setFiltersTyped} />

      <SaveAsFields id={`watch-${id}`} saveAs={saveAs} places={places} onSaveAs={setSaveAs} />
      <p className="note">Names follow the layout and clean-ups it was set up with.</p>

      <div className="field-row">
        <button
          type="submit"
          className="button button-secondary"
          disabled={!every || noTitle || !saveAs.place || filters.problem !== null || saving}
        >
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
