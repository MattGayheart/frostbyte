import { useLayoutEffect, useRef, useState } from 'react'
import { CloseIcon, FileIcon, FolderIcon, PencilIcon, WarningIcon } from '../components/icons.tsx'
import type { DetailsCache, Naming, Prepared, Reading } from '../lookup/plan.ts'
import {
  artistSpellings,
  clashNames,
  clashTitle,
  fileLines,
  fileRow,
  fixClashes,
  needsDetails,
  partText,
  usesYear,
  yearInTitle,
  type Cleanups,
  type Name,
  type Part,
  type PieceId,
} from '../naming/naming.ts'

interface YourFilesProps {
  prepared: Prepared
  naming: Naming
  onNaming: (naming: Naming) => void
  saveFolder: string
  labels: Record<PieceId, string>
  details: DetailsCache
  /** While a playlist's videos are read: how many are done, of how many, and why it takes a while. */
  reading: Reading | null
}

const CLEANUPS: { id: 'numbers' | 'brackets' | 'capitals'; title: string; example: string }[] = [
  { id: 'numbers', title: 'Remove leading numbers', example: '"03. Low Tide" becomes "Low Tide"' },
  { id: 'brackets', title: 'Remove text in brackets', example: 'Drops "(Remastered)" and "[Live]"' },
  { id: 'capitals', title: 'Tidy capital letters', example: '"HARBOR LIGHTS" becomes "Harbor Lights"' },
]

/** How many files show before "Show all". */
const SHOWN_FILES = 7

/**
 * Step 3's "Your files": the folders and files exactly as they will be saved.
 * Every name from the link is a pill that can be clicked and typed over. Above
 * the list are the clean-ups and find and replace, and the checks.
 */
export function YourFiles({ prepared, naming, onNaming, saveFolder, labels, details, reading }: YourFilesProps) {
  const { context, layout, videos, files } = prepared
  const [showAll, setShowAll] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [yearOk, setYearOk] = useState<Record<string, boolean>>({})
  /** The name being typed over: which line and part, and the text so far. */
  const [editing, setEditing] = useState<{ at: string; name: Name; text: string } | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const focusAfter = useRef<string | null>(null)

  useLayoutEffect(() => {
    if (!focusAfter.current) return
    list.current?.querySelector<HTMLElement>(focusAfter.current)?.focus()
    focusAfter.current = null
  })

  const setEdit = (key: string, value: string | null) => {
    const edits = { ...naming.edits }
    if (value === null) delete edits[key]
    else edits[key] = value
    onNaming({ ...naming, edits })
  }
  const setCleanups = (change: Partial<Cleanups>) => onNaming({ ...naming, cleanups: { ...naming.cleanups, ...change } })

  function keep(at: string) {
    if (!editing || editing.at !== at) return
    const { name, text } = editing
    // Typing the name back as it was joins it to the clean-ups again.
    setEdit(name.key, text === name.auto ? null : text)
    setEditing(null)
    focusAfter.current = `[data-at="${at}"]`
  }

  function cancel(at: string) {
    setEditing(null)
    focusAfter.current = `[data-at="${at}"]`
  }

  // --- the checks ---
  const usesArtist = [...layout.folders.flat(), ...fileRow(layout)].includes('artist') || prepared.plan.extras.details
  const artistInFolders = layout.folders.some((row) => row.includes('artist'))
  const spelling = usesArtist ? artistSpellings(videos) : null
  const yearPending = usesYear(layout) ? videos.filter((v) => v.yearFromUpload && !v.year.manual && !yearOk[v.video.url]) : []
  const withTitleYear = yearPending.find((v) => yearInTitle(v.video, v.year.value))
  const titleYear = withTitleYear ? yearInTitle(withTitleYear.video, withTitleYear.year.value) : null
  // Only said while the names need the details: otherwise every video is named from the playlist anyway.
  const failed = needsDetails(layout) ? videos.filter((v) => details[v.video.url]?.state === 'failed').length : 0

  // --- the list ---
  const shown = showAll ? files : files.slice(0, SHOWN_FILES)
  const lines = fileLines(shown)
  const extension = context.extension ? `.${context.extension}` : ''
  const fieldLabel = (field: Extract<Part, { type: 'name' }>['field']) =>
    field === 'year' ? 'Year' : field === 'song' ? labels.song : labels[field]

  function renderParts(parts: Part[], line: number) {
    return parts.map((part, p) => {
      if (part.type === 'separator') return <span key={p}>{part.text}</span>
      if (part.type === 'text') return <span key={p} className="fixed">{part.text}</span>
      const at = `${line}-${p}`
      const label = fieldLabel(part.field)
      const text = partText(part)
      if (editing?.at === at) {
        return (
          <span key={p} className="tok-edit">
            <span className="tok-edit-label">{label}</span>
            <input
              aria-label={`Rename ${label}`}
              value={editing.text}
              size={Math.max(10, editing.text.length + 2)}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  keep(at)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  cancel(at)
                }
              }}
              onBlur={() => keep(at)}
            />
            {part.name.manual && (
              <button
                type="button"
                className="link-button"
                // Keep the box from saving what was typed on the way to this button.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setEdit(part.name.key, null)
                  setEditing(null)
                  focusAfter.current = `[data-at="${at}"]`
                }}
              >
                Put back
              </button>
            )}
          </span>
        )
      }
      return (
        <button
          key={p}
          type="button"
          className={part.name.changed ? 'tok tok-changed' : 'tok'}
          data-at={at}
          aria-label={`Rename ${label}: ${text}`}
          title={`Rename this ${label.toLowerCase()}${part.name.changed ? `. It was: ${part.name.raw}` : ''}`}
          onClick={() => setEditing({ at, name: part.name, text: part.name.value })}
        >
          {text}
          <PencilIcon size={13} />
        </button>
      )
    })
  }

  return (
    <div className="files">
      <div className="files-head">
        <h3 className="files-title">Your files</h3>
        <span className="rename-hint">
          <span className="tok" aria-hidden="true">
            Name
            <PencilIcon size={13} />
          </span>
          Click any name like this to rename it
        </span>
      </div>

      <div className="cleanups" role="group" aria-label="Quick clean-ups">
        {CLEANUPS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="chip-pick"
            aria-pressed={naming.cleanups[c.id]}
            title={c.example}
            onClick={() => setCleanups({ [c.id]: !naming.cleanups[c.id] })}
          >
            {c.title}
          </button>
        ))}
        <button type="button" className="text-button" aria-expanded={findOpen} onClick={() => setFindOpen(!findOpen)}>
          {findOpen ? 'Close find and replace' : 'Find and replace…'}
        </button>
      </div>
      {findOpen && (
        <form
          className="replace-row"
          onSubmit={(event) => {
            event.preventDefault()
            if (!find) return
            setCleanups({ replacements: [...naming.cleanups.replacements, { find, replace }] })
            setFind('')
            setReplace('')
          }}
        >
          <input
            className="field"
            type="text"
            aria-label="Find"
            value={find}
            placeholder="Find, e.g. (Remastered)"
            onChange={(e) => setFind(e.target.value)}
          />
          <input
            className="field"
            type="text"
            aria-label="Replace with"
            value={replace}
            placeholder="Replace with (empty removes it)"
            onChange={(e) => setReplace(e.target.value)}
          />
          <button type="submit" className="button button-quiet" disabled={!find}>
            Replace everywhere
          </button>
        </form>
      )}
      {naming.cleanups.replacements.length > 0 && (
        <div className="cleanups" role="group" aria-label="Replacing">
          {naming.cleanups.replacements.map((r, n) => (
            <button
              key={`${r.find}-${n}`}
              type="button"
              className="piece"
              aria-label={`Stop replacing ${r.find}`}
              onClick={() => setCleanups({ replacements: naming.cleanups.replacements.filter((_, m) => m !== n) })}
            >
              {r.replace ? `"${r.find}" to "${r.replace}"` : `Remove "${r.find}"`}
              <CloseIcon size={14} />
            </button>
          ))}
        </div>
      )}

      {prepared.clashing.length > 0 && (
        <div className="alert alert-bad" role="alert">
          <WarningIcon className="alert-icon" size={20} />
          <div className="alert-text">
            <div className="alert-title">{clashTitle(prepared.clashing.length)}</div>
            <div className="alert-todo">{clashNames(prepared.clashing, context.extension)}</div>
            <div className="alert-todo">
              {layout.split
                ? `Add ${labels.song} or ${labels.track} to the file name so each one is different.`
                : 'Add the title or a number to the file name so each one is different.'}
            </div>
            <div className="alert-actions">
              <button
                type="button"
                className="button button-quiet"
                onClick={() => onNaming({ ...naming, layout: fixClashes(naming.layout, context) })}
              >
                Fix it for me
              </button>
            </div>
          </div>
        </div>
      )}

      {spelling && (
        <div className="notice notice-warn" role="status">
          <div className="alert-text">
            <div className="alert-title">One {labels.artist.toLowerCase()}, two spellings</div>
            <div>
              "{spelling.use}" and "{spelling.others[0].artist.value}" look like the same {labels.artist.toLowerCase()}.{' '}
              {artistInFolders ? 'Left alone, they would land in two separate folders.' : 'Left alone, they would be spelled two ways.'}
            </div>
          </div>
          <button
            type="button"
            className="button button-warn"
            onClick={() => {
              const edits = { ...naming.edits }
              for (const other of spelling.others) edits[other.artist.key] = spelling.use
              onNaming({ ...naming, edits })
            }}
          >
            Use "{spelling.use}" for both
          </button>
        </div>
      )}

      {yearPending.length > 0 && (
        <div className="notice notice-warn" role="status">
          <div className="alert-text">
            <div className="alert-title">Check the year</div>
            <div>
              {withTitleYear && titleYear
                ? `The title mentions ${titleYear}, but the year we have is ${withTitleYear.year.value}. That one is the upload date, which is often not the release year.`
                : 'The year comes from the upload date, which is often not the release year. Click it in a name below to change it.'}
            </div>
          </div>
          <div className="notice-actions">
            {withTitleYear && titleYear && (
              <button type="button" className="button button-warn" onClick={() => setEdit(withTitleYear.year.key, titleYear)}>
                Use {titleYear}
              </button>
            )}
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                const next = { ...yearOk }
                for (const v of withTitleYear ? [withTitleYear] : yearPending) next[v.video.url] = true
                setYearOk(next)
              }}
            >
              {withTitleYear ? `Keep ${withTitleYear.year.value}` : yearPending.length > 1 ? 'The years are right' : 'The year is right'}
            </button>
          </div>
        </div>
      )}

      {files.length > 0 ? (
        <div className="tree" role="group" aria-label="Your files" ref={list}>
          <div className="tree-line tree-folder tree-root">
            <FolderIcon size={16} />
            <span>{saveFolder}</span>
          </div>
          {lines.map((line, i) => (
            <div
              key={i}
              className={line.isFile ? 'tree-line tree-file' : 'tree-line tree-folder'}
              style={{ paddingLeft: `${line.depth * 18}px` }}
            >
              {line.isFile ? <FileIcon size={16} /> : <FolderIcon size={16} />}
              <span>
                {renderParts(line.parts, i)}
                {line.isFile && extension && <span className="fixed">{extension}</span>}
              </span>
            </div>
          ))}
          {files.length > SHOWN_FILES && (
            <div className="tree-more">
              <button type="button" className="link-button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Show fewer' : `Show all ${files.length} files`}
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="note">Pick at least one {context.item.one} to see the names.</p>
      )}

      {reading && (
        <p className="note" role="status">
          Reading the {context.item.many}: {reading.done} of {reading.of}
        </p>
      )}
      {reading?.slow && <p className="note tone-warn">{reading.slow}</p>}
      {failed > 0 && (
        <p className="note tone-bad">
          FrostByte could not read {failed === 1 ? `one ${context.item.one}'s` : `${failed} ${context.item.many}'`} details, so{' '}
          {failed === 1 ? 'it is' : 'they are'} named from the playlist instead.
        </p>
      )}
      <p className="note files-legend">
        <span className="tree-legend-mark" aria-hidden="true" />
        Changed names are green.
        {videos.some((v) => [v.artist, v.title, v.year, ...v.songs].some((n) => n.manual)) && (
          <button type="button" className="link-button" onClick={() => onNaming({ ...naming, edits: {} })}>
            Put every name back
          </button>
        )}
      </p>
    </div>
  )
}
