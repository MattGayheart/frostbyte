import { useState } from 'react'
import { LookupFailed, NOT_ANSWERING, type Job, type Problem } from '../api.ts'
import { WarningIcon } from '../components/icons.tsx'
import { PathText } from '../components/PathText.tsx'
import { jobLine, jobPercent, jobStatus, pausedWords } from '../lookup/progress.ts'

interface DownloadsCardProps {
  /** Oldest first. */
  downloads: Job[]
  onRetry: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  /** Take the finished ones off the list. */
  onClearFinished: () => Promise<void>
  /** Open the file manager at a saved file. Left out where that cannot be done, such as on a phone. */
  onShow?: (id: string) => Promise<void>
}

type Filter = 'all' | 'going' | 'failed' | 'done'

/** A list longer than this gets chips to show one kind of download at a time. */
export const FILTER_FROM = 10

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'going', label: 'In progress' },
  { id: 'failed', label: 'Failed' },
  { id: 'done', label: 'Saved' },
]

function filterOf(job: Job): Filter {
  return job.state === 'failed' ? 'failed' : job.state === 'done' ? 'done' : 'going'
}

/** The Downloads list: newest first, with live progress and friendly failures. */
export function DownloadsCard({ downloads, onRetry, onRemove, onClearFinished, onShow }: DownloadsCardProps) {
  const [problem, setProblem] = useState<Problem | null>(null)
  const newestFirst = [...downloads].reverse()
  const finished = downloads.filter((job) => job.state === 'done').length
  const [chosen, setChosen] = useState<Filter>('all')
  const chips = downloads.length > FILTER_FROM
  const counts: Record<Filter, number> = { all: downloads.length, going: 0, failed: 0, done: 0 }
  for (const job of downloads) counts[filterOf(job)] += 1
  // Once the list is short again, or the chosen kind runs out, it shows them all.
  const filter = chips && counts[chosen] > 0 ? chosen : 'all'
  const shown = filter === 'all' ? newestFirst : newestFirst.filter((job) => filterOf(job) === filter)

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
      {newestFirst.length === 0 && <p className="note">Nothing yet. Downloads show here with their progress.</p>}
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
        {shown.map((job) => (
          <DownloadRow
            key={job.id}
            job={job}
            onRetry={() => void act(() => onRetry(job.id))}
            onRemove={() => void act(() => onRemove(job.id))}
            onShow={onShow && (() => onShow(job.id))}
          />
        ))}
      </ul>
    </section>
  )
}

interface DownloadRowProps {
  job: Job
  onRetry: () => void
  onRemove: () => void
  onShow?: () => Promise<void>
}

function DownloadRow({ job, onRetry, onRemove, onShow }: DownloadRowProps) {
  const [showDetails, setShowDetails] = useState(false)
  const [showProblem, setShowProblem] = useState<string | null>(null)
  const failed = job.state === 'failed'
  const paused = pausedWords(job)
  const active = job.state === 'waiting' || job.state === 'downloading' || job.state === 'finishing'
  const percent = jobPercent(job)
  const tone = failed ? 'bad' : job.state === 'done' ? 'ok' : paused ? 'warn' : 'accent'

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
