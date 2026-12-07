import { useState } from 'react'
import type { MediaOptions } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import { clock, partRange, type PartText } from '../lookup/part.ts'
import {
  CONTAINERS,
  itemWords,
  aboutSize,
  formatSize,
  qualityWords,
  scaled,
  soundNote,
  soundWords,
} from '../lookup/words.ts'

interface ChooseCardProps {
  media: MediaOptions | null
  isPlaylist: boolean
  /** How long the video is in seconds, when known. */
  length: number | null
  /** How much bigger the download is than the video the sizes were read from. */
  scale: number
  choice: Choice
  onChoice: (choice: Choice) => void
}

/** Step 1, "Choose what to save": video or audio, the quality cards and the exact format list. */
export function ChooseCard({ media, isPlaylist, length, scale, choice, onChoice }: ChooseCardProps) {
  const [showList, setShowList] = useState(false)
  const set = (change: Partial<Choice>) => onChoice({ ...choice, ...change })
  const isAudio = choice.kind === 'audio'
  const hasVideo = !media || media.qualities.length > 0
  const hasAudio = !media || media.audio !== null
  const rows = media ? media.formats.filter((f) => f.kind === (isAudio ? 'audio' : 'video')) : []
  const exact = rows.find((f) => f.id === choice.exact) ?? null

  const kinds = [
    { id: 'video' as const, title: 'Video', sub: 'Picture and sound together', offered: hasVideo },
    { id: 'audio' as const, title: 'Audio only', sub: 'Music, podcasts and talks', offered: hasAudio },
  ].filter((k) => k.offered)

  const listLabel = showList
    ? 'Hide the format list'
    : exact
      ? `Using exact format ${exact.id}. Show the format list`
      : isAudio
        ? 'See every audio format this link offers'
        : 'See every video format this link offers'

  return (
    <section className="card" aria-labelledby="step1-title">
      <div className="step-head">
        <span className="step-number" aria-hidden="true">
          1
        </span>
        <h2 id="step1-title" className="panel-title">
          Choose what to save
        </h2>
      </div>

      <div className="choices" role="group" aria-label="Video or audio">
        {kinds.map((k) => (
          <button
            key={k.id}
            type="button"
            className="choice choice-big"
            aria-pressed={choice.kind === k.id}
            onClick={() => set({ kind: k.id, exact: null })}
          >
            <div className="choice-title">{k.title}</div>
            <div className="choice-sub">{k.sub}</div>
          </button>
        ))}
      </div>

      {!media && (
        <p className="note">
          FrostByte could not read the formats this link offers. It will save the best it can get.
        </p>
      )}

      {media && !isAudio && (
        <>
          <h3 className="panel-label">Picture quality</h3>
          <p className="choice-note">These come straight from the site. Nothing is converted.</p>
          <div className="choices" role="group" aria-label="Picture quality">
            {media.qualities.map((q) => {
              const words = qualityWords(q)
              return (
                <button
                  key={q.id}
                  type="button"
                  className="choice choice-card"
                  aria-pressed={!exact && choice.quality === q.id}
                  onClick={() => set({ quality: q.id, exact: null })}
                >
                  <div className="choice-title">{words.title}</div>
                  <div className="choice-sub">{words.sub}</div>
                  <div className="choice-size">{aboutSize(scaled(q.bytes, scale))}</div>
                </button>
              )
            })}
          </div>
        </>
      )}

      {!isAudio && (
        <>
          <h3 className="panel-label">File type</h3>
          <p className="choice-note">This only changes the wrapper around the video. The picture is not converted.</p>
          <div className="choices" role="group" aria-label="File type">
            {CONTAINERS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="choice choice-card"
                aria-pressed={choice.container === c.id}
                onClick={() => set({ container: c.id })}
              >
                <div className="choice-title">{c.title}</div>
                <div className="choice-sub">{c.sub}</div>
              </button>
            ))}
          </div>
        </>
      )}

      {isAudio && (
        <>
          <h3 className="panel-label">Sound format</h3>
          {media?.audio && <p className="choice-note">{soundNote(media.audio)}</p>}
          <div className="choices" role="group" aria-label="Sound format">
            {(media?.audio?.choices ?? (['mp3', 'm4a', 'opus', 'flac'] as const).map((id) => ({ id, original: false, bytes: null }))).map(
              (a) => {
                const words = soundWords(a.id, a.original)
                return (
                  <button
                    key={a.id}
                    type="button"
                    className="choice choice-card"
                    aria-pressed={!exact && choice.sound === a.id}
                    onClick={() => set({ sound: a.id, exact: null })}
                  >
                    <div className="choice-title">{words.title}</div>
                    <div className="choice-sub">{words.sub}</div>
                    {media && <div className="choice-size">{aboutSize(scaled(a.bytes, scale))}</div>}
                  </button>
                )
              },
            )}
          </div>
        </>
      )}

      {!isPlaylist && (
        <PartChooser part={choice.part ?? null} length={length} one={itemWords(media).one} onPart={(part) => set({ part })} />
      )}

      {rows.length > 0 && (
        <>
          <button
            type="button"
            className="text-button"
            aria-expanded={showList}
            aria-controls="format-list"
            onClick={() => setShowList(!showList)}
          >
            {listLabel}
          </button>
          {showList && (
            <div id="format-list" className="formats-wrap">
              <p className="choice-note">
                {isAudio
                  ? 'These are the original sound formats. Nothing is converted. Pick one to use it instead of a Sound format above.'
                  : 'These are the original video formats. Nothing is converted. Pick one to use it instead of a Picture quality above. Sound is added automatically.'}
                {isPlaylist && ` They are read from the first ${itemWords(media).one} in the playlist.`}
              </p>
              <div className="formats-scroll">
                <div className="formats" role="group" aria-label={isAudio ? 'Audio formats' : 'Video formats'}>
                  <div className="format-row format-head" aria-hidden="true">
                    <span />
                    <span>ID</span>
                    <span>Quality</span>
                    <span>Made with</span>
                    <span className="format-size">Size</span>
                  </div>
                  {rows.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className="format-row"
                      aria-pressed={choice.exact === f.id}
                      aria-label={`Format ${f.id}: ${f.quality}, ${f.made_with}${f.bytes !== null ? `, ${formatSize(f.bytes)}` : ''}`}
                      onClick={() => set({ exact: choice.exact === f.id ? null : f.id })}
                    >
                      <span className="format-dot" aria-hidden="true" />
                      <span className="format-id">{f.id}</span>
                      <span className="format-quality">{f.quality}</span>
                      <span className="format-made">{f.made_with}</span>
                      <span className="format-size">{f.bytes !== null ? formatSize(f.bytes) : '—'}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/** "Only part of it": a switch, then From and To times. Only for one video, not a playlist. */
function PartChooser({
  part,
  length,
  one,
  onPart,
}: {
  part: PartText | null
  length: number | null
  one: string
  onPart: (part: PartText | null) => void
}) {
  // Until something is typed, only the Download button says why it waits.
  const typed = part !== null && (part.from.trim() !== '' || part.to.trim() !== '')
  const problem = part && typed ? partRange(part, length).problem : null
  return (
    <div className="part-chooser">
      <div className="extra-row">
        <div className="extra-text">
          <div id="part-title" className="extra-title">
            Only part of it
          </div>
          <div id="part-sub" className="extra-sub">
            Save from one time to another, such as one song from a long live stream.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={part !== null}
          aria-labelledby="part-title"
          aria-describedby="part-sub"
          onClick={() => onPart(part ? null : { from: '', to: '' })}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      {part && (
        <>
          <div className="part-times">
            <label className="part-time">
              <span className="tag-label">From</span>
              <input
                className="field field-short"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0:00"
                value={part.from}
                aria-invalid={problem ? true : undefined}
                onChange={(event) => onPart({ ...part, from: event.target.value })}
              />
            </label>
            <label className="part-time">
              <span className="tag-label">To</span>
              <input
                className="field field-short"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder={length ? clock(length) : 'the end'}
                value={part.to}
                aria-invalid={problem ? true : undefined}
                onChange={(event) => onPart({ ...part, to: event.target.value })}
              />
            </label>
          </div>
          <p className="choice-note">
            Times such as 1:30 or 1:02:03{length ? `; the ${one} is ${clock(length)} long` : ''}. Leave From empty to start at the beginning, or
            To empty to go to the end. The part starts at the nearest key frame, so it can begin a moment early.
          </p>
          {problem && (
            <p className="field-problem" role="alert">
              {problem}
            </p>
          )}
        </>
      )}
    </div>
  )
}
