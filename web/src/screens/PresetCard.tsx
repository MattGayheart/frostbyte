import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { Preset } from '../api.ts'
import { CheckIcon, ChevronDownIcon } from '../components/icons.tsx'
import { describeSetup, matchPreset, presetDescription, presetName, toWire } from '../presets/setup.ts'
import type { Memory } from '../useMemory.ts'

/** The list gains a "Find a preset" box once there are more presets than this. */
const FILTER_FROM = 5

interface PresetCardProps {
  memory: Memory
  /** Opens the preset manager in the Settings panel. */
  onManage: () => void
}

/** "Preset": pick a saved setup, or save the current one. Sits above step 1. */
export function PresetCard({ memory, onManage }: PresetCardProps) {
  const match = matchPreset(memory.setup, memory.presets)
  return (
    <section className="card preset-card" aria-labelledby="preset-title">
      <h2 id="preset-title" className="panel-title">
        Preset
      </h2>
      <p className="panel-intro">
        A preset fills in steps 1 to 3, the name clean-ups and the save location. Change anything below and it switches
        to Custom until you save it.
      </p>
      <SaveAsPreset memory={memory} match={match}>
        <PresetPicker memory={memory} match={match} onManage={onManage} />
      </SaveAsPreset>
    </section>
  )
}

interface PresetPickerProps {
  memory: Memory
  match: Preset | undefined
  onManage: () => void
}

/** The dropdown: the current preset's name and description, or Custom. */
function PresetPicker({ memory, match, onManage }: PresetPickerProps) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const { presets, places } = memory

  // Close on a click outside, or Escape.
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const words = filter.trim().toLowerCase()
  const shown = presets.filter((p) => !words || `${p.name} ${p.description}`.toLowerCase().includes(words))
  const choose = (preset: Preset) => {
    memory.applyPreset(preset)
    setOpen(false)
    toggle.current?.focus()
  }

  return (
    <div className="preset-picker" ref={box}>
      <button
        ref={toggle}
        type="button"
        className="preset-toggle"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Preset: ${match ? presetName(match) : 'Custom'}`}
        onClick={() => {
          setOpen(!open)
          setFilter('')
        }}
      >
        <span className="preset-toggle-text">
          <span className="preset-toggle-name">{match ? presetName(match) : 'Custom'}</span>
          <span className="preset-toggle-sub">
            {match ? presetDescription(match, places) : 'Your current settings, not saved as a preset'}
          </span>
        </span>
        <ChevronDownIcon size={20} className="preset-chevron" />
      </button>
      {open && (
        <div className="preset-menu">
          {presets.length > FILTER_FROM && (
            <input
              type="text"
              className="field preset-filter"
              aria-label="Find a preset"
              placeholder="Find a preset"
              value={filter}
              autoFocus
              onChange={(event) => setFilter(event.target.value)}
            />
          )}
          <div role="listbox" aria-label="Presets" className="preset-options">
            {!match && !words && (
              <button type="button" role="option" aria-selected="true" className="preset-option" onClick={() => setOpen(false)}>
                <CheckIcon size={18} className="preset-tick" />
                <span className="preset-option-text">
                  <span className="preset-option-name">Custom</span>
                  <span className="preset-option-sub">Your current settings</span>
                </span>
              </button>
            )}
            {shown.map((preset) => {
              const selected = match?.id === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="preset-option"
                  onClick={() => choose(preset)}
                >
                  {selected ? <CheckIcon size={18} className="preset-tick" /> : <span className="preset-tick" />}
                  <span className="preset-option-text">
                    <span className="preset-option-name">{presetName(preset)}</span>
                    <span className="preset-option-sub">{presetDescription(preset, places)}</span>
                  </span>
                </button>
              )
            })}
            {shown.length === 0 && <p className="note preset-none">No preset has that in its name.</p>}
          </div>
          <button
            type="button"
            className="preset-manage"
            onClick={() => {
              setOpen(false)
              onManage()
            }}
          >
            Manage presets in Settings
          </button>
        </div>
      )}
    </div>
  )
}

interface SaveAsPresetProps {
  memory: Memory
  match: Preset | undefined
  /** Shown beside the button: the dropdown, or a line saying which preset this is. */
  children?: ReactNode
}

/**
 * "Save as a preset": always there, dimmed while the settings already match a
 * preset. It asks for a name and an optional short description. Saving under a
 * name in use replaces that preset, with a warning first.
 */
export function SaveAsPreset({ memory, match, children }: SaveAsPresetProps) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const trimmed = name.trim()
  const sameName = trimmed ? memory.presets.find((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase()) : undefined
  const showForm = open && !match

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!trimmed) {
      setProblem('Give the preset a name.')
      return
    }
    setSaving(true)
    setProblem(null)
    try {
      await memory.savePreset(trimmed, description.trim())
      setOpen(false)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The preset was not saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="preset-row">
        {children}
        <button
          type="button"
          className="button button-outline preset-save"
          disabled={!!match}
          aria-expanded={showForm}
          onClick={() => {
            setOpen(!showForm)
            setName('')
            setDescription('')
            setProblem(null)
          }}
        >
          Save as a preset
        </button>
      </div>
      {showForm && (
        <form className="preset-form" onSubmit={save} noValidate>
          <div className="preset-form-fields">
            <label className="preset-form-field">
              <span className="panel-label">Name</span>
              <input
                className="field"
                type="text"
                value={name}
                placeholder="Audiobooks"
                maxLength={60}
                autoFocus
                aria-invalid={problem ? true : undefined}
                onChange={(event) => {
                  setName(event.target.value)
                  setProblem(null)
                }}
              />
            </label>
            <label className="preset-form-field preset-form-wide">
              <span className="panel-label">Short description (optional)</span>
              <input
                className="field"
                type="text"
                value={description}
                placeholder="What it is for"
                maxLength={200}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <div className="preset-form-buttons">
              <button type="submit" className="button button-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save preset'}
              </button>
              <button type="button" className="button button-quiet" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
          {problem && (
            <p className="field-problem" role="alert">
              {problem}
            </p>
          )}
          <p className="note">
            {sameName
              ? `You already have a preset called ${presetName(sameName)}. Saving will replace it.`
              : `It will contain: ${describeSetup(toWire(memory.setup), memory.places)}`}
          </p>
        </form>
      )}
    </>
  )
}

/** One line saying which preset these settings belong to, for the names screen and the Settings panel. */
export function PresetStatus({ memory }: { memory: Memory }) {
  const match = matchPreset(memory.setup, memory.presets)
  return (
    <div className="preset-status">
      <SaveAsPreset memory={memory} match={match}>
        <span className="preset-status-text">
          {match ? `These settings are your preset ${presetName(match)}.` : 'These settings do not match a saved preset.'}
        </span>
      </SaveAsPreset>
    </div>
  )
}
