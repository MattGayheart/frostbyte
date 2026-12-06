import { useState } from 'react'
import type { Found } from '../api.ts'
import type { Extras } from '../lookup/extras.ts'
import { GripIcon } from '../components/icons.tsx'
import type { DetailsCache, Naming, Prepared, Reading } from '../lookup/plan.ts'
import {
  DEFAULT_LAYOUT,
  SPLIT_LAYOUT,
  availablePieces,
  pieceExamples,
  pieceLabels,
  recipes,
  sameRows,
  splitArtistTitle,
  type Layout,
  type RowKey,
  type Separator,
} from '../naming/naming.ts'
import { capital } from '../lookup/words.ts'
import { LayoutBuilder } from './LayoutBuilder.tsx'
import { YourFiles } from './YourFiles.tsx'

interface NamingCardProps {
  found: Found
  prepared: Prepared
  naming: Naming
  onNaming: (naming: Naming) => void
  saveFolder: string
  details: DetailsCache
  /** While a playlist's videos are read: how many are done, of how many, and why it takes a while. */
  reading: Reading | null
  /** Step 2's switches: whether details are written inside the files. */
  extras: Extras
  onExtras: (extras: Extras) => void
  /** The picture saved as cover art, shown in a file's player preview. */
  cover?: string | null
}

const SEPARATORS: { value: Separator; label: string; example: string }[] = [
  { value: ' - ', label: 'Dash', example: 'A - B' },
  { value: '_', label: 'Underscore', example: 'A_B' },
  { value: ' ', label: 'Space', example: 'A B' },
]

/**
 * Step 3, "Split and name your files": what becomes a file, the folder and
 * name builder, and "Your files", where any folder or file can be renamed and
 * the details inside a file changed.
 */
export function NamingCard({ found, prepared, naming, onNaming, saveFolder, details, reading, extras, onExtras, cover = null }: NamingCardProps) {
  const [open, setOpen] = useState<RowKey | null>(null)
  const { context, videos } = prepared
  const layout = prepared.layout
  const labels = pieceLabels(context.kind, layout.split)
  const isAudio = context.kind === 'audio'
  const item = context.item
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
      title: `One file per ${item.one}`,
      sub: isAudio ? `Each ${item.one} becomes one sound file` : `Each ${item.one} stays whole`,
      offered: true,
    },
    {
      split: true,
      title: 'One file per chapter',
      sub: !splitOffered
        ? 'Not available: this link has no chapters'
        : found.kind === 'playlist'
          ? `Each chapter becomes its own file${isAudio ? ', like one song per file' : ''}. ${capital(item.many)} without chapters stay whole.`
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
      title: `From the ${item.one} title`,
      sub: parsed ? `"${first?.video.title}" gives ${parsed.artist} and ${parsed.title}` : 'A title like "Artist - Album" is split in two',
    },
    {
      id: 'channel' as const,
      title: 'From the channel',
      sub: first?.video.channel ? `${first.video.channel} is the artist, the title is the album` : 'The channel is the artist, the title is the album',
    },
  ]

  const offered = availablePieces(layout, context)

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

      <p className="drag-hint">
        <GripIcon />
        <span>Drag a piece to change its order or move it to another row. Drag a folder by its handle to move it up or down.</span>
      </p>
      <LayoutBuilder
        layout={layout}
        labels={labels}
        offered={offered}
        examples={examples}
        onRows={(rows) => setLayout(rows)}
        open={open}
        onOpen={setOpen}
      />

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

      <YourFiles
        prepared={prepared}
        naming={naming}
        onNaming={onNaming}
        saveFolder={saveFolder}
        labels={labels}
        details={details}
        reading={reading}
        extras={extras}
        onExtras={onExtras}
        cover={cover}
      />
    </section>
  )
}
