import { useState } from 'react'
import type { Found } from '../api.ts'
import { CloseIcon, FileIcon, FolderIcon, UpIcon, WarningIcon } from '../components/icons.tsx'
import type { Naming, Prepared } from '../lookup/plan.ts'
import { fileCount } from '../lookup/plan.ts'
import {
  DEFAULT_LAYOUT,
  SPLIT_LAYOUT,
  availablePieces,
  fileRow,
  fixClashes,
  pieceExamples,
  pieceLabels,
  recipes,
  sameRows,
  splitArtistTitle,
  treeLines,
  type Layout,
  type PieceId,
  type Separator,
} from '../naming/naming.ts'
import { FolderTree } from './FolderTree.tsx'

interface NamingCardProps {
  found: Found
  prepared: Prepared
  naming: Naming
  onNaming: (naming: Naming) => void
  saveFolder: string
  /** True while chapters for the preview are being read. */
  reading: boolean
}

const SEPARATORS: { value: Separator; label: string; example: string }[] = [
  { value: ' - ', label: 'Dash', example: 'A - B' },
  { value: '_', label: 'Underscore', example: 'A_B' },
  { value: ' ', label: 'Space', example: 'A B' },
]

/** How many videos, and chapters of each, the preview shows. */
const PREVIEW_VIDEOS = 4
const PREVIEW_SPLIT_VIDEOS = 2
const PREVIEW_CHAPTERS = 3

/** Step 3, "Split and name your files": what becomes a file, the folder and name builder, and a live preview. */
export function NamingCard({ found, prepared, naming, onNaming, saveFolder, reading }: NamingCardProps) {
  const [open, setOpen] = useState<number | 'file' | null>(null)
  const { context, videos, files } = prepared
  const layout = prepared.layout
  const labels = pieceLabels(context.kind, layout.split)
  const isAudio = context.kind === 'audio'
  // A remembered "One file per chapter" shows as one file per video on a link
  // without chapters (see usableLayout). Changing the layout here keeps what is
  // shown, so the rows edited are the rows saved.
  const setLayout = (change: Partial<Layout>) => {
    const base = layout.split === naming.layout.split ? naming.layout : { ...naming.layout, ...layout }
    onNaming({ ...naming, layout: { ...base, ...change } })
  }

  // A single video says up front whether it has chapters. A playlist's videos are read one by one.
  const splitOffered = context.canSplit
  const first = videos[0]
  const examples = first ? pieceExamples(first, layout, context) : null

  const splits = [
    {
      split: false,
      title: 'One file per video',
      sub: isAudio ? 'Each video becomes one sound file' : 'Each video stays whole',
      offered: true,
    },
    {
      split: true,
      title: 'One file per chapter',
      sub: !splitOffered
        ? 'Not available: this link has no chapters'
        : found.kind === 'playlist'
          ? `Each chapter becomes its own file${isAudio ? ', like one song per file' : ''}. Videos without chapters stay whole.`
          : `Each chapter becomes its own file${isAudio ? ', like one song per file' : ''}`,
      offered: splitOffered,
    },
  ]

  function chooseSplit(split: boolean) {
    if (split === layout.split) return
    setOpen(null)
    setLayout(split ? { split, ...SPLIT_LAYOUT } : { split, folders: DEFAULT_LAYOUT.folders, file: DEFAULT_LAYOUT.file })
  }

  const parsed = first ? splitArtistTitle(first.video.title) : null
  const sources = [
    {
      id: 'title' as const,
      title: 'From the video title',
      sub: parsed ? `"${first?.video.title}" gives ${parsed.artist} and ${parsed.title}` : 'A title like "Artist - Album" is split in two',
    },
    {
      id: 'channel' as const,
      title: 'From the channel',
      sub: first?.video.channel ? `${first.video.channel} is the artist, the title is the album` : 'The channel is the artist, the title is the album',
    },
  ]

  // --- the builder rows ---
  const rows: { key: number | 'file'; pieces: PieceId[] }[] = [
    ...layout.folders.map((pieces, i) => ({ key: i, pieces })),
    { key: 'file' as const, pieces: layout.file },
  ]
  const offered = availablePieces(layout, context)

  function putRow(key: number | 'file', pieces: PieceId[]) {
    if (key === 'file') setLayout({ folders: layout.folders, file: pieces })
    else setLayout({ folders: layout.folders.map((row, i) => (i === key ? pieces : row)), file: layout.file })
  }

  function moveUp(key: number) {
    const folders = [...layout.folders]
    ;[folders[key - 1], folders[key]] = [folders[key], folders[key - 1]]
    setOpen(null)
    setLayout({ folders, file: layout.file })
  }

  function removeFolder(key: number) {
    setOpen(null)
    setLayout({ folders: layout.folders.filter((_, i) => i !== key), file: layout.file })
  }

  function addFolder() {
    setLayout({ folders: [...layout.folders, []], file: layout.file })
    setOpen(layout.folders.length)
  }

  // --- the preview ---
  const shownVideos = new Set(videos.slice(0, layout.split ? PREVIEW_SPLIT_VIDEOS : PREVIEW_VIDEOS).map((v) => v.video.url))
  const perVideo = new Map<string, number>()
  const shown = files.filter((f) => {
    if (!shownVideos.has(f.video.url)) return false
    const n = perVideo.get(f.video.url) ?? 0
    perVideo.set(f.video.url, n + 1)
    return n < PREVIEW_CHAPTERS
  })
  const allKnown = videos.every((v) => v.video.chapters !== null)
  const hidden = files.length - shown.length
  let moreText: string | null = null
  if (hidden > 0 && layout.split && !allKnown) moreText = 'and the rest, named the same way'
  else if (hidden > 0) {
    const [n, ...unit] = fileCount(hidden, context.kind, layout.split).split(' ')
    moreText = `and ${n} more ${unit.join(' ')}, named the same way`
  }

  return (
    <section className="card naming" aria-labelledby="step3-title">
      <div className="step-head">
        <span className="step-number" aria-hidden="true">
          3
        </span>
        <h2 id="step3-title" className="panel-title">
          Split and name your files
        </h2>
      </div>

      <h3 className="panel-label">What becomes a file?</h3>
      <div className="choices" role="group" aria-label="What becomes a file">
        {splits.map((s) => (
          <button
            key={String(s.split)}
            type="button"
            className="choice"
            aria-pressed={layout.split === s.split}
            disabled={!s.offered}
            onClick={() => chooseSplit(s.split)}
          >
            <div className="choice-title">{s.title}</div>
            <div className="choice-sub">{s.sub}</div>
          </button>
        ))}
      </div>

      {isAudio && (
        <>
          <h3 className="panel-label">Where do the artist and album names come from?</h3>
          <div className="choices" role="group" aria-label="Where names come from">
            {sources.map((s) => (
              <button
                key={s.id}
                type="button"
                className="choice"
                aria-pressed={naming.layout.source === s.id}
                onClick={() => setLayout({ source: s.id })}
              >
                <div className="choice-title">{s.title}</div>
                <div className="choice-sub">{s.sub}</div>
              </button>
            ))}
          </div>
          <p className="choice-note">Extras like "(Full Album)" are removed from the names.</p>
        </>
      )}

      <h3 className="panel-label">Build the folders and the file name</h3>
      <p className="choice-note">
        Each row is one level. Folders sit inside each other from top to bottom, and the last row is the file itself.
      </p>

      <div className="recipes">
        <span className="recipes-label">Start from a ready-made layout</span>
        <div className="chip-picks" role="group" aria-label="Ready-made layouts">
          {recipes(layout, context).map((r) => (
            <button
              key={r.label}
              type="button"
              className="chip-pick"
              aria-pressed={sameRows(r, layout)}
              onClick={() => {
                setOpen(null)
                setLayout({ folders: r.folders, file: r.file })
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="levels">
        {rows.map(({ key, pieces }, position) => {
          const isFile = key === 'file'
          const name = isFile ? 'File name' : `Folder ${key + 1}`
          const isOpen = open === key
          const fallback = fileRow({ ...layout, file: [] })
          return (
            <div
              key={String(key)}
              className={isOpen ? 'level level-open' : 'level'}
              style={{ marginLeft: `${Math.min(position, 4) * 14}px` }}
            >
              <div className="level-row">
                <span className="level-name">
                  {isFile ? <FileIcon size={16} /> : <FolderIcon size={16} />}
                  {name}
                </span>
                <div className="level-pieces">
                  {pieces.map((id, n) => (
                    <button
                      key={`${id}-${n}`}
                      type="button"
                      className="piece"
                      aria-label={`Remove ${labels[id]} from ${name}`}
                      onClick={() => putRow(key, pieces.filter((_, m) => m !== n))}
                    >
                      {labels[id]}
                      <CloseIcon size={14} />
                    </button>
                  ))}
                  {pieces.length === 0 && (
                    <span className="level-empty">
                      {isFile
                        ? `Nothing picked, so ${fallback.map((id) => labels[id]).join(' and ')} will be used.`
                        : 'Empty, so this folder is skipped.'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="piece-add"
                    aria-expanded={isOpen}
                    aria-label={isOpen ? `Done adding to ${name}` : `Add to ${name}`}
                    onClick={() => setOpen(isOpen ? null : key)}
                  >
                    {isOpen ? 'Done' : '+ Add'}
                  </button>
                </div>
                {!isFile && (
                  <div className="level-tools">
                    {key > 0 && (
                      <button type="button" className="icon-button" aria-label={`Move folder ${key + 1} up`} onClick={() => moveUp(key)}>
                        <UpIcon size={16} />
                      </button>
                    )}
                    <button type="button" className="icon-button" aria-label={`Remove folder ${key + 1}`} onClick={() => removeFolder(key)}>
                      <CloseIcon size={16} />
                    </button>
                  </div>
                )}
              </div>
              {isOpen && (
                <div className="piece-options" role="group" aria-label={`Pieces to add to ${name}`}>
                  {offered
                    .filter((id) => !pieces.includes(id))
                    .map((id) => (
                      <button key={id} type="button" className="piece-option" onClick={() => putRow(key, [...pieces, id])}>
                        + {labels[id]}
                        {examples?.[id] && <span className="piece-example">{examples[id]}</span>}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )
        })}
        <button type="button" className="text-button" onClick={addFolder}>
          + Add a folder
        </button>
      </div>

      <div className="separators">
        <span className="recipes-label">Join pieces with</span>
        <div className="choices" role="group" aria-label="Join pieces with">
          {SEPARATORS.map((s) => (
            <button
              key={s.label}
              type="button"
              className="choice choice-small"
              aria-pressed={layout.separator === s.value}
              onClick={() => setLayout({ separator: s.value })}
            >
              <span className="choice-title">{s.label}</span> <span className="choice-sub">{s.example}</span>
            </button>
          ))}
        </div>
      </div>

      {prepared.clashing.length > 0 && (
        <div className="alert alert-bad" role="alert">
          <WarningIcon className="alert-icon" size={20} />
          <div className="alert-text">
            <div className="alert-title">Several files would get the same name</div>
            <div className="alert-todo">
              {layout.split
                ? `Add ${labels.song} or ${labels.track} to the file name so each one is different.`
                : 'Add the title or a number to the file name so each one is different.'}
            </div>
            <div className="alert-actions">
              <button type="button" className="button button-quiet" onClick={() => onNaming({ ...naming, layout: fixClashes(naming.layout, context) })}>
                Fix it for me
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="preview">
        <div className="preview-label">This is what you will get</div>
        {shown.length > 0 ? (
          <FolderTree lines={treeLines(saveFolder, shown, context.extension)} label="Folders and files" more={moreText} />
        ) : (
          <p className="note">Pick at least one video to see the names.</p>
        )}
        {reading && <p className="note">Reading chapters…</p>}
      </div>
    </section>
  )
}
