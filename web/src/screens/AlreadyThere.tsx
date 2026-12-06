import { useState } from 'react'
import type { FileCheck } from '../api.ts'
import { WarningIcon } from '../components/icons.tsx'
import { PathText } from '../components/PathText.tsx'
import { choiceFor, checkKey, type FileChoice } from '../lookup/conflicts.ts'
import type { FileChecks } from '../useFileChecks.ts'

/** How many files are listed before "Show all". */
const FEW = 5

const extensionOf = (file: string) => /\.[^./\\]+$/.exec(file)?.[0] ?? ''

/** "3 Dec 2026", in this device's own way of writing dates. */
export function dayWords(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}

interface Option {
  id: FileChoice
  label: string
}

const IN_THE_WAY: Option[] = [
  { id: 'replace', label: 'Replace' },
  { id: 'both', label: 'Keep both' },
  { id: 'skip', label: 'Skip' },
]

const SAVED_BEFORE: Option[] = [
  { id: 'again', label: 'Download again' },
  { id: 'skip', label: 'Skip' },
]

function Picks({
  label,
  options,
  chosen,
  onPick,
}: {
  label: string
  options: Option[]
  chosen: FileChoice | null
  onPick: (choice: FileChoice) => void
}) {
  return (
    <div className="chip-picks" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className="chip-pick"
          aria-pressed={chosen === option.id}
          onClick={() => onPick(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** The newest earlier save, in words: "Saved 3 Dec 2026 to C:\Music\Song.mp3 (not there any more)". */
function earlierWords(check: FileCheck): string | null {
  const last = check.earlier[0]
  if (!last) return null
  const more =
    check.earlier.length > 1
      ? `, and ${check.earlier.length - 1} more ${check.earlier.length === 2 ? 'time' : 'times'}`
      : ''
  return `Saved ${dayWords(last.saved_at)} to ${last.file}${last.there ? '' : ' (not there any more)'}${more}.`
}

/**
 * Before downloading: the files that are already there, each with Replace,
 * Keep both or Skip, and the links FrostByte saved before, which download
 * again unless skipped. FrostByte never decides for the person.
 */
export function AlreadyThere({ checks }: { checks: FileChecks }) {
  const [all, setAll] = useState(false)
  const inTheWay = checks.checks.filter((check) => check.there)
  const before = checks.checks.filter((check) => !check.there)
  if (inTheWay.length === 0 && before.length === 0) return null

  const pickedForAll = (choice: FileChoice) =>
    inTheWay.every((check) => choiceFor(check, checks.choices) === choice) ? choice : null
  const forAll = IN_THE_WAY.map((o) => o.id).find((id) => pickedForAll(id)) ?? null
  const anyFreeName = inTheWay.some((check) => check.free_name)
  const longList = inTheWay.length + before.length > FEW
  const shownInTheWay = all ? inTheWay : inTheWay.slice(0, FEW)
  const shownBefore = all ? before : before.slice(0, Math.max(0, FEW - shownInTheWay.length))

  return (
    <div className="already">
      {inTheWay.length > 0 && (
        <div className="alert alert-warn" role="group" aria-labelledby="already-title">
          <WarningIcon className="alert-icon" size={20} />
          <div className="alert-text">
            <div id="already-title" className="alert-title">
              {inTheWay.length === 1
                ? 'A file with this name is already there'
                : `${inTheWay.length} files with these names are already there`}
            </div>
            <div className="alert-todo">FrostByte never replaces a file unless you say so. Choose what to do.</div>
            {inTheWay.length > 1 && (
              <div className="already-all">
                <span className="already-all-label">For all of them:</span>
                <Picks
                  label="For all of them"
                  options={anyFreeName ? IN_THE_WAY : IN_THE_WAY.filter((o) => o.id !== 'both')}
                  chosen={forAll}
                  onPick={checks.chooseAll}
                />
              </div>
            )}
            <ul className="already-list">
              {shownInTheWay.map((check) => {
                const chosen = choiceFor(check, checks.choices)
                const saved = earlierWords(check)
                return (
                  <li key={checkKey(check)} className="already-file">
                    <div className="already-name">{check.title}</div>
                    <div className="already-path"><PathText text={check.file} /></div>
                    {saved && <div className="already-path"><PathText text={saved} /></div>}
                    <Picks
                      label={`What to do with ${check.file}`}
                      options={check.free_name ? IN_THE_WAY : IN_THE_WAY.filter((o) => o.id !== 'both')}
                      chosen={chosen}
                      onPick={(choice) => checks.choose(check, choice)}
                    />
                    {chosen === 'both' && check.free_name && (
                      <div className="already-path">
                        The new one is saved as “{check.free_name}
                        {extensionOf(check.file)}”.
                      </div>
                    )}
                    {chosen === 'replace' && (
                      <div className="already-path">The file that is there is replaced once the new one is saved.</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      )}

      {shownBefore.length > 0 && (
        <div className="already-before" role="group" aria-labelledby="before-title">
          <div id="before-title" className="already-before-title">
            {before.length === 1 ? 'Saved before' : `${before.length} saved before`}
          </div>
          <p className="note">
            {before.length === 1 ? 'FrostByte has saved this link before.' : 'FrostByte has saved these links before.'}{' '}
            {before.length === 1 ? 'It downloads again' : 'They download again'} unless you skip{' '}
            {before.length === 1 ? 'it' : 'them'}.
          </p>
          <ul className="already-list">
            {shownBefore.map((check) => (
              <li key={checkKey(check)} className="already-file">
                <div className="already-name">{check.title}</div>
                <div className="already-path"><PathText text={earlierWords(check) ?? ''} /></div>
                <Picks
                  label={`Download ${check.title} again?`}
                  options={SAVED_BEFORE}
                  chosen={choiceFor(check, checks.choices)}
                  onPick={(choice) => checks.choose(check, choice)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {longList && (
        <button type="button" className="link-button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${inTheWay.length + before.length}`}
        </button>
      )}
    </div>
  )
}
