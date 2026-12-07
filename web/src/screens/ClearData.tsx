import { useEffect, useState } from 'react'
import { clearData, getData, type DataKind, type DataReport } from '../api.ts'
import { formatSize } from '../lookup/words.ts'

interface Kind {
  id: DataKind
  title: string
  /** What clearing it does, given what is kept now. */
  sub: (report: DataReport) => string
  /** False when there is nothing of it to clear. */
  kept: (report: DataReport) => boolean
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const KINDS: Kind[] = [
  {
    id: 'downloads',
    title: 'Download history',
    sub: (r) =>
      `${plural(r.downloads, 'finished or failed download', 'finished or failed downloads')} on the Downloads list. Downloads waiting or running stay.`,
    kept: (r) => r.downloads > 0,
  },
  {
    id: 'saved',
    title: 'Record of saved files',
    sub: (r) =>
      `${plural(r.saved, 'file', 'files')}. FrostByte then no longer knows what it saved before, so it cannot warn you about a link you already have.`,
    kept: (r) => r.saved > 0,
  },
  {
    id: 'settings',
    title: 'Your last settings',
    sub: () =>
      'Steps 1 to 4, the name layout, the clean-ups, the theme and browser sign-in go back to how FrostByte starts.',
    kept: (r) => r.settings,
  },
  {
    id: 'places',
    title: 'Save locations',
    sub: (r) => `${plural(r.places, 'location', 'locations')} added. Back to Downloads only. The folders stay.`,
    kept: (r) => r.places > 0,
  },
  {
    id: 'phones',
    title: 'Phones and tablets',
    sub: (r) =>
      r.server
        ? 'Removes the PIN and signs every device out. Devices on your network can still open FrostByte.'
        : r.local
          ? 'Turns phone access off, removes the PIN and signs every phone out.'
          : 'Only on the computer FrostByte runs on.',
    kept: (r) => r.phones,
  },
  {
    id: 'log',
    title: 'Log',
    sub: (r) => `What FrostByte noted while running, for finding problems (${formatSize(r.log)}).`,
    kept: (r) => r.log > 0,
  },
]

/**
 * "Clear what FrostByte keeps": tick what to forget, then one Clear button,
 * which asks once more. Saved files are never deleted, only FrostByte's own
 * records of them.
 */
export function ClearData({ onCleared }: { onCleared: (items: DataKind[]) => void }) {
  const [report, setReport] = useState<DataReport | null>(null)
  const [ticked, setTicked] = useState<DataKind[]>([])
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getData()
      .then((answer) => alive && setReport(answer))
      .catch(() => alive && setProblem('Could not see what FrostByte keeps. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  const usable = (kind: Kind) => report !== null && kind.kept(report) && (kind.id !== 'phones' || report.local)
  const choices = KINDS.filter(usable)
  const chosen = ticked.filter((id) => choices.some((kind) => kind.id === id))
  const names = KINDS.filter((kind) => chosen.includes(kind.id)).map((kind) => kind.title.toLowerCase())

  function flip(id: DataKind) {
    setMessage(null)
    setAsking(false)
    setTicked((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]))
  }

  async function clear() {
    setBusy(true)
    setProblem(null)
    try {
      const answer = await clearData(chosen)
      setReport(answer)
      setTicked([])
      setAsking(false)
      setMessage(`Cleared: ${names.join(', ')}.`)
      onCleared(chosen)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not clear them. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="clear-data setting-group" role="group" aria-labelledby="clear-data-title">
      <h3 id="clear-data-title" className="panel-label">
        Clear what FrostByte keeps
      </h3>
      <p className="note">
        Saved files are never deleted, only FrostByte&apos;s own records. Everything here is kept on{' '}
        {report?.server ? 'the server' : 'this computer'}.
      </p>
      {!report && !problem && <p className="note">Loading…</p>}
      {report && (
        <>
          <ul className="clear-list">
            {KINDS.map((kind) => {
              const on = usable(kind)
              return (
                <li key={kind.id}>
                  <label className={on ? 'pick clear-pick' : 'pick clear-pick pick-off'}>
                    <input type="checkbox" checked={on && chosen.includes(kind.id)} disabled={!on || busy} onChange={() => flip(kind.id)} />
                    <span className="clear-text">
                      <span className="clear-title">{kind.title}</span>
                      <span className="clear-sub">
                        {kind.kept(report) ? kind.sub(report) : 'Nothing kept.'}
                      </span>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="clear-actions">
            {choices.length > 1 && (
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={() => {
                  setMessage(null)
                  setTicked(chosen.length === choices.length ? [] : choices.map((kind) => kind.id))
                }}
              >
                {chosen.length === choices.length ? 'Tick none' : 'Tick everything'}
              </button>
            )}
            {!asking && (
              <button
                type="button"
                className="button button-small"
                disabled={chosen.length === 0 || busy}
                onClick={() => {
                  setMessage(null)
                  setAsking(true)
                }}
              >
                {chosen.length > 0 ? `Clear ${plural(chosen.length, 'thing', 'things')}…` : 'Clear…'}
              </button>
            )}
          </div>
          {asking && chosen.length > 0 && (
            <div className="alert alert-bad" role="alertdialog" aria-labelledby="clear-confirm">
              <div className="alert-text">
                <div id="clear-confirm" className="alert-title">
                  Clear {names.join(', ')}?
                </div>
                <div className="alert-todo">This cannot be undone. Saved files stay where they are.</div>
                <div className="alert-actions">
                  <button type="button" className="button button-small button-danger" disabled={busy} onClick={() => void clear()}>
                    {busy ? 'Clearing…' : 'Yes, clear'}
                  </button>
                  <button type="button" className="button button-quiet" disabled={busy} onClick={() => setAsking(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      {message && (
        <p className="note tone-ok" role="status">
          {message}
        </p>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
