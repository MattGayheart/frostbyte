import { useState } from 'react'
import { LookupFailed, NOT_ANSWERING, type Job, type Problem } from '../api.ts'
import { WarningIcon } from '../components/icons.tsx'
import { jobLine, jobPercent, jobStatus } from '../lookup/progress.ts'

interface DownloadsCardProps {
  /** Oldest first. */
  downloads: Job[]
  onRetry: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
}

/** The Downloads list: newest first, with live progress and friendly failures. */
export function DownloadsCard({ downloads, onRetry, onRemove }: DownloadsCardProps) {
  const [problem, setProblem] = useState<Problem | null>(null)
  const newestFirst = [...downloads].reverse()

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
      <h2 id="downloads-title" className="panel-title">
        Downloads
      </h2>
      {problem && (
        <p className="note tone-bad" role="alert">
          {problem.what}. {problem.todo}
        </p>
      )}
      {newestFirst.length === 0 && <p className="note">Nothing yet. Downloads show here with their progress.</p>}
      <ul className="download-list">
        {newestFirst.map((job) => (
          <DownloadRow
            key={job.id}
            job={job}
            onRetry={() => void act(() => onRetry(job.id))}
            onRemove={() => void act(() => onRemove(job.id))}
          />
        ))}
      </ul>
    </section>
  )
}

function DownloadRow({ job, onRetry, onRemove }: { job: Job; onRetry: () => void; onRemove: () => void }) {
  const [showDetails, setShowDetails] = useState(false)
  const failed = job.state === 'failed'
  const active = job.state === 'waiting' || job.state === 'downloading' || job.state === 'finishing'
  const percent = jobPercent(job)
  const tone = failed ? 'bad' : job.state === 'done' ? 'ok' : 'accent'

  return (
    <li className="download">
      <div className="download-top">
        <div className="download-text">
          <div className="download-title">{job.title}</div>
          <div className="download-line">{jobLine(job)}</div>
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

      {!failed && (
        <button
          type="button"
          className="link-button download-remove"
          aria-label={`${active ? 'Cancel' : 'Remove from the list'}: ${job.title}`}
          onClick={onRemove}
        >
          {active ? 'Cancel' : 'Remove from the list'}
        </button>
      )}
    </li>
  )
}
