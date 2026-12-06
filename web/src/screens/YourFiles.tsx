import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDownIcon, CloseIcon, FileIcon, FolderIcon, PencilIcon, WarningIcon } from '../components/icons.tsx'
import type { Extras } from '../lookup/extras.ts'
import type { DetailsCache, Naming, Prepared, Reading } from '../lookup/plan.ts'
import {
  artistSpellings,
  clashNames,
  clashTitle,
  fileChanged,
  fileId,
  fileRow,
  fileTree,
  filesIn,
  fixClashes,
  needsDetails,
  partText,
  usesYear,
  yearInTitle,
  type Cleanups,
  type FileFolder,
  type Part,
  type PieceId,
  type PlannedFile,
} from '../naming/naming.ts'
import { useNarrow } from '../useNarrow.ts'
import { FileEditor, FolderEditor } from './FileEditors.tsx'

interface YourFilesProps {
  prepared: Prepared
  naming: Naming
  onNaming: (naming: Naming) => void
  /** Step 2's switches, for "Details inside the file (metadata)". */
  extras: Extras
  onExtras: (extras: Extras) => void
  saveFolder: string
  labels: Record<PieceId, string>
  details: DetailsCache
  /** While a playlist's videos are read: how many are done, of how many, and why it takes a while. */
  reading: Reading | null
  /** The picture saved as cover art, shown in the player preview. Null when none is saved. */
  cover?: string | null
}

const CLEANUPS: { id: 'numbers' | 'brackets' | 'capitals'; title: string; example: string }[] = [
  { id: 'numbers', title: 'Remove leading numbers', example: '"03. Low Tide" becomes "Low Tide"' },
  { id: 'brackets', title: 'Remove text in brackets', example: 'Drops "(Remastered)" and "[Live]"' },
  { id: 'capitals', title: 'Tidy capital letters', example: '"HARBOR LIGHTS" becomes "Harbor Lights"' },
]

/** How many files of a folder show before "Show all". */
export const SHOWN_FILES = 7
/** Above this many files, a box to find one by name. */
export const FIND_FROM = 20
/** How many found files show at once. */
const FOUND_SHOWN = 30

type Open = { type: 'file' | 'folder'; id: string }

/** The folders a file sits in, as fileTree names them. */
const folderIds = (file: PlannedFile) => file.folders.map((_, d) => file.folders.slice(0, d + 1).join('/'))

/**
 * Step 3's "Your files": the folders and files exactly as they will be saved.
 * Clicking a folder or file opens its editor, to rename it and, for a file, to
 * change what is written inside it. Above the list are the clean-ups, find and
 * replace, and the checks.
 */
export function YourFiles({ prepared, naming, onNaming, extras, onExtras, saveFolder, labels, details, reading, cover = null }: YourFilesProps) {
  const { context, layout, videos, files } = prepared
  const narrow = useNarrow()
  const [findOpen, setFindOpen] = useState(false)
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [yearOk, setYearOk] = useState<Record<string, boolean>>({})
  const [open, setOpen] = useState<Open | null>(null)
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const [showAll, setShowAll] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [more, setMore] = useState(false)
  const rows = useRef<Record<string, HTMLButtonElement | null>>({})
  const editor = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const stepped = useRef(false)

  const setEdit = (key: string, value: string | null) => {
    const edits = { ...naming.edits }
    if (value === null) delete edits[key]
    else edits[key] = value
    onNaming({ ...naming, edits })
  }
  const setCleanups = (change: Partial<Cleanups>) => onNaming({ ...naming, cleanups: { ...naming.cleanups, ...change } })

  const tree = fileTree(files)
  const openFile = open?.type === 'file' ? (files.find((f) => fileId(f) === open.id) ?? null) : null
  const allFolders = (list: FileFolder[]): FileFolder[] => list.flatMap((f) => [f, ...allFolders(f.folders)])
  const openFolder = open?.type === 'folder' ? (allFolders(tree.folders).find((f) => f.id === open.id) ?? null) : null
  const editing = openFile || openFolder ? open : null

  // On a phone the editor is a sheet over the page: what is typed next goes there.
  const sheetFor = narrow && editing ? `${editing.type}:${editing.id}` : null
  useEffect(() => {
    if (sheetFor) sheet.current?.focus()
  }, [sheetFor])

  // Previous and Next keep the editor in view, as the file it shows moves down the list.
  useEffect(() => {
    if (!stepped.current) return
    stepped.current = false
    editor.current?.scrollIntoView?.({ block: 'nearest' })
  })

  function close() {
    const id = editing?.id
    setOpen(null)
    if (id) rows.current[id]?.focus()
  }

  function toggle(type: Open['type'], id: string) {
    setOpen(editing?.type === type && editing.id === id ? null : { type, id })
  }

  function step(file: PlannedFile) {
    // The next file may be in a folded folder, or past the first few.
    const unfold = { ...folded }
    for (const id of folderIds(file)) delete unfold[id]
    setFolded(unfold)
    stepped.current = true
    setOpen({ type: 'file', id: fileId(file) })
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
  const extension = context.extension ? `.${context.extension}` : ''
  const many = context.kind === 'audio' && layout.split ? 'songs' : 'files'

  const editorProps = { naming, onNaming, extras, onExtras, context, labels, onDone: close }
  const editorFor = (): ReactNode =>
    openFile ? (
      <FileEditor
        {...editorProps}
        file={openFile}
        files={files}
        onStep={step}
        saveFolder={saveFolder}
        more={more}
        onMore={setMore}
        cover={cover}
      />
    ) : openFolder ? (
      <FolderEditor {...editorProps} folder={openFolder} />
    ) : null

  /** The editor under its line, on a wide screen. On a phone it is a sheet from the bottom instead. */
  const inline = (type: Open['type'], id: string, depth: number) =>
    !narrow && editing?.type === type && editing.id === id ? (
      <div key={`editor-${id}`} ref={editor} style={{ paddingLeft: `${depth * 18}px` }} onKeyDown={escapeCloses}>
        {editorFor()}
      </div>
    ) : null

  function escapeCloses(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }

  const nameText = (parts: Part[]) =>
    parts.map((part, p) =>
      part.type === 'name' ? (
        <span key={p} className={part.name.changed ? 'name-changed' : undefined}>
          {partText(part)}
        </span>
      ) : (
        <span key={p}>{partText(part)}</span>
      ),
    )

  function fileLine(file: PlannedFile, depth: number, where: ReactNode = null): ReactNode[] {
    const id = fileId(file)
    const isOpen = editing?.type === 'file' && editing.id === id
    return [
      <div key={id} className="tree-line tree-file" style={{ paddingLeft: `${depth * 18}px` }}>
        <FileIcon size={16} />
        <span className="tree-name">
          <button
            type="button"
            className="row-button"
            aria-expanded={isOpen}
            ref={(el) => {
              rows.current[id] = el
            }}
            onClick={() => toggle('file', id)}
          >
            <span>
              {nameText(file.nameParts)}
              {extension && <span className="ext">{extension}</span>}
            </span>
            <PencilIcon size={13} className="pen" />
          </button>
          {fileChanged(file) && <span className="changed-mark">Changed</span>}
          {where}
        </span>
      </div>,
      inline('file', id, depth),
    ]
  }

  function folderLines(folder: FileFolder): ReactNode[] {
    const depth = folder.depth + 1
    const shut = !!folded[folder.id]
    const isOpen = editing?.type === 'folder' && editing.id === folder.id
    const name = folder.parts.map((p) => partText(p)).join('')
    const count = filesIn(folder).length
    const out: ReactNode[] = [
      <div key={`folder-${folder.id}`} className="tree-line tree-folder" style={{ paddingLeft: `${depth * 18}px` }}>
        <button
          type="button"
          className="fold"
          aria-expanded={!shut}
          aria-label={`${shut ? 'Open' : 'Fold'} ${name}`}
          onClick={() => setFolded({ ...folded, [folder.id]: !shut })}
        >
          <ChevronDownIcon size={14} />
        </button>
        <FolderIcon size={16} />
        <span className="tree-name">
          <button
            type="button"
            className="row-button"
            aria-expanded={isOpen}
            ref={(el) => {
              rows.current[folder.id] = el
            }}
            onClick={() => toggle('folder', folder.id)}
          >
            <span>{nameText(folder.parts)}</span>
            <PencilIcon size={13} className="pen" />
          </button>
          <span className="count">
            {count} {count === 1 ? many.replace(/s$/, '') : many}
          </span>
        </span>
      </div>,
      inline('folder', folder.id, depth),
    ]
    if (shut) return out
    for (const inner of folder.folders) out.push(...folderLines(inner))
    out.push(...fileList(folder.files, folder.id, depth + 1))
    return out
  }

  /** A folder's files: the first few, then "Show all". */
  function fileList(list: PlannedFile[], id: string, depth: number): ReactNode[] {
    const all = !!showAll[id]
    const shown = all ? list : list.slice(0, SHOWN_FILES)
    // Keep the open file in view, even when it is past the first few.
    if (openFile && list.includes(openFile) && !shown.includes(openFile)) shown.push(openFile)
    const out = shown.flatMap((f) => fileLine(f, depth))
    if (list.length > SHOWN_FILES) {
      out.push(
        <div key={`more-${id}`} className="tree-more" style={{ paddingLeft: `${depth * 18 + 24}px` }}>
          <button type="button" className="link-button" aria-expanded={all} onClick={() => setShowAll({ ...showAll, [id]: !all })}>
            {all ? 'Show fewer' : `Show all ${list.length} ${many}`}
          </button>
        </div>,
      )
    }
    return out
  }

  function foundLines(): ReactNode[] {
    const words = query.trim().toLowerCase()
    const found = files.filter((f) => `${f.name}${extension}`.toLowerCase().includes(words))
    if (!found.length) return [<p key="none" className="note">No file name has "{query.trim()}" in it.</p>]
    const out = found
      .slice(0, FOUND_SHOWN)
      .flatMap((f) => fileLine(f, 1, <span className="found-in">in {f.folders.join(' / ') || saveFolder}</span>))
    if (found.length > FOUND_SHOWN) {
      out.push(
        <p key="more" className="note">
          And {found.length - FOUND_SHOWN} more. Type more of the name to find fewer.
        </p>,
      )
    }
    return out
  }

  const anyChanged = videos.some((v) => [v.artist, v.title, v.year, ...v.songs].some((n) => n.manual))

  return (
    <div className="files">
      <div className="files-head">
        <h3 className="files-title">Your files</h3>
        <span className="files-hint">
          Click a folder or file to rename it{extras.details ? ', or a file to change what is written inside it' : ''}.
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
                : 'The year comes from the upload date, which is often not the release year. Click a file below to change it.'}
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

      {files.length > FIND_FROM && (
        <input
          className="field files-find"
          type="search"
          aria-label="Find a file"
          placeholder="Find a file by name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {files.length > 0 ? (
        <div className="tree" role="group" aria-label="Your files">
          <div className="tree-line tree-folder tree-root">
            <FolderIcon size={16} />
            <span>{saveFolder}</span>
          </div>
          {query.trim()
            ? foundLines()
            : [...tree.folders.flatMap((f) => folderLines(f)), ...fileList(tree.files, '', 1)]}
        </div>
      ) : (
        <p className="note">Pick at least one {context.item.one} to see the names.</p>
      )}

      {narrow && editing && (
        <>
          <div className="sheet-shade" aria-hidden="true" onClick={close} />
          <div ref={sheet} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={openFile ? 'Edit a file' : 'Edit a folder'} onKeyDown={escapeCloses}>
            <div className="sheet-grip" aria-hidden="true" />
            {editorFor()}
          </div>
        </>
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
        {anyChanged && (
          <button type="button" className="link-button" onClick={() => onNaming({ ...naming, edits: {} })}>
            Put every name back
          </button>
        )}
      </p>
    </div>
  )
}
