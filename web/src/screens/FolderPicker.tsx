import { useEffect, useRef, useState } from 'react'
import { LookupFailed, listFolders, type FolderListing } from '../api.ts'
import { FolderIcon } from '../components/icons.tsx'
import { PathText } from '../components/PathText.tsx'

interface FolderPickerProps {
  /** Where to start: the path typed so far, or empty for the home folder. */
  start: string
  onPick: (path: string, name: string) => void
  onClose: () => void
}

/**
 * The folder browser under "Add a save location": the usual folders and the
 * drives, then a folder's subfolders. Only on the computer FrostByte runs on.
 */
export function FolderPicker({ start, onPick, onClose }: FolderPickerProps) {
  const [listing, setListing] = useState<FolderListing | null>(null)
  const [loading, setLoading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const here = useRef<HTMLDivElement>(null)
  const opened = useRef(false)

  async function open(path?: string, fallBack = false) {
    setLoading(true)
    setProblem(null)
    try {
      setListing(await listFolders(path))
      here.current?.focus()
    } catch (error) {
      if (fallBack) {
        // The path typed so far is not a folder yet: start in the home folder instead.
        await open()
        return
      }
      setProblem(error instanceof LookupFailed ? error.problem.what : 'FrostByte could not open that folder.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (opened.current) return
    opened.current = true
    void open(start.trim() || undefined, start.trim() !== '')
    // Only once, when the browser opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="folder-picker" role="group" aria-label="Choose a folder">
      {listing && listing.shortcuts.length > 0 && (
        <div className="folder-shortcuts" role="group" aria-label="Go to">
          {listing.shortcuts.map((shortcut) => (
            <button
              key={shortcut.path}
              type="button"
              className="chip-pick"
              aria-pressed={shortcut.path === listing.path}
              disabled={loading}
              onClick={() => void open(shortcut.path)}
            >
              {shortcut.name}
            </button>
          ))}
        </div>
      )}
      {listing && (
        <div className="folder-here">
          <button
            type="button"
            className="button button-quiet button-small"
            disabled={!listing.parent || loading}
            aria-label={listing.parent ? `Up to the folder ${listing.name} is in` : 'Up'}
            onClick={() => listing.parent && void open(listing.parent)}
          >
            ↑ Up
          </button>
          <div ref={here} tabIndex={-1} className="folder-path" aria-live="polite">
            <PathText text={listing.path} />
          </div>
        </div>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
      {!listing && !problem && <p className="note">Loading…</p>}
      {listing && (
        <>
          <ul className="folder-list" aria-label={`Folders in ${listing.name}`} aria-busy={loading}>
            {listing.folders.map((folder) => (
              <li key={folder.path}>
                <button type="button" className="folder-item" disabled={loading} onClick={() => void open(folder.path)}>
                  <FolderIcon className="folder-item-icon" size={16} />
                  <span>{folder.name}</span>
                </button>
              </li>
            ))}
            {listing.folders.length === 0 && <li className="note folder-empty">No folders in here.</li>}
            {listing.more > 0 && <li className="note folder-empty">And {listing.more} more, not listed.</li>}
          </ul>
          <div className="folder-actions">
            <button type="button" className="button button-small button-primary" onClick={() => onPick(listing.path, listing.name)}>
              Use this folder
            </button>
            <button type="button" className="button button-quiet" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
    </div>
  )
}
