import { useState } from 'react'
import type { Found } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import {
  EXTRA_WORDS,
  SPONSOR_SEGMENTS,
  chosenLanguages,
  isHidden,
  languageChips,
  subtitleLanguages,
  whyOff,
  type ExtraId,
  type Extras,
} from '../lookup/extras.ts'
import { capital, itemWords } from '../lookup/words.ts'

/** How many subtitle languages show before "Show all". */
const FEW_LANGUAGES = 8

interface ExtrasCardProps {
  found: Found
  choice: Choice
  /** Whether each chapter becomes its own file (step 3). */
  split: boolean
  extras: Extras
  onExtras: (extras: Extras) => void
}

// What is written inside each file, changed for any file in step 3, comes first.
const ORDER: ExtraId[] = ['details', 'cover', 'subtitles', 'chapters', 'sponsors']

/**
 * Step 2, "Add the extras": up to five switches. One that never applies to what
 * is saved or to the site is left out; one this link lacks is off and says why.
 */
export function ExtrasCard({ found, choice, split, extras, onExtras }: ExtrasCardProps) {
  const [allLanguages, setAllLanguages] = useState(false)
  const available = subtitleLanguages(found)
  const languages = chosenLanguages(extras, available)

  function flipLanguage(code: string) {
    const next = languages.includes(code) ? languages.filter((c) => c !== code) : [...languages, code]
    onExtras({ ...extras, subtitleLanguages: next })
  }

  function flipSegment(id: string) {
    const segments = extras.sponsorSegments
    onExtras({
      ...extras,
      sponsorSegments: segments.includes(id) ? segments.filter((s) => s !== id) : [...segments, id],
    })
  }

  // The chosen languages always show, even when the list is folded.
  const chips = languageChips(available)
  const shownChips =
    allLanguages || chips.length <= FEW_LANGUAGES
      ? chips
      : chips.filter((c, i) => i < FEW_LANGUAGES || languages.includes(c.code))

  return (
    <section className="card extras" aria-labelledby="step2-title">
      <div className="step-head">
        <span className="step-number" aria-hidden="true">
          2
        </span>
        <h2 id="step2-title" className="panel-title">
          Add the extras
        </h2>
      </div>

      {ORDER.filter((id) => !isHidden(id, found, choice)).map((id) => {
        const reason = whyOff(id, found, choice, split)
        const on = extras[id] && reason === null
        const words = EXTRA_WORDS[id]
        const labelId = `extra-${id}`
        return (
          <div key={id} className="extra">
            <div className="extra-row">
              <div className="extra-text">
                <div id={labelId} className={reason ? 'extra-title extra-title-off' : 'extra-title'}>
                  {words.title}
                </div>
                <div id={`${labelId}-sub`} className="extra-sub">
                  {reason ?? words.sub}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                className="switch"
                aria-checked={on}
                aria-labelledby={labelId}
                aria-describedby={`${labelId}-sub`}
                disabled={reason !== null}
                onClick={() => onExtras({ ...extras, [id]: !extras[id] })}
              >
                <span className="switch-track">
                  <span className="switch-knob" />
                </span>
              </button>
            </div>

            {id === 'subtitles' && on && (
              <>
                <div className="chip-picks" role="group" aria-label="Subtitle languages">
                  {shownChips.map((c) => (
                    <button
                      key={c.code}
                      type="button"
                      className="chip-pick"
                      aria-pressed={languages.includes(c.code)}
                      onClick={() => flipLanguage(c.code)}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                {chips.length > FEW_LANGUAGES && (
                  <button
                    type="button"
                    className="text-button"
                    aria-expanded={allLanguages}
                    onClick={() => setAllLanguages(!allLanguages)}
                  >
                    {allLanguages ? 'Show fewer languages' : `Show all ${chips.length} languages`}
                  </button>
                )}
                {languages.length === 0 && <p className="note">Pick at least one language, or no subtitles are added.</p>}
                {found.kind === 'playlist' && (
                  <p className="note">Languages are read from the first video. Videos without them are saved without subtitles.</p>
                )}
              </>
            )}

            {id === 'chapters' && on && found.kind === 'playlist' && (
              <p className="note">{capital(itemWords(found.media).many)} without chapters are saved without them.</p>
            )}

            {id === 'sponsors' && on && (
              <>
                <div className="chip-picks" role="group" aria-label="Segments to cut">
                  {SPONSOR_SEGMENTS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="chip-pick"
                      aria-pressed={extras.sponsorSegments.includes(s.id)}
                      onClick={() => flipSegment(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                {extras.sponsorSegments.length === 0 && (
                  <p className="note">Pick at least one kind of segment, or nothing is cut.</p>
                )}
              </>
            )}
          </div>
        )
      })}
      {isHidden('sponsors', found, choice) && (
        <p className="note">Skip sponsors uses SponsorBlock, which only covers YouTube, so it is not offered here.</p>
      )}
    </section>
  )
}
