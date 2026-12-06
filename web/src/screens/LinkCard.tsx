import { useState, type FormEvent } from 'react'
import type { Problem } from '../api.ts'
import { WarningIcon } from '../components/icons.tsx'

interface LinkCardProps {
  link: string
  onLink: (link: string) => void
  onLookUp: () => void
  looking: boolean
  problem: Problem | null
  /** The computer files are saved on, when this page is open somewhere else. Null on that computer. */
  computer: string | null
}

/** The link box at the top of the settings screen, with "Look it up" and any error. */
export function LinkCard({ link, onLink, onLookUp, looking, problem, computer }: LinkCardProps) {
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!looking) onLookUp()
  }

  return (
    <section className="card" aria-labelledby="link-title">
      <h1 id="link-title" className="headline">
        Paste a link. Pick what you want. Done.
      </h1>
      <p className="lede">
        Works with single videos and whole playlists.{' '}
        {computer ? `Files are saved on ${computer}, not on this device.` : 'Files are saved on this computer.'}
      </p>
      <form className="link-form" onSubmit={submit} noValidate>
        <label htmlFor="url" className="panel-label link-label">
          Video or playlist link
        </label>
        <div className="link-row">
          <input
            id="url"
            className="field link-field"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            value={link}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? 'link-problem' : undefined}
            onChange={(event) => onLink(event.target.value)}
          />
          <button type="submit" className="button button-primary link-button-go" disabled={looking}>
            {looking ? 'Looking it up…' : 'Look it up'}
          </button>
        </div>
      </form>
      {looking && (
        <p className="note" role="status">
          Asking the site about this link. This takes a few seconds, longer for a big playlist.
        </p>
      )}
      {problem && !looking && <ProblemBox id="link-problem" problem={problem} onRetry={onLookUp} />}
    </section>
  )
}

/** A "what happened / what to do" box, with the raw error behind a Details link. */
export function ProblemBox({ id, problem, onRetry }: { id?: string; problem: Problem; onRetry?: () => void }) {
  const [showDetails, setShowDetails] = useState(false)
  return (
    <div id={id} className="alert alert-bad" role="alert">
      <WarningIcon className="alert-icon" size={20} />
      <div className="alert-text">
        <div className="alert-title">{problem.what}</div>
        <div className="alert-todo">{problem.todo}</div>
        {(problem.retry || problem.details) && (
          <div className="alert-actions">
            {problem.retry && onRetry && (
              <button type="button" className="button button-quiet" onClick={onRetry}>
                Try again
              </button>
            )}
            {problem.details && (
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
        )}
        {showDetails && <pre className="detail">{problem.details}</pre>}
      </div>
    </div>
  )
}
