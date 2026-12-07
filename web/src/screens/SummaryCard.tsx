import { useEffect, useState, type ReactNode } from 'react'
import { LookupFailed, NOT_ANSWERING, commandFor, startDownload, type DownloadPlan, type Found, type Job, type Problem } from '../api.ts'
import { PathText } from '../components/PathText.tsx'
import type { Choice } from '../lookup/choice.ts'
import { estimatedBytes, fileCount, summaryRows, type Prepared, type Reading } from '../lookup/plan.ts'
import { planFileCount } from '../lookup/conflicts.ts'
import { clashTitle } from '../naming/naming.ts'
import type { FileChecks } from '../useFileChecks.ts'
import { AlreadyThere } from './AlreadyThere.tsx'
import { ProblemBox } from './LinkCard.tsx'
import { PhoneBar, folderName } from './PhoneBar.tsx'
import { RoomWarning } from './RoomWarning.tsx'

interface SummaryCardProps {
  found: Found
  picked: boolean[]
  choice: Choice
  prepared: Prepared
  /** The folder files are saved in. */
  saveFolder: string
  download: Download
  /** Files already there, and what the person chose for each. */
  checks: FileChecks
  onShowDownloads: () => void
  /** "Keep watching for new videos", for a channel or playlist. */
  watch?: ReactNode
}

const problemOf = (error: unknown): Problem => (error instanceof LookupFailed ? error.problem : NOT_ANSWERING)

/** Downloading from "Ready to go": the button, and how the download is going. */
export interface Download {
  start: () => void
  disabled: boolean
  label: string
  /** The label on a phone's bar, where there is less room. */
  shortLabel: string
  /** A line under the button: added, downloading, saved. */
  status: string | null
  /** Why Download waits a while, when many videos are read first. */
  slow: string | null
  problem: Problem | null
  /** True when these names are already in the Downloads list. */
  sent: boolean
  started: boolean
}

/**
 * Starts the download of what steps 1 to 4 set up. Blocked while a playlist's
 * videos are still read (when their chapters, dates or years go into the names),
 * when two files would get the same name, and once these exact names were sent.
 */
export function useDownload(
  prepared: Prepared | null,
  /** Files already there, and what the person chose for each. Its plan is the one sent. */
  checks: FileChecks,
  /** While a playlist's videos are read: how many are done, of how many, and why it takes a while. */
  reading: Reading | null,
  downloads: Job[] | null,
  saveFolder: string,
  onStarted: () => void,
  /** A new link starts afresh. */
  resetKey: string,
): Download {
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [started, setStarted] = useState<string[] | null>(null)
  /** The plan last sent to Downloads, so the same names are not sent twice by accident. */
  const [sentPlan, setSentPlan] = useState<string | null>(null)

  useEffect(() => {
    setStarted(null)
    setSentPlan(null)
    setProblem(null)
  }, [resetKey])

  const plan = checks.plan
  const planKey = plan ? JSON.stringify(plan) : ''
  const sent = sentPlan === planKey
  const files = prepared?.files.length ?? 0
  const clashCount = prepared?.clashing.length ?? 0
  const clashing = clashCount > 0
  const sending = plan ? planFileCount(plan) : 0
  const allSkipped = files > 0 && plan !== null && plan.items.length === 0
  const unit = prepared ? fileCount(sending, prepared.context.kind, prepared.layout.split) : ''
  const choose = checks.unresolved
  const partProblem = prepared?.partProblem ?? null

  async function start() {
    if (!plan || plan.items.length === 0) return
    setStarting(true)
    setProblem(null)
    try {
      // Pressed before the save folder was checked for this plan: check first.
      const sending = checks.checking ? await checks.checkNow() : plan
      if (!sending || sending.items.length === 0) return
      const answer = await startDownload(sending)
      setStarted(answer.added.map((j) => j.id))
      setSentPlan(JSON.stringify(sending))
      onStarted()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setStarting(false)
    }
  }

  const mine = started && downloads ? downloads.filter((d) => started.includes(d.id)) : []
  const done = mine.filter((d) => d.state === 'done').length
  const failed = mine.filter((d) => d.state === 'failed').length
  const running = mine.find((d) => d.state === 'downloading' || d.state === 'finishing')
  let status: string | null = null
  if (started && mine.length === 0) status = 'Added to the Downloads list.'
  else if (started && running) status = `Downloading ${running.title} · ${Math.floor(running.percent)}%`
  else if (started && done + failed === mine.length && mine.length > 0)
    status = failed ? `${done} saved, ${failed} failed.` : `Saved to ${saveFolder}.`
  else if (started) status = 'Waiting to start…'

  const nothing = files === 0
  const item = prepared?.context.item ?? { one: 'video', many: 'videos' }
  const [label, shortLabel] = nothing
    ? [`Pick at least one ${item.one}`, `Pick a ${item.one}`]
    : reading
      ? [`Reading the ${item.many}… ${reading.done} of ${reading.of}`, 'Reading…']
      : partProblem
        ? [partProblem, 'Fix the times']
        : clashing
        ? [clashTitle(clashCount), 'Names clash']
        : choose > 0
          ? [`Choose what to do with ${choose === 1 ? 'the file' : `${choose} files`} already there`, 'Choose first']
          : allSkipped
            ? ['Every file is skipped', 'All skipped']
            : starting
              ? ['Adding to Downloads…', 'Adding…']
              : sent
                ? ['Added to Downloads', 'Added']
                : [`Download ${unit}`, 'Download']

  return {
    start: () => void start(),
    disabled: nothing || reading !== null || partProblem !== null || clashing || choose > 0 || allSkipped || starting || sent,
    label,
    shortLabel,
    status,
    slow: reading?.slow ?? null,
    problem,
    sent,
    started: started !== null,
  }
}

/** "Ready to go": the Download button, what is about to be saved, and the yt-dlp command for the curious. */
export function SummaryCard({ found, picked, choice, prepared, saveFolder, download, checks, onShowDownloads, watch }: SummaryCardProps) {
  const nothing = prepared.plan.items.length === 0

  return (
    <section className="card summary" aria-labelledby="summary-title">
      <h2 id="summary-title" className="panel-title">
        Ready to go
      </h2>
      <button type="button" className="button button-primary button-big" disabled={download.disabled} onClick={download.start}>
        {download.label}
      </button>
      {download.slow && <p className="note tone-warn">{download.slow}</p>}
      <AlreadyThere checks={checks} />
      {!nothing && (
        <RoomWarning room={checks.room} bytes={estimatedBytes(found, picked, choice)} onCheckAgain={() => void checks.checkNow()} />
      )}
      {download.problem && <ProblemBox problem={download.problem} onRetry={download.start} />}
      {download.status && (
        <>
          <p className="note summary-status" role="status">
            <PathText text={download.status} />
          </p>
          <button type="button" className="button button-quiet" onClick={onShowDownloads}>
            See all downloads
          </button>
        </>
      )}
      {download.started && !download.sent && (
        <p className="note">You changed something since adding them. Download again to save a copy with the changes.</p>
      )}
      {watch}
      <SummaryRows found={found} picked={picked} choice={choice} prepared={prepared} saveFolder={saveFolder} />
      {!nothing && <CommandDetails plan={checks.plan ?? prepared.plan} item={prepared.context.item.one} />}
    </section>
  )
}

type RowsProps = Pick<SummaryCardProps, 'found' | 'picked' | 'choice' | 'prepared' | 'saveFolder'>

/** The "Ready to go" rows: what is saved, the extras, the metadata and the first file. */
export function SummaryRows({ found, picked, choice, prepared, saveFolder }: RowsProps) {
  const rows = summaryRows(found, picked, choice, prepared, saveFolder)
  return (
    <dl className="summary-rows">
      {rows.map((row) => (
        <div key={row.label} className="summary-row">
          <dt>{row.label}</dt>
          <dd>{row.label === 'First file' ? <PathText text={row.value} /> : row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** "Show the yt-dlp command", for the curious. */
export function CommandDetails({ plan, item = 'video' }: { plan: DownloadPlan; item?: string }) {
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
              {plan.items.length > 1 ? `This is the command for the first ${item}. The others run the same way. ` : ''}
              {command.split ? 'FrostByte then cuts the file into one file per chapter with ffmpeg, and writes the tags.' : ''}
            </p>
          )}
        </>
      )}
    </>
  )
}

/** On a phone, "Ready to go" lives in the bar pinned to the bottom of the screen and the sheet above it. */
export function SummaryBar({ found, picked, choice, prepared, saveFolder, download, checks, onShowDownloads, watch }: SummaryCardProps) {
  const { plan, files, context, layout } = prepared
  const nothing = plan.items.length === 0
  const first = files[0]
  const separator = saveFolder.includes('\\') ? '\\' : '/'
  return (
    <PhoneBar
      label="Your first file"
      count={nothing ? '' : fileCount(files.length, context.kind, layout.split)}
      folder={first ? [folderName(saveFolder), ...first.folders].join(separator) : 'Nothing picked yet'}
      file={first ? first.name + (context.extension ? `.${context.extension}` : '') : `Pick at least one ${context.item.one}`}
      sheetTitle="Ready to go"
      sheetButton="See details"
      primary={{ label: download.shortLabel, onClick: download.start, disabled: download.disabled }}
      status={
        download.problem ? (
          <ProblemBox problem={download.problem} onRetry={download.start} />
        ) : (
          download.status && (
            <div className="phone-bar-status">
              <p className="tone-ok" role="status">
                <PathText text={download.status} />
              </p>
              <button type="button" className="link-button link-button-muted" onClick={onShowDownloads}>
                See all downloads
              </button>
            </div>
          )
        )
      }
    >
      {download.label !== download.shortLabel && download.disabled && <p className="note">{download.label}</p>}
      {download.slow && <p className="note tone-warn">{download.slow}</p>}
      <AlreadyThere checks={checks} />
      {!nothing && (
        <RoomWarning room={checks.room} bytes={estimatedBytes(found, picked, choice)} onCheckAgain={() => void checks.checkNow()} />
      )}
      {watch}
      <SummaryRows found={found} picked={picked} choice={choice} prepared={prepared} saveFolder={saveFolder} />
      <CommandDetails plan={checks.plan ?? plan} item={context.item.one} />
    </PhoneBar>
  )
}
