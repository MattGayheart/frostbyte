import { useEffect, useState } from 'react'
import { LookupFailed, NOT_ANSWERING, commandFor, type DownloadPlan, type Found, type Problem } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import { fileCount, summaryRows, type Prepared } from '../lookup/plan.ts'
import { treeLines } from '../naming/naming.ts'
import { FolderTree } from './FolderTree.tsx'
import { ProblemBox } from './LinkCard.tsx'
import { PhoneBar, folderName } from './PhoneBar.tsx'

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
  const nothing = prepared.plan.items.length === 0

  return (
    <section className="card summary" aria-labelledby="summary-title">
      <h2 id="summary-title" className="panel-title">
        Ready to go
      </h2>
      <SummaryRows found={found} picked={picked} choice={choice} prepared={prepared} saveFolder={saveFolder} />
      <button type="button" className="button button-primary button-big" disabled={nothing} onClick={onNext}>
        {nothing ? 'Pick at least one video' : 'Next: check the names'}
      </button>
      {!nothing && <p className="note summary-added">Nothing downloads yet. You confirm on the next screen.</p>}
      {!nothing && <CommandDetails plan={prepared.plan} />}
    </section>
  )
}

/** The "Ready to go" rows: what is saved, the extras, the naming and the first file. */
export function SummaryRows({ found, picked, choice, prepared, saveFolder }: Omit<SummaryCardProps, 'onNext'>) {
  const rows = summaryRows(found, picked, choice, prepared, saveFolder)
  return (
    <dl className="summary-rows">
      {rows.map((row) => (
        <div key={row.label} className="summary-row">
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** "Show the yt-dlp command", for the curious. */
export function CommandDetails({ plan }: { plan: DownloadPlan }) {
  const [showCommand, setShowCommand] = useState(false)
  const [command, setCommand] = useState<{ text: string; split: boolean } | null>(null)
  const [commandProblem, setCommandProblem] = useState<Problem | null>(null)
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

  if (nothing) return null
  return (
    <>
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
    </>
  )
}

/** The most files listed in the phone's "See details" sheet. */
const SHEET_FILES = 8

/** On a phone, "Ready to go" lives in the bar pinned to the bottom of the screen and the sheet above it. */
export function SummaryBar({ found, picked, choice, prepared, saveFolder, onNext }: SummaryCardProps) {
  const { plan, files, context, layout } = prepared
  const nothing = plan.items.length === 0
  const first = files[0]
  const separator = saveFolder.includes('\\') ? '\\' : '/'
  const shown = files.slice(0, SHEET_FILES)
  const hidden = files.length - shown.length
  return (
    <PhoneBar
      label="Your first file"
      count={nothing ? '' : fileCount(files.length, context.kind, layout.split)}
      folder={first ? [folderName(saveFolder), ...first.folders].join(separator) : 'Nothing picked yet'}
      file={first ? first.name + (context.extension ? `.${context.extension}` : '') : 'Pick at least one video'}
      sheetTitle="Ready to go"
      sheetButton="See details"
      primary={{ label: nothing ? 'Pick a video' : 'Next: check names', onClick: onNext, disabled: nothing }}
    >
      <SummaryRows found={found} picked={picked} choice={choice} prepared={prepared} saveFolder={saveFolder} />
      {shown.length > 0 && (
        <div className="preview">
          <div className="preview-label">This is what you will get</div>
          <FolderTree
            lines={treeLines(saveFolder, shown, context.extension)}
            label="Folders and files"
            more={hidden > 0 ? `and ${hidden} more` : null}
          />
        </div>
      )}
      <CommandDetails plan={plan} />
    </PhoneBar>
  )
}
