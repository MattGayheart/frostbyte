import { useEffect, useRef, useState } from 'react'
import { LookupFailed, NOT_ANSWERING, listSaved, openSaved, savedFileUrl, showSaved, type SavedFile, type SavedList } from '../api.ts'
import { PathText } from '../components/PathText.tsx'
import { dayWords } from './AlreadyThere.tsx'

type Kind = 'video' | 'audio'

interface SavedFilesProps {
  /** True on the computer FrostByte runs on, where Show in folder works. */
  here: boolean
  /** Put a link in the link box and look it up again. */
  onDownloadAgain: (link: string) => void
  onDone: () => void
  /** Changes when a download is saved, so the list catches up while it is open. */
  refresh?: number
}

const KIND_WORDS: Record<Kind, string> = { video: 'Video', audio: 'Audio' }

/** "From: Harbor Lights (Full Album)", when the link's title says more than the file name. */
function fromWords(file: SavedFile): string | null {
  const stem = file.name.replace(/\.[^.]+$/, '')
  return file.title && file.title !== stem ? `From: ${file.title}` : null
}

/**
 * The Saved files page, opened from the header: every file FrostByte saved,
 * newest first, with a search, Video or Audio, and the file type. Each one can
 * be shown in its folder (on the computer) or downloaded again.
 */
export function SavedFiles({ here, onDownloadAgain, onDone, refresh = 0 }: SavedFilesProps) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<Kind | null>(null)
  const [format, setFormat] = useState<string | null>(null)
  const [list, setList] = useState<SavedList | null>(null)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [showProblems, setShowProblems] = useState<Record<string, string>>({})
  const latest = useRef(0)
  const first = useRef(true)

  useEffect(() => {
    const ticket = ++latest.current
    // Typing waits for a pause; the first look and the filters go at once.
    const wait = first.current ? 0 : 250
    first.current = false
    const timer = setTimeout(() => {
      setLoading(true)
      listSaved({ search, kind, format })
        .then((answer) => {
          if (ticket !== latest.current) return
          setList(answer)
          setProblem(null)
        })
        .catch((error: unknown) => {
          if (ticket === latest.current) setProblem(error instanceof LookupFailed ? error.problem.what : NOT_ANSWERING.what)
        })
        .finally(() => ticket === latest.current && setLoading(false))
    }, wait)
    return () => clearTimeout(timer)
  }, [search, kind, format, refresh])

  async function more() {
    if (!list) return
    const ticket = latest.current
    setLoading(true)
    try {
      const answer = await listSaved({ search, kind, format, offset: list.files.length })
      if (ticket !== latest.current) return
      setList({ ...answer, files: [...list.files, ...answer.files] })
    } catch (error) {
      setProblem(error instanceof LookupFailed ? error.problem.what : NOT_ANSWERING.what)
    } finally {
      setLoading(false)
    }
  }

  /** Show in folder, or Open in the computer's own app. */
  function show(file: SavedFile, how: 'show' | 'open' = 'show') {
    setShowProblems(({ [file.path]: _old, ...rest }) => rest)
    const asked = how === 'open' ? openSaved(file.id) : showSaved(file.path)
    asked.catch((error: unknown) =>
      setShowProblems((old) => ({
        ...old,
        [file.path]: error instanceof LookupFailed ? error.problem.what : NOT_ANSWERING.what,
      })),
    )
  }

  const filtered = search.trim() !== '' || kind !== null || format !== null
  const left = list ? list.matching - list.files.length : 0

  return (
    <section className="card saved" aria-labelledby="saved-title" id="saved-panel" tabIndex={-1}>
      <div className="panel-head">
        <h2 id="saved-title" className="panel-title">
          Saved files
        </h2>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <p className="note">Everything FrostByte has saved, newest first. Removing a download from the list does not remove it here.</p>

      {list && list.total > 0 && (
        <div className="saved-filters">
          <input
            className="field"
            type="search"
            value={search}
            placeholder="Search by name or title"
            aria-label="Search saved files"
            onChange={(event) => setSearch(event.target.value)}
          />
          {list.kinds.length > 1 && (
            <div className="chip-picks chip-picks-small" role="group" aria-label="Video or audio">
              {[null, ...list.kinds].map((option) => (
                <button
                  key={option ?? 'all'}
                  type="button"
                  className="chip-pick"
                  aria-pressed={kind === option}
                  onClick={() => setKind(option)}
                >
                  {option ? KIND_WORDS[option] : 'Video and audio'}
                </button>
              ))}
            </div>
          )}
          {list.formats.length > 1 && (
            <div className="chip-picks chip-picks-small" role="group" aria-label="File type">
              {[null, ...list.formats].map((option) => (
                <button
                  key={option ?? 'all'}
                  type="button"
                  className="chip-pick"
                  aria-pressed={format === option}
                  onClick={() => setFormat(option)}
                >
                  {option ?? 'Every file type'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
      {!list && !problem && <p className="note">Loading…</p>}
      {list && list.total === 0 && (
        <p className="note">Nothing saved yet. Every file FrostByte saves shows here.</p>
      )}
      {list && list.total > 0 && (
        <p className="note saved-count" role="status" aria-busy={loading}>
          {filtered ? `${list.matching} of ${list.total} ${list.total === 1 ? 'file' : 'files'}` : `${list.total} ${list.total === 1 ? 'file' : 'files'}`}
          {filtered && list.matching === 0 && (
            <>
              {' '}
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setSearch('')
                  setKind(null)
                  setFormat(null)
                }}
              >
                Show them all
              </button>
            </>
          )}
        </p>
      )}

      {list && list.files.length > 0 && (
        <ul className="saved-list" aria-label="Saved files">
          {list.files.map((file) => {
            const from = fromWords(file)
            return (
              <li key={file.path} className="saved-file">
                <div className="saved-name">{file.name}</div>
                <div className="saved-line">
                  {file.what} · Saved {dayWords(file.saved_at)}
                </div>
                {from && <div className="saved-line">{from}</div>}
                <div className="saved-folder">
                  <PathText text={file.folder} />
                </div>
                {!file.there && <div className="saved-gone tone-warn">Not there any more: moved or deleted.</div>}
                <div className="saved-actions">
                  {file.there &&
                    (here ? (
                      <button type="button" className="link-button" aria-label={`Open: ${file.name}`} onClick={() => show(file, 'open')}>
                        Open
                      </button>
                    ) : (
                      <a className="link-button" href={savedFileUrl(file.id)} target="_blank" rel="noreferrer" aria-label={`Open: ${file.name}`}>
                        Open
                      </a>
                    ))}
                  {here && (
                    <button type="button" className="link-button" aria-label={`Show in folder: ${file.name}`} onClick={() => show(file)}>
                      Show in folder
                    </button>
                  )}
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Download again: ${file.name}`}
                    onClick={() => onDownloadAgain(file.source)}
                  >
                    Download again
                  </button>
                </div>
                {showProblems[file.path] && (
                  <p className="note tone-bad" role="alert">
                    {showProblems[file.path]}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {left > 0 && (
        <button type="button" className="button button-quiet" disabled={loading} onClick={() => void more()}>
          {loading ? 'Loading…' : `Show ${Math.min(left, 50)} more (${left} left)`}
        </button>
      )}
    </section>
  )
}
