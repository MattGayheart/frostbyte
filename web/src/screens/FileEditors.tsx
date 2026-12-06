import { useId, useState, type ReactNode } from 'react'
import { FolderIcon } from '../components/icons.tsx'
import type { Extras } from '../lookup/extras.ts'
import type { Naming } from '../lookup/plan.ts'
import {
  detailSource,
  filePath,
  filesIn,
  folderFields,
  moreDetails,
  ownDetails,
  partText,
  sharedDetails,
  typeDetail,
  type Detail,
  type FileFolder,
  type Name,
  type NamingContext,
  type Part,
  type PieceId,
  type PlannedFile,
  type TagField,
} from '../naming/naming.ts'

const TAG_LABELS: Record<TagField, string> = {
  title: 'Title',
  artist: 'Artist',
  album: 'Album',
  albumArtist: 'Album artist',
  year: 'Year',
  genre: 'Genre',
  disc: 'Disc number',
  comment: 'Comment',
  description: 'Description',
}
const SHORT: TagField[] = ['year', 'disc']
const WIDE: TagField[] = ['comment', 'description']

/** What the editors share: the names and details, step 2's switch, and how to close. */
interface EditorProps {
  naming: Naming
  onNaming: (naming: Naming) => void
  extras: Extras
  onExtras: (extras: Extras) => void
  context: NamingContext
  labels: Record<PieceId, string>
  onDone: () => void
}

type NamePart = Extract<Part, { type: 'name' }>

function nameLabel(part: NamePart, labels: Record<PieceId, string>): string {
  return part.field === 'year' ? 'Year' : part.field === 'song' ? labels.song : labels[part.field]
}

/**
 * A name typed over in an editor. It changes as it is typed, so the list
 * behind it follows; a name left empty goes back to what it was, as a file
 * name cannot lose a piece by being cleared.
 */
function NameInput({ label, name, onType }: { label: string; name: Name; onType: (value: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      className={name.manual ? 'field overridden' : 'field'}
      type="text"
      aria-label={label}
      value={draft ?? name.value}
      onChange={(e) => {
        const text = e.target.value
        setDraft(text)
        // Typing the name back as it was joins it to the clean-ups again.
        if (text.trim()) onType(text === name.auto ? null : text)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}

/** The note under a detail: where it comes from, or that it was changed and how to undo it. */
function DetailNote({ d, onUndo, label }: { d: Detail; onUndo: () => void; label: string }) {
  if (!d.typed) return <span className="link-state">{detailSource(d)}</span>
  if (d.from === 'name' || d.from === 'artist') {
    const what = d.from === 'artist' ? 'artist' : 'name'
    return (
      <span className="link-state link-state-off">
        Only inside the file. The {what} is "{d.follows}".{' '}
        <button type="button" className="link-button" onClick={onUndo}>
          Use the {what}
        </button>
      </span>
    )
  }
  return (
    <span className="link-state link-state-off">
      Changed.{' '}
      <button type="button" className="link-button" aria-label={`Undo ${label}`} onClick={onUndo}>
        Undo
      </button>
    </span>
  )
}

interface FieldProps {
  field: TagField
  value: string
  typed: boolean
  placeholder?: string
  /** Read out after the label, such as "of track 2". */
  more?: string
  onType: (value: string) => void
  note: ReactNode
}

function TagInput({ field, value, typed, placeholder, more, onType, note }: FieldProps) {
  const id = useId()
  const label = TAG_LABELS[field]
  const className = `tag-field${SHORT.includes(field) ? ' tag-field-short' : ''}${WIDE.includes(field) ? ' tag-field-wide' : ''}`
  const common = {
    id,
    className: typed ? 'field overridden' : 'field',
    value,
    placeholder,
    'aria-label': more ? `${label} ${more}` : undefined,
  }
  return (
    <div className={className}>
      <label className="tag-label" htmlFor={id}>
        {label}
      </label>
      {field === 'description' ? (
        <textarea {...common} onChange={(e) => onType(e.target.value)} />
      ) : (
        <input {...common} type="text" inputMode={field === 'disc' ? 'numeric' : undefined} onChange={(e) => onType(e.target.value)} />
      )}
      {note}
    </div>
  )
}

/** One detail of one file, or of every file of an album, which share it. */
function DetailField({ d, naming, onNaming, more }: { d: Detail; naming: Naming; onNaming: (n: Naming) => void; more?: string }) {
  const undo = () => {
    const tags = { ...naming.tags }
    delete tags[d.key]
    onNaming({ ...naming, tags })
  }
  return (
    <TagInput
      field={d.field}
      value={d.value}
      typed={d.typed}
      more={more}
      placeholder={d.from === 'unread' && !d.typed ? "The video's own description" : undefined}
      onType={(value) => onNaming({ ...naming, tags: typeDetail(naming.tags, d, value) })}
      note={<DetailNote d={d} label={TAG_LABELS[d.field]} onUndo={undo} />}
    />
  )
}

/**
 * One detail for every file in a folder. When the files share it (an album's
 * songs), it is that one detail; when each has its own, typing here sets it
 * for all of them, and the field says when they differ.
 */
function FolderField({
  field,
  details,
  naming,
  onNaming,
}: {
  field: TagField
  details: Detail[]
  naming: Naming
  onNaming: (n: Naming) => void
}) {
  const byKey = [...new Map(details.map((d) => [d.key, d])).values()]
  if (byKey.length === 1) return <DetailField d={byKey[0]} naming={naming} onNaming={onNaming} />
  const values = new Set(byKey.map((d) => d.value))
  const same = values.size === 1
  const typed = byKey.some((d) => d.typed)
  const sources = new Set(byKey.map((d) => detailSource(d)))
  const label = TAG_LABELS[field]
  const type = (value: string) => {
    let tags = naming.tags
    for (const d of byKey) tags = typeDetail(tags, d, value)
    onNaming({ ...naming, tags })
  }
  const undo = () => {
    const tags = { ...naming.tags }
    for (const d of byKey) delete tags[d.key]
    onNaming({ ...naming, tags })
  }
  let note
  if (typed) {
    note = (
      <span className="link-state link-state-off">
        Changed.{' '}
        <button type="button" className="link-button" aria-label={`Undo ${label}`} onClick={undo}>
          Undo
        </button>
      </span>
    )
  } else if (!same) {
    note = <span className="link-state">Different in each file. Typing here sets it for all {details.length}.</span>
  } else {
    note = <span className="link-state">{sources.size === 1 ? [...sources][0] : 'From each video'}</span>
  }
  return (
    <TagInput
      field={field}
      value={same ? [...values][0] : ''}
      typed={typed}
      placeholder={same ? undefined : 'Different in each file'}
      onType={type}
      note={note}
    />
  )
}

function TurnOn({ extras, onExtras, short = false }: { extras: Extras; onExtras: (e: Extras) => void; short?: boolean }) {
  return (
    <p className="note">
      {short ? 'Off in step 2.' : 'Off in step 2: only the folder and file names are saved.'}{' '}
      <button type="button" className="link-button" onClick={() => onExtras({ ...extras, details: true })}>
        Turn it on
      </button>
    </p>
  )
}

/** What a music or video player shows for a file. */
export function PlayerPreview({ file, cover }: { file: PlannedFile; cover: string | null }) {
  const [broken, setBroken] = useState<string | null>(null)
  const art = cover && cover !== broken ? cover : null
  const d = file.details
  return (
    <div>
      <h4 className="panel-label">What your player will show</h4>
      <div className="player" aria-label="What your player will show" role="group">
        <div className="player-art" aria-hidden="true">
          {art && <img src={art} alt="" referrerPolicy="no-referrer" onError={() => setBroken(art)} />}
        </div>
        <div className="player-text">
          <span className="player-title">{d.title.value}</span>
          <span className="player-sub">{[d.artist.value, d.album?.value].filter(Boolean).join(' · ')}</span>
          <span className="player-sub">
            {[d.track ? `Track ${d.track} of ${d.tracks}` : '', d.year.value, d.genre.value].filter(Boolean).join(' · ')}
          </span>
        </div>
      </div>
    </div>
  )
}

interface FileEditorProps extends EditorProps {
  file: PlannedFile
  /** Every file, in order, for Previous and Next. */
  files: PlannedFile[]
  onStep: (file: PlannedFile) => void
  saveFolder: string
  /** "More details" shows the comment and description. */
  more: boolean
  onMore: (more: boolean) => void
  /** The picture saved as cover art, for the player preview. */
  cover: string | null
}

/**
 * A file's editor: the names in its file name, and the details inside it. An
 * album's songs share some details, shown together in a dashed box, where a
 * change changes every song.
 */
export function FileEditor(props: FileEditorProps) {
  const { file, files, onStep, saveFolder, naming, onNaming, extras, onExtras, context, labels, onDone, more, onMore, cover } = props
  const at = files.indexOf(file)
  const extension = context.extension ? `.${context.extension}` : ''
  const d = file.details
  const shared = sharedDetails(d)
  const extra = moreDetails(d)
  const separator = saveFolder.includes('\\') ? '\\' : '/'
  const setEdit = (key: string, value: string | null) => {
    const edits = { ...naming.edits }
    if (value === null) delete edits[key]
    else edits[key] = value
    onNaming({ ...naming, edits })
  }
  const nameParts = file.nameParts.filter((p): p is NamePart => p.type === 'name')
  const hasFixed = file.nameParts.some((p) => p.type === 'text')
  const kind = context.kind === 'audio' ? 'songs' : 'chapter files'

  return (
    <div className="editor" role="group" aria-label={`Edit ${file.name}${extension}`}>
      <div className="editor-head">
        <h3 className="editor-title">
          <span>
            {file.name}
            <span className="ext">{extension}</span>
          </span>
        </h3>
        <div className="editor-nav">
          {files.length > 1 && (
            <>
              <button type="button" className="button button-quiet" disabled={at <= 0} onClick={() => onStep(files[at - 1])}>
                ‹ Previous
              </button>
              <button
                type="button"
                className="button button-quiet"
                disabled={at === files.length - 1}
                onClick={() => onStep(files[at + 1])}
              >
                Next ›
              </button>
            </>
          )}
          <button type="button" className="button button-primary" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
      <div className="editor-cols">
        <div className="editor-col">
          <h4 className="panel-label">File name</h4>
          <div className="name-build">
            {file.nameParts.map((part, p) =>
              part.type === 'name' ? (
                <NameInput
                  key={`${p}-${part.name.key}`}
                  label={`${nameLabel(part, labels)} in the file name`}
                  name={part.name}
                  onType={(value) => setEdit(part.name.key, value)}
                />
              ) : (
                <span key={p} className="fixed">
                  {partText(part).trim() || part.text}
                </span>
              ),
            )}
            {extension && <span className="fixed">{extension}</span>}
          </div>
          {nameParts
            .filter((p) => p.name.manual)
            .map((p) => (
              <span key={p.name.key} className="link-state link-state-off">
                Renamed.{' '}
                <button type="button" className="link-button" onClick={() => setEdit(p.name.key, null)}>
                  Use "{p.name.auto}"
                </button>
              </span>
            ))}
          <div className="saved-as">{[saveFolder, ...filePath(file, context.extension)].join(separator)}</div>
          <p className="note">
            {hasFixed ? 'The grey parts come from the link and the order, and stay as they are. ' : ''}
            Which pieces make the name, and their order, are set in the builder above.
          </p>
        </div>
        <div className="editor-col">
          <h4 className="panel-label">Inside the file (metadata)</h4>
          {!extras.details ? (
            <TurnOn extras={extras} onExtras={onExtras} />
          ) : (
            <>
              <div className="name-fields">
                {ownDetails(d).map((x) => (
                  <DetailField key={x.key} d={x} naming={naming} onNaming={onNaming} />
                ))}
                {d.track !== null && (
                  <div className="tag-field tag-field-short">
                    <span className="tag-label">Track</span>
                    <span className="track-value">
                      {d.track} of {d.tracks}
                    </span>
                    <span className="link-state">From the order</span>
                  </div>
                )}
              </div>
              {shared.length > 0 && d.album && (
                <div className="shared" role="group" aria-label="Same for the whole album">
                  <div className="shared-head">
                    Same for all {d.tracks} {kind} in "{d.album.value}": a change here changes them all
                  </div>
                  <div className="name-fields">
                    {shared.map((x) => (
                      <DetailField key={x.key} d={x} naming={naming} onNaming={onNaming} />
                    ))}
                  </div>
                </div>
              )}
              <button type="button" className="link-button editor-more" aria-expanded={more} onClick={() => onMore(!more)}>
                {more ? 'Fewer details' : `More details (${extra.map((x) => TAG_LABELS[x.field].toLowerCase()).join(', ')})`}
              </button>
              {more && (
                <div className="name-fields">
                  {extra.map((x) => (
                    <DetailField key={x.key} d={x} naming={naming} onNaming={onNaming} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {extras.details && <PlayerPreview file={file} cover={cover} />}
    </div>
  )
}

interface FolderEditorProps extends EditorProps {
  folder: FileFolder
}

/**
 * A folder's editor: the names its name is built from, and the details every
 * file inside it has. Renaming the folder renames it for every file inside,
 * even when they come from different videos.
 */
export function FolderEditor({ folder, naming, onNaming, extras, onExtras, context, labels, onDone }: FolderEditorProps) {
  const inside = filesIn(folder)
  const count = inside.length
  const what = context.kind === 'audio' ? (count === 1 ? 'song' : 'songs') : count === 1 ? 'file' : 'files'
  const name = folder.parts.map((p) => partText(p)).join('')

  /** Every file's name at this place in the folder, so renaming it renames the folder for all of them. */
  const namesAt = (p: number): Name[] => {
    const out = new Map<string, Name>()
    for (const file of inside) {
      const part = file.folderParts[folder.depth]?.[p]
      if (part?.type === 'name') out.set(part.name.key, part.name)
    }
    return [...out.values()]
  }
  const rename = (p: number, value: string | null) => {
    const edits = { ...naming.edits }
    for (const n of namesAt(p)) {
      if (value === null || value === n.auto) delete edits[n.key]
      else edits[n.key] = value
    }
    onNaming({ ...naming, edits })
  }

  const parts = folder.parts.map((part, p) => ({ part, p })).filter((x): x is { part: NamePart; p: number } => x.part.type === 'name')
  const from = [...new Set(parts.map((x) => nameLabel(x.part, labels).toLowerCase()))].join(' and ')
  // The fields every file in the folder has.
  const fields = inside.reduce<TagField[] | null>((all, file) => {
    const own = folderFields(file.details)
    return all === null ? own : all.filter((f) => own.includes(f))
  }, null) ?? []

  return (
    <div className="editor" role="group" aria-label={`Edit the folder ${name}`}>
      <div className="editor-head">
        <h3 className="editor-title">
          <FolderIcon size={16} /> {name}
        </h3>
        <div className="editor-nav">
          <button type="button" className="button button-primary" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
      <div className="editor-cols">
        <div className="editor-col">
          <h4 className="panel-label">Folder name</h4>
          {parts.length === 0 && <p className="note">This folder's name comes from the link and stays as it is.</p>}
          {parts.map(({ part, p }) => {
            const label = nameLabel(part, labels)
            return (
              <div key={`${p}-${part.name.key}`} className="tag-field">
                <span className="tag-label">{label}</span>
                <NameInput label={`${label} in the folder name`} name={part.name} onType={(value) => rename(p, value)} />
                {part.name.manual ? (
                  <span className="link-state link-state-off">
                    Renamed.{' '}
                    <button type="button" className="link-button" onClick={() => rename(p, null)}>
                      Use "{part.name.auto}"
                    </button>
                  </span>
                ) : (
                  <span className="link-state">From the {label.toLowerCase()} the site gives</span>
                )}
              </div>
            )
          })}
          {parts.length > 0 && (
            <p className="note">
              This folder is built from the {from}, so renaming it changes the {from} in the names of all {count} {what} inside
              {extras.details ? ', and in the details your player shows, unless you typed something else there' : ''}.
            </p>
          )}
        </div>
        <div className="editor-col">
          <h4 className="panel-label">Inside every file in this folder</h4>
          {!extras.details ? (
            <TurnOn extras={extras} onExtras={onExtras} short />
          ) : fields.length > 0 ? (
            <div className="shared" role="group" aria-label={`For all ${count} ${what}`}>
              <div className="shared-head">
                For all {count} {what}
              </div>
              <div className="name-fields">
                {fields.map((field) => (
                  <FolderField
                    key={field}
                    field={field}
                    details={inside.map((f) => f.details[field]).filter((x): x is Detail => x !== null)}
                    naming={naming}
                    onNaming={onNaming}
                  />
                ))}
              </div>
            </div>
          ) : (
            <p className="note">Nothing here is the same for every file.</p>
          )}
        </div>
      </div>
    </div>
  )
}
