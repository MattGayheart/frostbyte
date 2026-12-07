import { useState, type FormEvent } from 'react'
import type { Place } from '../api.ts'
import { BinIcon } from '../components/icons.tsx'
import { PathText } from '../components/PathText.tsx'
import type { Memory } from '../useMemory.ts'
import { FolderPicker } from './FolderPicker.tsx'

interface SaveLocationsProps {
  memory: Memory
  /** The computer running FrostByte, where the folders are. */
  computer: string | null
  /** True when this page is open on that computer. */
  here: boolean
  /** Whether Browse… can list the folders there: on the computer itself, or on a server. */
  canBrowse?: boolean
}

/**
 * Save locations, the first part of Settings: named folders on the computer.
 * Pick one, add one, or remove any but the last.
 */
export function SaveLocations({ memory, computer, here, canBrowse = here }: SaveLocationsProps) {
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [removeProblem, setRemoveProblem] = useState<string | null>(null)
  // The form is folded away until it is wanted, so the list stays short.
  const [formOpen, setFormOpen] = useState(false)
  const [removed, setRemoved] = useState<string | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const where = computer ?? 'the computer running FrostByte'
  const only = memory.places.length < 2
  const example = memory.places[0]?.path.startsWith('/') ? '/home/you/Documentaries' : 'D:\\Media\\Documentaries'

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !path.trim()) {
      setProblem('Type both a name and a folder path.')
      return
    }
    setAdding(true)
    setProblem(null)
    try {
      await memory.addPlace(name, path)
      setName('')
      setPath('')
      setFormOpen(false)
      setBrowsing(false)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The place was not added. Try again.')
    } finally {
      setAdding(false)
    }
  }

  async function remove(place: Place) {
    setRemoveProblem(null)
    setRemoved(null)
    try {
      await memory.removePlace(place.id)
      setRemoved(place.name)
    } catch (error) {
      setRemoveProblem(error instanceof Error ? error.message : 'The place was not removed. Try again.')
    }
  }

  return (
    <div className="save-locations setting-group" role="group" aria-labelledby="save-title">
      <h3 id="save-title" className="panel-label">
        Save locations
      </h3>
      <p className="note">{here ? 'Folders on this computer.' : `Folders on ${where}, not on the device you are holding.`}</p>
      <div className="place-list">
        {memory.places.map((place) => {
          const inUse = memory.setup.place === place.id
          return (
            <div key={place.id} className="entry-row">
              <button
                type="button"
                className="place-choice"
                aria-pressed={inUse}
                onClick={() => memory.updateSetup((setup) => ({ ...setup, place: place.id }))}
              >
                <span className="place-dot" aria-hidden="true" />
                <span className="place-text">
                  <span className="place-name">{place.name}</span>
                  <span className="place-path">
                    <PathText text={place.path} />
                  </span>
                </span>
                {inUse && <span className="place-tag">In use</span>}
              </button>
              <button
                type="button"
                className="icon-button icon-button-tall"
                aria-label={`Remove ${place.name} from the list`}
                disabled={only}
                onClick={() => void remove(place)}
              >
                <BinIcon />
              </button>
            </div>
          )
        })}
      </div>
      {removeProblem && (
        <p className="field-problem" role="alert">
          {removeProblem}
        </p>
      )}
      {removed && (
        <p className="note" role="status">
          {removed} is off the list. The folder and its files stay where they are.
        </p>
      )}
      {!formOpen ? (
        <button type="button" className="text-button" onClick={() => setFormOpen(true)}>
          + Add a save location
        </button>
      ) : (
        <form className="add-place" onSubmit={add} noValidate>
          <h3 className="remembered-title">Add a save location</h3>
          <div className="entry-form-fields">
            <label className="entry-form-field">
              <span className="panel-label">Name</span>
              <input
                className="field"
                type="text"
                value={name}
                placeholder="Documentaries"
                maxLength={60}
                autoFocus
                onChange={(event) => {
                  setName(event.target.value)
                  setProblem(null)
                }}
              />
            </label>
            <div className="entry-form-field entry-form-wider">
              <label className="panel-label" htmlFor="place-path">
                Folder path
              </label>
              <div className="path-input">
                <input
                  id="place-path"
                  className="field field-mono"
                  type="text"
                  value={path}
                  placeholder={example}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={problem ? true : undefined}
                  onChange={(event) => {
                    setPath(event.target.value)
                    setProblem(null)
                  }}
                />
                {canBrowse && (
                  <button
                    type="button"
                    className="button button-quiet"
                    aria-expanded={browsing}
                    onClick={() => setBrowsing(!browsing)}
                  >
                    Browse…
                  </button>
                )}
              </div>
            </div>
            <div className="entry-form-buttons">
              <button type="submit" className="button button-primary" disabled={adding}>
                {adding ? 'Adding…' : 'Add to list'}
              </button>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => {
                  setFormOpen(false)
                  setBrowsing(false)
                  setProblem(null)
                }}
              >
                Cancel
              </button>
            </div>
          </div>
          {browsing && (
            <FolderPicker
              start={path}
              onPick={(folder, folderName) => {
                setPath(folder)
                if (!name.trim()) setName(folderName)
                setProblem(null)
                setBrowsing(false)
              }}
              onClose={() => setBrowsing(false)}
            />
          )}
          {problem && (
            <p className="field-problem" role="alert">
              {problem}
            </p>
          )}
          <p className="note">If the folder does not exist yet, it is created on the first download.</p>
        </form>
      )}
    </div>
  )
}
