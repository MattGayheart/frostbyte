import { useEffect, useState } from 'react'
import { lookUp, ServerSaid, startWatching, type Every, type EveryUnit, type Found, type WatchMode } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import type { Prepared } from '../lookup/plan.ts'
import { DEFAULT_EVERY, UNITS, everyProblem, everyWords, newWatch, watchFilters, watchLink, type FilterText } from '../lookup/watching.ts'
import type { Cleanups } from '../naming/naming.ts'

interface EveryPickerProps {
  id: string
  every: Every
  /** Called with a usable value, or null while what is typed cannot be used. */
  onEvery: (every: Every | null) => void
}

/** "Check every [6] [hours]". At the most often, every 15 minutes. */
export function EveryPicker({ id, every, onEvery }: EveryPickerProps) {
  const [count, setCount] = useState(String(every.count))
  const [unit, setUnit] = useState<EveryUnit>(every.unit)
  const problem = everyProblem(count, unit)

  function change(nextCount: string, nextUnit: EveryUnit) {
    setCount(nextCount)
    setUnit(nextUnit)
    onEvery(everyProblem(nextCount, nextUnit) ? null : { count: Number(nextCount), unit: nextUnit })
  }

  return (
    <div className="every-picker">
      <div className="field-row">
        <label htmlFor={`${id}-count`} className="every-label">
          Check every
        </label>
        <input
          id={`${id}-count`}
          className="field every-count"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={count}
          aria-invalid={problem !== null}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => change(event.target.value, unit)}
        />
        <select
          id={`${id}-unit`}
          className="field every-unit"
          aria-label="Minutes, hours, days, weeks, months or years"
          value={unit}
          onChange={(event) => change(count, event.target.value as EveryUnit)}
        >
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
      {problem && (
        <p id={`${id}-problem`} className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

interface FilterFieldsProps {
  id: string
  /** What is typed, or null while "Only some new videos" is off. */
  text: FilterText | null
  onText: (text: FilterText | null) => void
}

/** "Only some new videos": titles with some words, longer than some minutes. */
export function FilterFields({ id, text, onText }: FilterFieldsProps) {
  const typed = text !== null && (text.words.trim() !== '' || text.longer.trim() !== '')
  const problem = watchFilters(text).problem
  return (
    <div className="watch-filters">
      <div className="extra-row">
        <div className="extra-text">
          <div id={`${id}-title`} className="extra-title">
            Only some new videos
          </div>
          <div id={`${id}-sub`} className="extra-sub">
            The others count as seen, and FrostByte leaves them out without telling you.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={text !== null}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-sub`}
          onClick={() => onText(text ? null : { words: '', longer: '' })}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {text && (
        <>
          <label htmlFor={`${id}-words`} className="panel-label">
            With any of these in the title
          </label>
          <input
            id={`${id}-words`}
            className="field"
            type="text"
            autoComplete="off"
            placeholder="trip, road trip"
            value={text.words}
            aria-describedby={`${id}-words-note`}
            onChange={(event) => onText({ ...text, words: event.target.value })}
          />
          <p id={`${id}-words-note`} className="note">
            Words or phrases, split by commas. Upper and lower case are the same. Empty: any title.
          </p>
          <div className="field-row">
            <label htmlFor={`${id}-longer`} className="every-label">
              Longer than
            </label>
            <input
              id={`${id}-longer`}
              className="field every-count"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={text.longer}
              aria-invalid={typed && problem ? true : undefined}
              aria-describedby={`${id}-longer-note`}
              onChange={(event) => onText({ ...text, longer: event.target.value })}
            />
            <span>minutes</span>
          </div>
          <p id={`${id}-longer-note`} className="note">
            Leaves out Shorts and clips. Empty: any length. A video whose length cannot be told is kept.
          </p>
          {problem &&
            (typed ? (
              <p className="field-problem" role="alert">
                {problem}
              </p>
            ) : (
              <p className="note tone-warn">{problem}</p>
            ))}
        </>
      )}
    </div>
  )
}

const MODE_WORDS: Record<WatchMode, { title: string; sub: string }> = {
  download: { title: 'Download them', sub: 'With the choices above, by themselves.' },
  tell: { title: 'Only tell me', sub: 'They wait on the Watching page until you download them.' },
}

/** "Download them" or "Only tell me", for new videos. */
export function ModePicker({ mode, onMode }: { mode: WatchMode; onMode: (mode: WatchMode) => void }) {
  return (
    <div className="chip-picks watch-modes" role="group" aria-label="When something new comes out">
      {(['download', 'tell'] as WatchMode[]).map((m) => (
        <button key={m} type="button" className="chip-pick" aria-pressed={mode === m} onClick={() => onMode(m)}>
          {MODE_WORDS[m].title}
        </button>
      ))}
    </div>
  )
}

export function modeNote(mode: WatchMode): string {
  return MODE_WORDS[mode].sub
}

interface WatchSettingProps {
  found: Found
  choice: Choice
  prepared: Prepared
  cleanups: Cleanups
  onShowWatching: () => void
}

/**
 * "Keep watching for new videos", in Ready to go for a channel or playlist.
 * Watching starts with its own button, apart from Download, so a channel can
 * be watched without downloading what it has now.
 */
export function WatchSetting({ found, choice, prepared, cleanups, onShowWatching }: WatchSettingProps) {
  const [on, setOn] = useState(false)
  const [every, setEvery] = useState<Every | null>(DEFAULT_EVERY)
  const [mode, setMode] = useState<WatchMode>('download')
  const [filterText, setFilterText] = useState<FilterText | null>(null)
  const filters = watchFilters(filterText)
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [watching, setWatching] = useState<Every | null>(null)
  // The server said this is already watched: ask before watching it a second time.
  const [already, setAlready] = useState(false)
  // A YouTube channel's own address lists its tabs, which never change: its Videos tab is watched.
  const tab = watchLink(found.url)
  const viaTab = tab !== found.url

  // A new link starts afresh.
  useEffect(() => {
    setOn(false)
    setWatching(null)
    setProblem(null)
    setAlready(false)
    setFilterText(null)
  }, [found.url])

  async function start(again = false) {
    if (!every || filters.problem) return
    setStarting(true)
    setProblem(null)
    setAlready(false)
    try {
      // What the Videos tab lists now is what counts as seen.
      const source = viaTab ? await lookUp(tab) : found
      await startWatching({ ...newWatch(source, choice, prepared, cleanups, every, mode), again, filters: filters.filters })
      setWatching(every)
    } catch (error) {
      if (error instanceof ServerSaid && error.status === 409) setAlready(true)
      else setProblem(error instanceof Error ? error.message : 'FrostByte could not start watching this.')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="watch-setting">
      <div className="extra-row">
        <div className="extra-text">
          <div id="watch-title" className="extra-title">
            Keep watching for new videos
          </div>
          <div id="watch-sub" className="extra-sub">
            FrostByte looks it up again every so often while it is running, and gets the videos added since.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={on}
          aria-labelledby="watch-title"
          aria-describedby="watch-sub"
          disabled={watching !== null}
          onClick={() => setOn(!on)}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {on && watching === null && (
        <div className="watch-form">
          <EveryPicker key={found.url} id="watch-every" every={DEFAULT_EVERY} onEvery={setEvery} />
          <div className="panel-label">When there are new videos</div>
          <ModePicker mode={mode} onMode={setMode} />
          <p className="note">{modeNote(mode)}</p>
          <FilterFields id="watch-filters" text={filterText} onText={setFilterText} />
          {viaTab && (
            <p className="note">This is the channel’s own address, which lists its tabs. FrostByte watches its Videos tab for new videos.</p>
          )}
          {mode === 'download' && (
            <p className="note">
              Names follow the layout and clean-ups above. Names you typed yourself belong to these videos, so new ones do not use them.
              {choice.exact ? ' An exact format belongs to one video, so new ones use the quality card picked instead.' : ''}
            </p>
          )}
          {already ? (
            <div className="watch-confirm" role="group" aria-label="Already watched">
              <p className="note tone-warn">
                FrostByte already watches this. Watch it a second time with these choices, such as once as video and once as audio?
              </p>
              <div className="field-row">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={starting || filters.problem !== null}
                  onClick={() => void start(true)}
                >
                  Watch it again
                </button>
                <button type="button" className="button button-quiet" onClick={() => setAlready(false)}>
                  Cancel
                </button>
                <button type="button" className="link-button" onClick={onShowWatching}>
                  See what is watched
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="button button-secondary"
              disabled={!every || starting || filters.problem !== null}
              onClick={() => void start()}
            >
              {starting ? 'Starting…' : 'Start watching'}
            </button>
          )}
          {problem && (
            <p className="field-problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
      {watching && (
        <div className="watch-started">
          <p className="note tone-ok" role="status">
            Watching. FrostByte checks {everyWords(watching)}.
          </p>
          <button type="button" className="button button-quiet" onClick={onShowWatching}>
            See what is watched
          </button>
        </div>
      )}
    </div>
  )
}
