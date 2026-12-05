import { useEffect, useState } from 'react'
import { LookupFailed, NOT_ANSWERING, commandFor, type DownloadPlan, type Found, type Problem } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import { summaryRows, type Prepared } from '../lookup/plan.ts'
import { ProblemBox } from './LinkCard.tsx'

interface SummaryCardProps {
  found: Found
  picked: boolean[]
  choice: Choice
  prepared: Prepared
  /** The folder files are saved in. */
  saveFolder: string
  /** Opens the "Check the names" screen. */
  onNext: () => void
}

const problemOf = (error: unknown): Problem => (error instanceof LookupFailed ? error.problem : NOT_ANSWERING)

/** "Ready to go": what is about to be saved, the way on to the names check, and the yt-dlp command for the curious. */
export function SummaryCard({ found, picked, choice, prepared, saveFolder, onNext }: SummaryCardProps) {
  const [showCommand, setShowCommand] = useState(false)
  const [command, setCommand] = useState<{ text: string; split: boolean } | null>(null)
  const [commandProblem, setCommandProblem] = useState<Problem | null>(null)
  const { plan } = prepared
  const rows = summaryRows(found, picked, choice, prepared, saveFolder)
  const nothing = plan.items.length === 0
  const planKey = JSON.stringify(plan)

  useEffect(() => {
    if (!showCommand || nothing) return
    let current = true
    setCommandProblem(null)
    // Wait for typing to settle, since every change of name changes the plan.
    const timer = setTimeout(() => {
      commandFor(JSON.parse(planKey) as DownloadPlan)
        .then((answer) => {
          if (current) setCommand({ text: answer.command, split: answer.split })
        })
        .catch((error: unknown) => {
          if (current) setCommandProblem(problemOf(error))
        })
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [showCommand, planKey, nothing])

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
      <button type="button" className="button button-primary button-big" disabled={nothing} onClick={onNext}>
        {nothing ? 'Pick at least one video' : 'Next: check the names'}
      </button>
      {!nothing && <p className="note summary-added">Nothing downloads yet. You confirm on the next screen.</p>}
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
          {command && !commandProblem && (
            <pre className="detail command" aria-label="The yt-dlp command">
              {command.text}
            </pre>
          )}
          {!command && !commandProblem && <p className="note">Working it out…</p>}
          {commandProblem && <ProblemBox problem={commandProblem} />}
          {command && !commandProblem && (command.split || plan.items.length > 1) && (
            <p className="note">
              {plan.items.length > 1 ? 'This is the command for the first video. The others run the same way. ' : ''}
              {command.split ? 'FrostByte then cuts the file into one file per chapter with ffmpeg, and writes the tags.' : ''}
            </p>
          )}
        </>
      )}
    </section>
  )
}
