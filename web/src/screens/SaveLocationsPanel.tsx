import { useState, type FormEvent } from 'react'
import type { Place } from '../api.ts'
import { BinIcon } from '../components/icons.tsx'
import type { Memory } from '../useMemory.ts'

interface SaveLocationsPanelProps {
  memory: Memory
  /** The computer running FrostByte, where the folders are. */
  computer: string | null
  onDone: () => void
}

/**
 * Save locations, opened from "Change" in the header: named folders on the
 * computer. Pick one, add one, or remove any but the last.
 */
export function SaveLocationsPanel({ memory, computer, onDone }: SaveLocationsPanelProps) {
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [removeProblem, setRemoveProblem] = useState<string | null>(null)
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
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The place was not added. Try again.')
    } finally {
      setAdding(false)
    }
  }

  async function remove(place: Place) {
    setRemoveProblem(null)
    try {
      await memory.removePlace(place.id)
    } catch (error) {
      setRemoveProblem(error instanceof Error ? error.message : 'The place was not removed. Try again.')
    }
  }

  return (
    <section className="card" aria-labelledby="save-title">
      <div className="panel-head">
        <h2 id="save-title" className="panel-title">
          Save locations
        </h2>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <p className="panel-intro">
        Folders on {where}. Pick where this download goes, or add and remove places. Files are saved there, not on the
        device you are holding.
      </p>
      <div className="place-list">
        {memory.places.map((place) => {
          const inUse = memory.setup.place === place.id
          return (
            <div key={place.id} className="preset-entry-row">
              <button
                type="button"
                className="place-choice"
                aria-pressed={inUse}
                onClick={() => memory.updateSetup((setup) => ({ ...setup, place: place.id }))}
              >
                <span className="place-dot" aria-hidden="true" />
                <span className="place-text">
                  <span className="place-name">{place.name}</span>
                  <span className="place-path">{place.path}</span>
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
      <p className="note">Removing a place only takes it off this list. The folder and its files stay where they are.</p>
      <form className="add-place" onSubmit={add} noValidate>
        <h3 className="remembered-title">Add a place</h3>
        <div className="preset-form-fields">
          <label className="preset-form-field">
            <span className="panel-label">Name</span>
            <input
              className="field"
              type="text"
              value={name}
              placeholder="Documentaries"
              maxLength={60}
              onChange={(event) => {
                setName(event.target.value)
                setProblem(null)
              }}
            />
          </label>
          <label className="preset-form-field preset-form-wider">
            <span className="panel-label">Folder path</span>
            <input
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
          </label>
          <div className="preset-form-buttons">
            <button type="submit" className="button button-primary" disabled={adding}>
              {adding ? 'Adding…' : 'Add to list'}
            </button>
          </div>
        </div>
        {problem && (
          <p className="field-problem" role="alert">
            {problem}
          </p>
        )}
        <p className="note">The folder is on {where}. If it does not exist yet, it is created on the first download.</p>
      </form>
    </section>
  )
}
