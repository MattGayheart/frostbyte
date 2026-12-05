import { Fragment, useEffect, useRef, useState } from 'react'
import { LookupFailed, NOT_ANSWERING, startDownload, type Job, type Problem } from '../api.ts'
import { BackIcon, CloseIcon, FileIcon, FolderIcon, TagIcon } from '../components/icons.tsx'
import type { DetailsCache, Naming, Prepared } from '../lookup/plan.ts'
import { fileCount } from '../lookup/plan.ts'
import {
  DEFAULT_CLEANUPS,
  artistSpellings,
  fileRow,
  layoutLabel,
  namesUsed,
  pieceLabels,
  treeLines,
  usesYear,
  yearInTitle,
  type Cleanups,
  type Name,
  type NameField,
  type PlannedFile,
  type VideoNames,
} from '../naming/naming.ts'
import type { Memory } from '../useMemory.ts'
import { FolderTree } from './FolderTree.tsx'
import { ProblemBox } from './LinkCard.tsx'
import { PhoneBar, folderName } from './PhoneBar.tsx'
import { PresetStatus } from './PresetCard.tsx'
import { useNarrow } from '../useNarrow.ts'

interface NamesScreenProps {
  /** For the preset row: these clean-ups are part of the setup. */
  memory: Memory
  prepared: Prepared
  naming: Naming
  onNaming: (naming: Naming) => void
  saveFolder: string
  details: DetailsCache
  onBack: () => void
  onShowDownloads: () => void
  downloads: Job[] | null
  onStarted: () => void
}

const CLEANUPS: { id: 'numbers' | 'brackets' | 'capitals'; title: string; example: string }[] = [
  { id: 'numbers', title: 'Remove leading numbers', example: '"03. Low Tide" becomes "Low Tide"' },
  { id: 'brackets', title: 'Remove text in brackets', example: 'Drops "(Remastered)" and "[Live]"' },
  { id: 'capitals', title: 'Tidy capital letters', example: '"HARBOR LIGHTS" becomes "Harbor Lights"' },
]

const NAME_FIELDS: NameField[] = ['artist', 'title', 'year']

/** The most files listed in the folder tree. */
const TREE_FILES = 60

const problemOf = (error: unknown): Problem => (error instanceof LookupFailed ? error.problem : NOT_ANSWERING)

/**
 * Step 4, "Check the names before you save": quick clean-ups, find and
 * replace, two checks, and a card per video to fix any name by hand. Anything
 * typed by hand always wins. Download starts the job.
 */
export function NamesScreen({
  memory,
  prepared,
  naming,
  onNaming,
  saveFolder,
  details,
  onBack,
  onShowDownloads,
  downloads,
  onStarted,
}: NamesScreenProps) {
  const narrow = useNarrow()
  const { context, layout, videos, files } = prepared
  const labels = pieceLabels(context.kind, layout.split)
  const [openCards, setOpenCards] = useState<Record<string, boolean>>({})
  const [yearOk, setYearOk] = useState<Record<string, boolean>>({})
  const [focus, setFocus] = useState<{ url: string; chapter: number | null } | null>(null)
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [started, setStarted] = useState<string[] | null>(null)
  /** The plan last sent to Downloads, so the same names are not sent twice by accident. */
  const [sentPlan, setSentPlan] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    window.scrollTo?.({ top: 0 })
    heading.current?.focus()
  }, [])

  const edit = (key: string, value: string) => onNaming({ ...naming, edits: { ...naming.edits, [key]: value } })
  const undo = (key: string) => {
    const edits = { ...naming.edits }
    delete edits[key]
    onNaming({ ...naming, edits })
  }
  const setCleanups = (change: Partial<Cleanups>) => onNaming({ ...naming, cleanups: { ...naming.cleanups, ...change } })

  // --- reading each video's details ---
  const urls = videos.map((v) => v.video.url)
  const reading = urls.filter((url) => details[url]?.state === 'loading').length
  const waiting = context.isPlaylist && urls.some((url) => !details[url] || details[url].state === 'loading')

  // --- which names go where ---
  // A name is part of the folder and file names when the layout uses it. The
  // others only go inside the file, and only when "Details inside the file" is
  // on: otherwise they would change nothing, so they are not shown.
  const writesDetails = prepared.plan.extras.details
  const whole = (v: VideoNames) => !files.some((f) => f.video.url === v.video.url && f.chapter !== null)
  const sorted = (v: VideoNames) => {
    const used = namesUsed(layout, whole(v))
    return {
      inName: NAME_FIELDS.filter((k) => used[k]),
      detailsOnly: writesDetails ? NAME_FIELDS.filter((k) => !used[k]) : [],
    }
  }

  // --- the checks ---
  // Only where the artist is used: in a name, or inside the files.
  const artistInFolders = layout.folders.some((row) => row.includes('artist'))
  const spelling = videos.some((v) => sorted(v).inName.includes('artist')) || writesDetails ? artistSpellings(videos) : null
  const yearPending = usesYear(layout)
    ? videos.filter((v) => v.yearFromUpload && !v.year.manual && !yearOk[v.video.url])
    : []
  const withTitleYear = yearPending.find((v) => yearInTitle(v.video, v.year.value))
  const titleYear = withTitleYear ? yearInTitle(withTitleYear.video, withTitleYear.year.value) : null

  // --- counts ---
  const changedIn = (v: VideoNames) => {
    const { inName, detailsOnly } = sorted(v)
    return [...[...inName, ...detailsOnly].map((k) => v[k]), ...(layout.split ? v.songs : [])].filter((n) => n.changed).length
  }
  const changed = videos.reduce((n, v) => n + changedIn(v), 0)
  const unit = fileCount(files.length, context.kind, layout.split)

  // --- the player preview: tags of the name last worked on ---
  const focusFile: PlannedFile | undefined =
    (focus && files.find((f) => f.video.url === focus.url && (focus.chapter === null || f.chapter === focus.chapter))) || files[0]

  // --- downloading ---
  const mine = started && downloads ? downloads.filter((d) => started.includes(d.id)) : []
  const done = mine.filter((d) => d.state === 'done').length
  const failed = mine.filter((d) => d.state === 'failed').length
  const running = mine.find((d) => d.state === 'downloading' || d.state === 'finishing')

  const planKey = JSON.stringify(prepared.plan)
  const alreadySent = sentPlan === planKey

  async function download() {
    setStarting(true)
    setProblem(null)
    try {
      const answer = await startDownload(prepared.plan)
      setStarted(answer.added.map((j) => j.id))
      setSentPlan(planKey)
      onStarted()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setStarting(false)
    }
  }

  const blocked = files.length === 0 || prepared.clashing.length > 0 || waiting
  const buttonLabel = waiting
    ? 'Reading the videos…'
    : prepared.clashing.length
      ? 'Two files would get the same name'
      : starting
        ? 'Adding to Downloads…'
        : alreadySent
          ? 'Added to Downloads'
          : `Download ${unit}`

  let status: string | null = null
  if (started && mine.length === 0) status = 'Added to the Downloads list.'
  else if (started && running) status = `Downloading ${running.title} · ${Math.floor(running.percent)}%`
  else if (started && done + failed === mine.length && mine.length > 0)
    status = failed ? `${done} saved, ${failed} failed.` : `Saved to ${saveFolder}.`
  else if (started) status = 'Waiting to start…'

  const shownFiles = files.slice(0, TREE_FILES)
  const separator = saveFolder.includes('\\') ? '\\' : '/'
  /** "Blender\Caminandes 3 Llamigos.mp4": where in the save folder a file goes, or went before any changes. */
  const savedAs = (file: PlannedFile, before = false) =>
    [...(before ? file.rawFolders : file.folders), (before ? file.rawName : file.name) + (context.extension ? `.${context.extension}` : '')].join(
      separator,
    )

  function undoAll() {
    setYearOk({})
    onNaming({ ...naming, cleanups: { ...DEFAULT_CLEANUPS, numbers: false }, edits: {} })
  }

  const tree = (
    <>
      <p className="note tree-legend">
        <span className="tree-legend-mark" aria-hidden="true" />
        Changed names are marked
      </p>
      <FolderTree
        lines={treeLines(saveFolder, shownFiles, context.extension)}
        label="Folders and files"
        markChanges
        more={files.length > shownFiles.length ? `and ${files.length - shownFiles.length} more` : null}
      />
    </>
  )

  return (
    <div className="names-screen">
      <section className="card" aria-labelledby="names-title">
        <button type="button" className="back-button" onClick={onBack}>
          <BackIcon size={18} />
          Back to settings
        </button>
        <div className="eyebrow tone-ok">Step 4 · Last stop before saving</div>
        <h1 id="names-title" className="headline" tabIndex={-1} ref={heading}>
          Check the names before you save
        </h1>
        <p className="lede">
          These names came from the video titles{layout.split ? ' and chapter lists' : ''}. Fix anything that looks wrong now. Once
          the files are saved, FrostByte leaves them alone.
        </p>
        <div className="layout-reminder">
          Folder layout from step 3:{' '}
          <strong>{layoutLabel({ ...layout, file: fileRow(layout) }, labels)}</strong>. It stays as it is. You are only correcting
          the names that go into it.
        </div>
        {waiting && (
          <p className="note" role="status">
            Reading the videos: {urls.length - reading} of {urls.length}
          </p>
        )}
      </section>

      <div className="flow">
        <div className="flow-main">
          <section className="card" aria-labelledby="cleanups-title">
            <h2 id="cleanups-title" className="panel-title">
              Quick clean-ups
            </h2>
            <p className="panel-intro">These apply to every name at once. Anything you type yourself always wins.</p>
            <div className="choices" role="group" aria-label="Quick clean-ups">
              {CLEANUPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="choice choice-card"
                  aria-pressed={naming.cleanups[c.id]}
                  onClick={() => setCleanups({ [c.id]: !naming.cleanups[c.id] })}
                >
                  <div className="choice-title">{c.title}</div>
                  <div className="choice-sub">{c.example}</div>
                </button>
              ))}
            </div>
            <form
              className="replace-form"
              onSubmit={(event) => {
                event.preventDefault()
                if (!find) return
                setCleanups({ replacements: [...naming.cleanups.replacements, { find, replace }] })
                setFind('')
                setReplace('')
              }}
            >
              <label className="replace-field">
                <span className="panel-label">Find</span>
                <input className="field" type="text" value={find} placeholder="(Remastered)" onChange={(e) => setFind(e.target.value)} />
              </label>
              <label className="replace-field">
                <span className="panel-label">Replace with</span>
                <input
                  className="field"
                  type="text"
                  value={replace}
                  placeholder="Leave empty to remove it"
                  onChange={(e) => setReplace(e.target.value)}
                />
              </label>
              <button type="submit" className="button button-secondary" disabled={!find}>
                Replace everywhere
              </button>
            </form>
            {naming.cleanups.replacements.length > 0 && (
              <div className="replacing">
                <span className="panel-label">Replacing</span>
                {naming.cleanups.replacements.map((r, n) => (
                  <button
                    key={`${r.find}-${n}`}
                    type="button"
                    className="piece"
                    aria-label={`Stop replacing ${r.find}`}
                    onClick={() =>
                      setCleanups({ replacements: naming.cleanups.replacements.filter((_, m) => m !== n) })
                    }
                  >
                    {r.replace ? `"${r.find}" to "${r.replace}"` : `Remove "${r.find}"`}
                    <CloseIcon size={14} />
                  </button>
                ))}
              </div>
            )}
            <PresetStatus memory={memory} />
          </section>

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
                    : 'The year comes from the upload date, which is often not the release year. Type the right one in a Year box if it is wrong.'}
                </div>
              </div>
              <div className="notice-actions">
                {withTitleYear && titleYear && (
                  <button type="button" className="button button-warn" onClick={() => edit(withTitleYear.year.key, titleYear)}>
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

          {videos.map((v, i) => {
            const url = v.video.url
            const open = openCards[url] ?? i === 0
            const own = files.filter((f) => f.video.url === url)
            const n = changedIn(v)
            const entry = details[url]
            const field = (label: string, name: Name, chapter: number | null, wide: boolean, warn = false) => (
              <label className={wide ? 'name-field' : 'name-field name-field-short'}>
                <span className="panel-label">{label}</span>
                <input
                  className={name.changed ? 'field field-changed' : warn ? 'field field-warn' : 'field'}
                  type="text"
                  value={name.value}
                  onChange={(e) => edit(name.key, e.target.value)}
                  onFocus={() => setFocus({ url, chapter })}
                />
                {name.changed && <span className="name-was">Was: {name.raw}</span>}
                {!name.changed && warn && <span className="name-was">From the upload date</span>}
              </label>
            )
            const where = sorted(v)
            const nameField = (k: NameField) =>
              k === 'year' ? (
                <Fragment key={k}>{field('Year', v.year, null, false, yearPending.includes(v))}</Fragment>
              ) : (
                <Fragment key={k}>{field(k === 'artist' ? labels.artist : labels.title, v[k], null, true)}</Fragment>
              )
            return (
              <section key={url} className="card video-card">
                <button
                  type="button"
                  className="video-card-head"
                  aria-expanded={open}
                  onClick={() => setOpenCards({ ...openCards, [url]: !open })}
                >
                  {/* The video's own names, not a path: where its files go is in the folder tree. */}
                  {own.length > 1 ? <FolderIcon size={22} /> : <FileIcon size={22} />}
                  <span className="video-card-text">
                    <span className="video-card-title">{v.title.value}</span>
                    <span className="video-card-sub">
                      {v.artist.value} · {fileCount(own.length, context.kind, layout.split && own[0]?.chapter !== null)}
                      {v.year.value ? ` · ${v.year.value}` : ''}
                      {n ? ` · ${n} changed` : ''}
                    </span>
                  </span>
                  <span className="video-card-toggle">{open ? 'Close' : 'Open'}</span>
                </button>
                {open && (
                  <div className="video-card-body">
                    {entry?.state === 'failed' && (
                      <p className="note tone-bad">
                        FrostByte could not read this video's details: {entry.problem.what}. It is named from the playlist instead.
                      </p>
                    )}
                    <div className="name-group" role="group" aria-labelledby={`in-name-${i}`}>
                      <h3 id={`in-name-${i}`} className="name-group-title">
                        <FileIcon size={16} />
                        In the folder and file {whole(v) ? 'name' : 'names'}
                      </h3>
                      {writesDetails && <p className="name-group-note">Also saved inside the file, for your player.</p>}
                      {where.inName.length > 0 && (
                        <div className="name-fields">{where.inName.map((k) => nameField(k))}</div>
                      )}
                      {own[0]?.chapter !== null && own[0]?.chapter !== undefined ? (
                        <div className="songs" role="group" aria-label={`${labels.song}s of ${v.title.value}`}>
                          <div className="song song-head" aria-hidden="true">
                            <span>No.</span>
                            <span>{labels.song}</span>
                            <span>File name</span>
                          </div>
                          {v.songs.map((song, j) => (
                            <div key={song.key} className="song">
                              <span className="song-number">{String(j + 1).padStart(2, '0')}</span>
                              <div className="song-edit">
                                <input
                                  className={song.changed ? 'field field-changed' : 'field'}
                                  type="text"
                                  aria-label={`${labels.song} ${j + 1}`}
                                  value={song.value}
                                  onChange={(e) => edit(song.key, e.target.value)}
                                  onFocus={() => setFocus({ url, chapter: j })}
                                />
                                {song.changed && <span className="name-was">Was: {song.raw}</span>}
                              </div>
                              <div className="song-file">
                                <span className={own[j]?.name !== own[j]?.rawName ? 'tone-ok' : ''}>{own[j]?.name}</span>
                                {song.manual && (
                                  <button type="button" className="link-button" onClick={() => undo(song.key)}>
                                    Undo
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="single-file">
                          <span className="panel-label">Saved as</span>
                          <span className={own[0] && savedAs(own[0]) !== savedAs(own[0], true) ? 'tone-ok' : ''}>
                            {own[0] ? savedAs(own[0]) : ''}
                          </span>
                        </div>
                      )}
                    </div>
                    {where.detailsOnly.length > 0 && (
                      <div className="name-group name-group-details" role="group" aria-labelledby={`in-file-${i}`}>
                        <h3 id={`in-file-${i}`} className="name-group-title">
                          <TagIcon size={16} />
                          Only inside the file
                        </h3>
                        <p className="name-group-note">Your player shows these. They do not change the folder or file name.</p>
                        <div className="name-fields">{where.detailsOnly.map((k) => nameField(k))}</div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )
          })}
        </div>

        <aside className="flow-aside">
          {!narrow && (
          <section className="card" aria-labelledby="changed-title">
            <h2 id="changed-title" className="panel-title">
              {changed === 0 ? 'No names changed yet' : changed === 1 ? '1 name changed' : `${changed} names changed`}
            </h2>
            <p className="note">
              {!started
                ? `Nothing has been saved yet. ${files.length ? `${unit} ready to go.` : ''}`
                : alreadySent
                  ? 'These names are in the Downloads list. Change a name to download again with the new names.'
                  : 'You changed names since adding them. Download again to save a copy with the new names.'}
            </p>
            <button
              type="button"
              className="button button-primary button-big"
              disabled={blocked || starting || alreadySent}
              onClick={() => void download()}
            >
              {buttonLabel}
            </button>
            {problem && <ProblemBox problem={problem} onRetry={() => void download()} />}
            {status && (
              <>
                <p className="note" role="status">
                  {status}
                </p>
                <button type="button" className="button button-quiet" onClick={onShowDownloads}>
                  See all downloads
                </button>
              </>
            )}
            <button type="button" className="link-button link-button-muted" onClick={undoAll}>
              Put every name back the way it was
            </button>
          </section>

          )}
          {!narrow && (
            <section className="card" aria-labelledby="tree-title">
              <h2 id="tree-title" className="panel-title">
                Folders and files
              </h2>
              {tree}
            </section>
          )}

          {focusFile && (
            <section className="card" aria-labelledby="tags-title">
              <h2 id="tags-title" className="panel-title">
                What your player will show
              </h2>
              {!writesDetails ? (
                <p className="note">
                  Nothing: "Details inside the file" is off in step 2, so only the folder and file names are saved. Turn it on there
                  to have your player show a title, {labels.artist.toLowerCase()} and year.
                </p>
              ) : (
                <>
                <p className="note">
                  The details inside each file come from these names. Example:{' '}
                  <span className="mono">{focusFile.name}</span>
                </p>
                <dl className="summary-rows">
                  {[
                    { k: 'Title', v: focusFile.tags.title },
                    { k: labels.artist, v: focusFile.tags.artist },
                    ...(focusFile.tags.track !== null
                      ? [
                          { k: labels.title, v: focusFile.tags.album },
                          { k: 'Track', v: `${focusFile.tags.track} of ${focusFile.tags.tracks}` },
                        ]
                      : []),
                    { k: 'Year', v: focusFile.tags.year || 'Not known' },
                  ].map((row) => (
                    <div key={row.k} className="summary-row">
                      <dt>{row.k}</dt>
                      <dd>{row.v}</dd>
                    </div>
                  ))}
                </dl>
                </>
              )}
            </section>
          )}
        </aside>
      </div>
      {narrow && (
        <PhoneBar
          label="Preview of the name you are on"
          count={`${changed} changed`}
          folder={focusFile ? [folderName(saveFolder), ...focusFile.folders].join(separator) : ''}
          file={focusFile ? focusFile.name + (context.extension ? `.${context.extension}` : '') : 'Pick at least one video'}
          folderChanged={!!focusFile && focusFile.folders.join('/') !== focusFile.rawFolders.join('/')}
          fileChanged={!!focusFile && focusFile.name !== focusFile.rawName}
          sheetTitle="Folders and files"
          sheetButton="See all folders"
          sheetAction={{ label: 'Undo all changes', onClick: undoAll }}
          onBack={onBack}
          primary={{
            label: waiting
              ? 'Reading…'
              : prepared.clashing.length
                ? 'Names clash'
                : starting
                  ? 'Adding…'
                  : alreadySent
                    ? 'Added'
                    : 'Download',
            onClick: () => void download(),
            disabled: blocked || starting || alreadySent,
          }}
          status={
            problem ? (
              <ProblemBox problem={problem} onRetry={() => void download()} />
            ) : (
              status && (
                <div className="phone-bar-status">
                  <p className="tone-ok" role="status">
                    {status}
                  </p>
                  <button type="button" className="link-button link-button-muted" onClick={onShowDownloads}>
                    See all downloads
                  </button>
                </div>
              )
            )
          }
        >
          {tree}
        </PhoneBar>
      )}
    </div>
  )
}

