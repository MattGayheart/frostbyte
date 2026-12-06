import { useState } from 'react'
import { isBusy, type Health, type ToolStatus } from '../api.ts'
import { CheckIcon, ClockIcon, DownloadMark, WarningIcon } from './icons.tsx'

interface StatusCardProps {
  health: Health | null
  error: string | null
  checking: boolean
  fetching: boolean
  onGetTools: () => void
  onCheck: () => void
}

const WHAT_IT_DOES: Record<string, string> = {
  ytdlp: 'Does the downloading',
  ffmpeg: 'Merges, converts, splits and tags files',
  deno: 'Answers the JavaScript checks YouTube uses before it shares a video',
}

/** Said before a large download starts, so nobody is surprised by it. */
const DOWNLOAD_SIZE: Record<string, string> = {
  deno: 'About a 45 MB download',
}

const COUNT = ['no', 'one', 'two', 'three']

const WHERE_FROM: Record<string, string> = {
  app: "FrostByte's own copy",
  system: 'Already installed on this computer',
  custom: 'Your own copy, from a custom path',
}

function megabytes(bytes: number): string {
  return Math.round(bytes / 1_000_000).toLocaleString('en-US')
}

type Tone = 'ok' | 'warn' | 'bad' | 'accent'

/** The short status shown at the end of a tool's row: always an icon and words, never color alone. */
function badge(tool: ToolStatus): { tone: Tone; label: string; icon: 'check' | 'warning' | 'clock' | 'download' } {
  switch (tool.download.state) {
    case 'waiting':
      return { tone: 'accent', label: 'Waiting its turn', icon: 'clock' }
    case 'downloading':
      return { tone: 'accent', label: 'Downloading', icon: 'download' }
    case 'unpacking':
      return { tone: 'accent', label: 'Unpacking', icon: 'download' }
    case 'failed':
      if (tool.state !== 'ready') return { tone: 'bad', label: 'Download failed', icon: 'warning' }
  }
  if (tool.state === 'ready') return { tone: 'ok', label: 'Ready', icon: 'check' }
  if (tool.state === 'broken') return { tone: 'bad', label: 'Not working', icon: 'warning' }
  return { tone: 'warn', label: 'Not installed yet', icon: 'warning' }
}

function ToolRow({ tool }: { tool: ToolStatus }) {
  const [showDetail, setShowDetail] = useState(false)
  const status = badge(tool)
  const download = tool.download
  const percent = download.total > 0 ? Math.min(100, Math.round((download.received / download.total) * 100)) : 0
  const failed = download.state === 'failed' && tool.state !== 'ready'

  return (
    <li className="tool">
      <div className="tool-top">
        <div className="tool-text">
          <div className="tool-name">{tool.name}</div>
          <div className="tool-sub">{WHAT_IT_DOES[tool.key]}</div>
          {tool.state !== 'ready' && tool.can_download && !isBusy(tool) && DOWNLOAD_SIZE[tool.key] && (
            <div className="tool-sub">{DOWNLOAD_SIZE[tool.key]}</div>
          )}
        </div>
        <span className={`tool-badge tone-${status.tone}`}>
          {status.icon === 'check' && <CheckIcon size={16} />}
          {status.icon === 'warning' && <WarningIcon size={16} />}
          {status.icon === 'clock' && <ClockIcon size={16} />}
          {status.icon === 'download' && <DownloadMark size={16} />}
          {status.label}
        </span>
      </div>

      {tool.state === 'ready' && !isBusy(tool) && (
        <div className="tool-facts">
          <div>
            Version <strong>{tool.version}</strong>{' '}
            {tool.source && <span className="tool-source">· {WHERE_FROM[tool.source]}</span>}
          </div>
          <div className="tool-path">{tool.path}</div>
        </div>
      )}

      {download.state === 'downloading' && (
        <>
          <div
            className="progress"
            role="progressbar"
            aria-label={`Downloading ${tool.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className="progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <div className="tool-sub">
            {download.total > 0
              ? `${megabytes(download.received)} of ${megabytes(download.total)} MB`
              : `${megabytes(download.received)} MB so far`}
          </div>
        </>
      )}
      {download.state === 'unpacking' && <div className="tool-sub">Almost there. Unpacking the files.</div>}

      {failed && (
        <div className="alert alert-bad" role="alert">
          <WarningIcon size={20} className="alert-icon" />
          <div className="alert-text">
            <div className="alert-title">{download.error}</div>
            {download.detail && (
              <>
                <button
                  type="button"
                  className="link-button"
                  aria-expanded={showDetail}
                  onClick={() => setShowDetail(!showDetail)}
                >
                  {showDetail ? 'Hide details' : 'Details'}
                </button>
                {showDetail && <pre className="detail">{download.detail}</pre>}
              </>
            )}
          </div>
        </div>
      )}

      {!failed && !isBusy(tool) && tool.help && <div className="tool-help">{tool.help}</div>}
    </li>
  )
}

/** The first-run card: are the helper tools ready, and a button to fetch them if not. */
export function StatusCard({ health, error, checking, fetching, onGetTools, onCheck }: StatusCardProps) {
  if (!health) {
    return (
      <section className="card" aria-live="polite">
        {error ? (
          <>
            <div className="eyebrow tone-bad">
              <WarningIcon size={16} /> Not connected
            </div>
            <h1 className="headline">FrostByte is not answering</h1>
            <p className="lede">{error}</p>
            <div className="actions">
              <button type="button" className="button button-primary" onClick={onCheck} disabled={checking}>
                Try again
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="eyebrow tone-accent">
              <ClockIcon size={16} /> One moment
            </div>
            <h1 className="headline">Checking that everything is ready</h1>
            <p className="lede">FrostByte is looking for the helper tools it needs.</p>
          </>
        )}
      </section>
    )
  }

  const tools = [health.tools.ytdlp, health.tools.ffmpeg, health.tools.deno]
  const notReady = tools.filter((tool) => tool.state !== 'ready')
  const canFetch = notReady.some((tool) => tool.can_download)
  const anyFailed = notReady.some((tool) => tool.download.state === 'failed')

  let eyebrow: { tone: Tone; label: string }
  let headline: string
  let lede: string
  if (fetching) {
    eyebrow = { tone: 'accent', label: 'Setting up' }
    headline = 'Getting the helper tools'
    lede = 'This is a one-time download. You can leave this page open while it finishes.'
  } else if (health.ready) {
    eyebrow = { tone: 'ok', label: 'Ready' }
    headline = 'FrostByte is set up'
    lede =
      'All the helper tools are installed and working. Pasting a link and downloading are the next parts being built.'
  } else {
    eyebrow = { tone: 'warn', label: 'One-time setup' }
    headline =
      notReady.length === 1
        ? 'FrostByte needs one more helper tool'
        : `FrostByte needs ${COUNT[notReady.length] ?? notReady.length} helper tools`
    lede =
      'These free programs do the downloading and converting, and answer the checks sites like YouTube make. FrostByte keeps its own copies in its own folder and changes nothing else on this computer.'
  }

  return (
    <section className="card" aria-live="polite">
      <div className={`eyebrow tone-${eyebrow.tone}`}>
        {eyebrow.tone === 'ok' && <CheckIcon size={16} />}
        {eyebrow.tone === 'warn' && <WarningIcon size={16} />}
        {eyebrow.tone === 'accent' && <DownloadMark size={16} />}
        {eyebrow.label}
      </div>
      <h1 className="headline">{headline}</h1>
      <p className="lede">{lede}</p>

      <ul className="tools">
        {tools.map((tool) => (
          <ToolRow key={tool.key} tool={tool} />
        ))}
      </ul>

      {error && (
        <div className="alert alert-bad" role="alert">
          <WarningIcon size={20} className="alert-icon" />
          <div className="alert-text">
            <div className="alert-title">{error}</div>
          </div>
        </div>
      )}

      <div className="actions">
        {canFetch && !fetching && (
          <button type="button" className="button button-primary" onClick={onGetTools} disabled={checking}>
            {anyFailed ? 'Try again' : notReady.length === 1 ? 'Get the helper tool' : 'Get the helper tools'}
          </button>
        )}
        {!fetching && (
          <button type="button" className="button button-secondary" onClick={onCheck} disabled={checking}>
            Check again
          </button>
        )}
        <span className="actions-note">FrostByte {health.app.version}</span>
      </div>
    </section>
  )
}
