import { useState, type ReactNode } from 'react'
import { LookupFailed, NOT_ANSWERING, downloadFileUrl, type Job, type MoveTo, type Problem } from '../api.ts'
import { WarningIcon } from '../components/icons.tsx'
import { PathText } from '../components/PathText.tsx'
import { barPercent, jobLine, jobStatus, listTotals, pausedWords, timeLeft } from '../lookup/progress.ts'
import { formatSize } from '../lookup/words.ts'

interface DownloadsCardProps {
  /** Oldest first. */
  downloads: Job[]
  onRetry: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  /** Take the finished ones off the list. */
  onClearFinished: () => Promise<void>
  /** Open the file manager at a saved file. Left out where that cannot be done, such as on a phone. */
  onShow?: (id: string) => Promise<void>
  /** Open a saved file in the computer's own app. Left out on a phone, where Open is a link to the file. */
  onOpen?: (id: string) => Promise<void>
  /** "Pause all" is on. */
  paused: boolean
  onPauseAll: (paused: boolean) => Promise<void>
  /** Take every download that has not finished off the list. */
  onCancelAll: () => Promise<void>
  /** Pause one download, or let it go on. */
  onHold: (id: string, held: boolean) => Promise<void>
  onMove: (id: string, where: MoveTo) => Promise<void>
}

type Filter = 'all' | 'going' | 'failed' | 'done'

/** A list longer than this gets chips to show one kind of download at a time. */
export const FILTER_FROM = 10

/** How many downloads show before "Show all": the running ones and the next to go come first. */
export const SHOWN_DOWNLOADS = 5

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'going', label: 'In progress' },
  { id: 'failed', label: 'Failed' },
  { id: 'done', label: 'Saved' },
]

function filterOf(job: Job): Filter {
  return job.state === 'failed' ? 'failed' : job.state === 'done' ? 'done' : 'going'
}

/**
 * The order the list shows: running ones, then waiting ones in the order they
 * go, then saved and failed ones newest first.
 */
export function listOrder(downloads: Job[]): Job[] {
  const running = downloads.filter((job) => job.state === 'downloading' || job.state === 'finishing')
  const waiting = downloads.filter((job) => job.state === 'waiting')
  const ended = downloads.filter((job) => job.state === 'done' || job.state === 'failed').reverse()
  return [...running, ...waiting, ...ended]
}

/** Downloads started together, in the list's order. A batch of one is shown as a plain row. */
export interface Batch {
  id: string
  title: string
  jobs: Job[]
}

/** Groups the list into batches, each where its first download comes in the list's order. */
export function batchesOf(ordered: Job[]): Batch[] {
  const batches = new Map<string, Batch>()
  for (const job of ordered) {
    const id = job.batch || job.id
    const batch = batches.get(id)
    if (batch) batch.jobs.push(job)
    else batches.set(id, { id, title: job.batch_title, jobs: [job] })
  }
  return [...batches.values()]
}

/**
 * The Downloads list: what is running and what waits, in the order they go,
 * then what has finished, newest first. Live progress, friendly failures, and
 * Pause all, Pause, Move up and Move down to say what goes when.
 */
export function DownloadsCard({
  downloads,
  onRetry,
  onRemove,
  onClearFinished,
  onShow,
  onOpen,
  paused,
  onPauseAll,
  onCancelAll,
  onHold,
  onMove,
}: DownloadsCardProps) {
  const [problem, setProblem] = useState<Problem | null>(null)
  const ordered = listOrder(downloads)
  const waiting = ordered.filter((job) => job.state === 'waiting')
  const unfinished = downloads.some((job) => job.state === 'waiting' || job.state === 'downloading')
  const finished = downloads.filter((job) => job.state === 'done').length
  // What Cancel all takes off: everything not saved or failed, paused ones too.
  const going = downloads.filter((job) => job.state !== 'done' && job.state !== 'failed').length
  const [asking, setAsking] = useState(false)
  const [chosen, setChosen] = useState<Filter>('all')
  const chips = downloads.length > FILTER_FROM
  const counts: Record<Filter, number> = { all: downloads.length, going: 0, failed: 0, done: 0 }
  for (const job of downloads) counts[filterOf(job)] += 1
  // Once the list is short again, or the chosen kind runs out, it shows them all.
  const filter = chips && counts[chosen] > 0 ? chosen : 'all'
  const shown = batchesOf(filter === 'all' ? ordered : ordered.filter((job) => filterOf(job) === filter))
  const [showAll, setShowAll] = useState(false)
  const listed = showAll ? shown : shown.slice(0, SHOWN_DOWNLOADS)

  async function act(run: () => Promise<void>) {
    setProblem(null)
    try {
      await run()
    } catch (error) {
      setProblem(error instanceof LookupFailed ? error.problem : NOT_ANSWERING)
    }
  }

  return (
    <section id="downloads" className="card downloads" aria-labelledby="downloads-title" tabIndex={-1}>
      <div className="downloads-head">
        <h2 id="downloads-title" className="panel-title">
          Downloads
        </h2>
        {(unfinished || paused) && (
          <button
            type="button"
            className="link-button downloads-pause"
            aria-pressed={paused}
            onClick={() => void act(() => onPauseAll(!paused))}
          >
            {paused ? 'Resume all' : 'Pause all'}
          </button>
        )}
        {going > 0 && (
          <button type="button" className="link-button downloads-cancel" aria-expanded={asking} onClick={() => setAsking(!asking)}>
            Cancel all
          </button>
        )}
        {finished > 0 && (
          <button
            type="button"
            className="link-button downloads-clear"
            aria-label={`Clear finished: take ${finished} saved ${finished === 1 ? 'download' : 'downloads'} off the list. The files stay.`}
            onClick={() => void act(onClearFinished)}
          >
            Clear finished
          </button>
        )}
      </div>
      {problem && (
        <p className="note tone-bad" role="alert">
          {problem.what}. {problem.todo}
        </p>
      )}
      {asking && going > 0 && (
        <div className="downloads-confirm" role="group" aria-label="Cancel all downloads?">
          <p className="note">
            Cancel {going === 1 ? 'the 1 download' : `all ${going} downloads`} that {going === 1 ? 'has' : 'have'} not finished? They come off
            the list and stop where they are. Saved and failed ones stay. To stop for a while and carry on later, press Pause all instead.
          </p>
          <div className="field-row">
            <button
              type="button"
              className="button button-danger"
              onClick={() =>
                void act(async () => {
                  await onCancelAll()
                  setAsking(false)
                })
              }
            >
              Cancel {going === 1 ? 'it' : `all ${going}`}
            </button>
            <button type="button" className="button button-quiet" onClick={() => setAsking(false)}>
              Keep them
            </button>
          </div>
        </div>
      )}
      {paused && (
        <p className="note tone-warn" role="status">
          Downloads are paused. Nothing starts until you press Resume all, and paused ones carry on from where they stopped.
        </p>
      )}
      {ordered.length === 0 && <p className="note">Nothing yet. Downloads show here with their progress.</p>}
      {batchesOf(downloads).length > 1 && <ListSummary downloads={downloads} paused={paused} />}
      {chips && (
        <div className="chip-picks chip-picks-small downloads-filter" role="group" aria-label="Show">
          {FILTERS.filter((f) => f.id === 'all' || counts[f.id] > 0).map((f) => (
            <button
              key={f.id}
              type="button"
              className="chip-pick"
              aria-pressed={filter === f.id}
              onClick={() => setChosen(f.id)}
            >
              {f.label} <span className="chip-count">{counts[f.id]}</span>
            </button>
          ))}
        </div>
      )}
      <ul className="download-list">
        {listed.map((batch) => {
          const rows = batch.jobs.map((job) => (
            <DownloadRow
              key={job.id}
              job={job}
              onRetry={() => void act(() => onRetry(job.id))}
              onRemove={() => void act(() => onRemove(job.id))}
              onShow={onShow && (() => onShow(job.id))}
              onOpen={onOpen && (() => onOpen(job.id))}
              onHold={(held) => void act(() => onHold(job.id, held))}
              onMove={(where) => void act(() => onMove(job.id, where))}
              place={job.state === 'waiting' ? { at: waiting.indexOf(job), of: waiting.length } : null}
            />
          ))
          return batch.jobs.length === 1 ? (
            rows
          ) : (
            <BatchCard key={batch.id} batch={batch} paused={paused}>
              {rows}
            </BatchCard>
          )
        })}
      </ul>
      {shown.length > SHOWN_DOWNLOADS && (
        <div className="downloads-more">
          <button
            type="button"
            className="link-button"
            aria-expanded={showAll}
            onClick={() => {
              setShowAll(!showAll)
              // Back to the top of the list, not left far below it.
              if (showAll) document.getElementById('downloads-title')?.scrollIntoView?.({ block: 'nearest' })
            }}
          >
            {showAll ? 'Show fewer' : `Show all ${shown.length} downloads`}
          </button>
        </div>
      )}
    </section>
  )
}

/** Totals in words: what they come to, how far along, and about how long is left. */
function totalWords(downloads: Job[], paused: boolean) {
  const totals = listTotals(downloads)
  const finished = totals.count > 0 && totals.saved === totals.count
  const percent = Math.floor(totals.percent)
  let size = 'Sizes not known yet'
  if (totals.size !== null) {
    size = totals.exact ? `${formatSize(totals.size)} in all` : `About ${formatSize(totals.size)} in all`
    if (totals.unknown > 0) size += `, and ${totals.unknown} not known yet`
  }
  let left = ''
  if (!finished) {
    if (totals.secondsLeft !== null) left = totals.secondsLeft < 1 ? 'Almost done' : `About ${timeLeft(totals.secondsLeft)}`
    else if (totals.convertingLeft !== null) {
      // All downloaded: the sound is being converted, which says how long it has left.
      const busy = downloads.some((job) => job.state === 'downloading' || job.state === 'waiting')
      if (!busy) return { totals, finished, percent, size, status: `Converting · about ${timeLeft(totals.convertingLeft)}` }
    }
    else if (paused || downloads.every((job) => job.held || job.retry_at !== null || job.state === 'done' || job.state === 'failed')) left = 'Paused'
    else if (!downloads.some((job) => job.state === 'downloading' || job.state === 'finishing')) left = 'Waiting'
  }
  return { totals, finished, percent, size, status: left ? `${percent}% · ${left}` : `${percent}%` }
}

/**
 * Downloads started together, such as a playlist: one card with how many are
 * saved, what they come to, how far along, and about how long is left. Pressing
 * it shows each download, with its own progress, size and time left.
 */
function BatchCard({ batch, paused, children }: { batch: Batch; paused: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { totals, finished, percent, size, status } = totalWords(batch.jobs, paused)
  const failed = batch.jobs.filter((job) => job.state === 'failed').length
  const held = batch.jobs.filter((job) => job.state === 'waiting' && (job.held || job.retry_at !== null)).length
  const title = batch.title || `${batch.jobs.length} downloads`
  const tone = finished && !failed ? 'ok' : failed ? 'bad' : 'accent'
  const listId = `batch-${batch.id}`
  return (
    <li className="download download-batch">
      <button type="button" className="batch-head" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        <div className="download-top">
          <span className="batch-arrow" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          <div className="download-text">
            <div className="download-title">{title}</div>
            <div className="download-line">
              {totals.saved} of {totals.count} saved
              {failed > 0 && <span className="tone-bad"> · {failed} failed</span>}
              {held > 0 && <span className="tone-warn"> · {held} paused</span>} · {size}
            </div>
          </div>
          <span className={`download-status tone-${tone}`}>{finished && !failed ? 'Saved' : status}</span>
        </div>
        <div className="progress" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className={`progress-fill progress-${finished ? 'ok' : 'accent'}`} style={{ width: `${totals.percent}%` }} />
        </div>
      </button>
      {open && (
        <ul className="download-list batch-list" id={listId} aria-label={`The downloads of ${title}`}>
          {children}
        </ul>
      )}
    </li>
  )
}

/** A list of two or more: how many are saved, what they come to, how far along, and about how long is left. */
function ListSummary({ downloads, paused }: { downloads: Job[]; paused: boolean }) {
  const { totals, finished, percent, size, status } = totalWords(downloads, paused)
  if (totals.count < 2) return null
  return (
    <div className="downloads-total" role="group" aria-label="All downloads">
      <div className="download-top">
        <div className="download-text">
          <div className="downloads-total-title">
            {totals.saved} of {totals.count} saved
          </div>
          <div className="downloads-total-line">{size}</div>
        </div>
        <span className={`download-status tone-${finished ? 'ok' : 'accent'}`}>{status}</span>
      </div>
      <div className="progress" role="progressbar" aria-label="All downloads" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className={`progress-fill progress-${finished ? 'ok' : 'accent'}`} style={{ width: `${totals.percent}%` }} />
      </div>
    </div>
  )
}

interface DownloadRowProps {
  job: Job
  onRetry: () => void
  onRemove: () => void
  onShow?: () => Promise<void>
  onOpen?: () => Promise<void>
  onHold: (held: boolean) => void
  onMove: (where: MoveTo) => void
  /** Where a waiting one is among those waiting, counting from 0. */
  place: { at: number; of: number } | null
}

function DownloadRow({ job, onRetry, onRemove, onShow, onOpen, onHold, onMove, place }: DownloadRowProps) {
  const [showDetails, setShowDetails] = useState(false)
  const [showProblem, setShowProblem] = useState<string | null>(null)
  const failed = job.state === 'failed'
  const paused = pausedWords(job)
  const active = job.state === 'waiting' || job.state === 'downloading' || job.state === 'finishing'
  const percent = barPercent(job)
  const tone = failed ? 'bad' : job.state === 'done' ? 'ok' : paused || job.held ? 'warn' : 'accent'
  const canHold = job.state === 'waiting' || job.state === 'downloading'
  // One file to open: a video split into chapters has its files in a folder instead.
  const canOpen = job.state === 'done' && !!job.file && job.files === 1

  return (
    <li className="download">
      <div className="download-top">
        <div className="download-text">
          <div className="download-title">{job.title}</div>
          <div className="download-line">
            <PathText text={jobLine(job)} />
          </div>
        </div>
        <span className={`download-status tone-${tone}`}>{jobStatus(job)}</span>
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-label={job.title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div className={`progress-fill progress-${tone}`} style={{ width: `${percent}%` }} />
      </div>

      {failed && job.problem && (
        <div className="alert alert-bad" role="alert">
          <WarningIcon className="alert-icon" size={20} />
          <div className="alert-text">
            <div className="alert-title">{job.problem.what}</div>
            <div className="alert-todo">
              <strong>What to do:</strong> {job.problem.todo}
            </div>
            <div className="alert-actions">
              {job.problem.retry && (
                <button type="button" className="button button-small button-primary" onClick={onRetry}>
                  Try again
                </button>
              )}
              <button type="button" className="button button-quiet" onClick={onRemove}>
                Remove
              </button>
              {job.problem.details && (
                <button
                  type="button"
                  className="link-button"
                  aria-expanded={showDetails}
                  onClick={() => setShowDetails(!showDetails)}
                >
                  {showDetails ? 'Hide details' : 'Details'}
                </button>
              )}
            </div>
            {showDetails && <pre className="detail">{job.problem.details}</pre>}
          </div>
        </div>
      )}

      {paused && (
        <div className="alert alert-warn" role="status">
          <WarningIcon className="alert-icon" size={20} />
          <div className="alert-text">
            <div className="alert-title">{paused.what}</div>
            <div className="alert-todo">{paused.todo}</div>
            <div className="alert-actions">
              <button type="button" className="button button-small" onClick={onRetry}>
                Try now
              </button>
              <button type="button" className="button button-quiet" onClick={onRemove}>
                Cancel
              </button>
              {job.problem?.details && (
                <button
                  type="button"
                  className="link-button"
                  aria-expanded={showDetails}
                  onClick={() => setShowDetails(!showDetails)}
                >
                  {showDetails ? 'Hide details' : 'Details'}
                </button>
              )}
            </div>
            {showDetails && job.problem && <pre className="detail">{job.problem.details}</pre>}
          </div>
        </div>
      )}

      {!failed && !paused && (
        <div className="download-actions">
          {place && place.at > 0 && !job.held && (
            <button type="button" className="link-button" aria-label={`Download next: ${job.title}`} onClick={() => onMove('top')}>
              Download next
            </button>
          )}
          {place && place.at > 0 && (
            <button type="button" className="link-button" aria-label={`Move up: ${job.title}`} onClick={() => onMove('up')}>
              Move up
            </button>
          )}
          {place && place.at < place.of - 1 && (
            <button type="button" className="link-button" aria-label={`Move down: ${job.title}`} onClick={() => onMove('down')}>
              Move down
            </button>
          )}
          {canHold && (
            <button
              type="button"
              className="link-button"
              aria-label={`${job.held ? 'Resume' : 'Pause'}: ${job.title}`}
              onClick={() => onHold(!job.held)}
            >
              {job.held ? 'Resume' : 'Pause'}
            </button>
          )}
          {canOpen &&
            (onOpen ? (
              <button
                type="button"
                className="link-button"
                aria-label={`Open: ${job.title}`}
                onClick={() => {
                  setShowProblem(null)
                  onOpen().catch((error: unknown) =>
                    setShowProblem(error instanceof LookupFailed ? error.problem.what : NOT_ANSWERING.what),
                  )
                }}
              >
                Open
              </button>
            ) : (
              <a className="link-button" href={downloadFileUrl(job.id)} target="_blank" rel="noreferrer" aria-label={`Open: ${job.title}`}>
                Open
              </a>
            ))}
          {onShow && job.state === 'done' && job.file && (
            <button
              type="button"
              className="link-button download-show"
              aria-label={`Show in folder: ${job.title}`}
              onClick={() => {
                setShowProblem(null)
                onShow().catch((error: unknown) =>
                  setShowProblem(error instanceof LookupFailed ? error.problem.what : NOT_ANSWERING.what),
                )
              }}
            >
              Show in folder
            </button>
          )}
          <button
            type="button"
            className="link-button download-remove"
            aria-label={`${active ? 'Cancel' : 'Remove from the list'}: ${job.title}`}
            onClick={onRemove}
          >
            {active ? 'Cancel' : 'Remove from the list'}
          </button>
        </div>
      )}
      {showProblem && (
        <p className="note tone-bad" role="alert">
          {showProblem}
        </p>
      )}
    </li>
  )
}
