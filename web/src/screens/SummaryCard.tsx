import { useEffect, useState } from 'react'
import { LookupFailed, NOT_ANSWERING, commandFor, startDownload, type DownloadPlan, type Found, type Problem } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import { summaryRows } from '../lookup/plan.ts'
import { ProblemBox } from './LinkCard.tsx'

interface SummaryCardProps {
  found: Found
  picked: boolean[]
  choice: Choice
  plan: DownloadPlan
  /** The folder files are saved in. */
  saveFolder: string
  /** Called once the videos are in the Downloads list. */
  onStarted: () => void
}

const problemOf = (error: unknown): Problem => (error instanceof LookupFailed ? error.problem : NOT_ANSWERING)

/**
 * "Ready to go": what is about to be saved, the Download button, and the
 * yt-dlp command for the curious. The names check screen slots in before
 * downloading in a later stage.
 */
export function SummaryCard({ found, picked, choice, plan, saveFolder, onStarted }: SummaryCardProps) {
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [added, setAdded] = useState<number | null>(null)
  const [showCommand, setShowCommand] = useState(false)
  const [command, setCommand] = useState<string | null>(null)
  const [commandProblem, setCommandProblem] = useState<Problem | null>(null)
  const rows = summaryRows(found, picked, choice, plan, saveFolder)
  const nothing = plan.items.length === 0
  const planKey = JSON.stringify(plan)

  // A change of choices means the last result no longer describes what is on screen.
  useEffect(() => {
    setAdded(null)
    setProblem(null)
  }, [planKey])

  useEffect(() => {
    if (!showCommand || nothing) return
    let current = true
    setCommand(null)
    setCommandProblem(null)
    commandFor(JSON.parse(planKey) as DownloadPlan)
      .then((answer) => {
        if (current) setCommand(answer.command)
      })
      .catch((error: unknown) => {
        if (current) setCommandProblem(problemOf(error))
      })
    return () => {
      current = false
    }
  }, [showCommand, planKey, nothing])

  async function download() {
    setStarting(true)
    setProblem(null)
    try {
      const answer = await startDownload(plan)
      setAdded(answer.added.length)
      onStarted()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setStarting(false)
    }
  }

  return (
    <section className="card summary" aria-labelledby="summary-title">
      <h2 id="summary-title" className="panel-title">
        Ready to go
      </h2>
      <dl className="summary-rows">
        {rows.map((row) => (
          <div key={row.label} className="summary-row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        className="button button-primary button-big"
        disabled={nothing || starting}
        onClick={() => void download()}
      >
        {nothing ? 'Pick at least one video' : starting ? 'Adding to Downloads…' : 'Download'}
      </button>
      {added !== null && !problem && (
        <p className="note summary-added" role="status">
          {added === 1 ? 'Added it to the Downloads list.' : `Added ${added} videos to the Downloads list.`}
        </p>
      )}
      {problem && <ProblemBox problem={problem} onRetry={() => void download()} />}
      {!nothing && (
        <button
          type="button"
          className="link-button link-button-muted"
          aria-expanded={showCommand}
          onClick={() => setShowCommand(!showCommand)}
        >
          {showCommand ? 'Hide the yt-dlp command' : 'Show the yt-dlp command'}
        </button>
      )}
      {showCommand && !nothing && (
        <>
          {command && (
            <pre className="detail command" aria-label="The yt-dlp command">
              {command}
            </pre>
          )}
          {!command && !commandProblem && <p className="note">Working it out…</p>}
          {commandProblem && <ProblemBox problem={commandProblem} />}
          {command && plan.items.length > 1 && (
            <p className="note">This is the command for the first video. The others run the same way.</p>
          )}
        </>
      )}
    </section>
  )
}
