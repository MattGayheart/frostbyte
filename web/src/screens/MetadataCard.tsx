import { useState } from 'react'
import type { Extras } from '../lookup/extras.ts'
import { EXTRA_WORDS } from '../lookup/extras.ts'
import type { DetailsCache, Naming, Prepared } from '../lookup/plan.ts'
import { fileCount } from '../lookup/plan.ts'
import type { Detail, PlannedFile } from '../naming/naming.ts'

interface MetadataCardProps {
  prepared: Prepared
  naming: Naming
  onNaming: (naming: Naming) => void
  extras: Extras
  onExtras: (extras: Extras) => void
  details: DetailsCache
  /** The picture saved as cover art, shown in the player preview. Null when none is saved. */
  cover?: string | null
}

/** How many videos show here before "Show all", as in step 3's list of files. */
export const SHOWN_VIDEOS = 7

/**
 * Step 4, "Details inside the file (metadata)": the title, artist, album and
 * year a player shows. They follow the names from step 3 until something else
 * is typed here, which changes only what the player shows, never a file name.
 */
export function MetadataCard({ prepared, naming, onNaming, extras, onExtras, details, cover = null }: MetadataCardProps) {
  const { context, layout, videos, files } = prepared
  const on = extras.details
  const [openVideos, setOpenVideos] = useState<Record<string, boolean>>({})
  const [showAll, setShowAll] = useState(false)
  const [brokenCover, setBrokenCover] = useState<string | null>(null)
  const art = cover && cover !== brokenCover ? cover : null
  const [focus, setFocus] = useState<{ url: string; chapter: number | null } | null>(null)
  const words = EXTRA_WORDS.details

  const type = (d: Detail, value: string) => {
    const tags = { ...naming.tags }
    // Typing the name's own value joins the detail back to the name.
    if (value === d.follows) delete tags[d.key]
    else tags[d.key] = value
    onNaming({ ...naming, tags })
  }
  const relink = (d: Detail) => {
    const tags = { ...naming.tags }
    delete tags[d.key]
    onNaming({ ...naming, tags })
  }

  /** `more` is read out after the label, such as "of track 2", where the number already shows beside it. */
  const field = (d: Detail, label: string, file: PlannedFile, short = false, more = '') => (
    <div className={short ? 'tag-field tag-field-short' : 'tag-field'}>
      <label className="tag-label" htmlFor={`tag-${d.key}`}>
        {label}
      </label>
      <input
        id={`tag-${d.key}`}
        aria-label={more ? `${label} ${more}` : undefined}
        className={d.typed ? 'field overridden' : 'field'}
        type="text"
        value={d.value}
        onChange={(e) => type(d, e.target.value)}
        onFocus={() => setFocus({ url: file.video.url, chapter: file.chapter })}
      />
      {d.typed ? (
        <span className="link-state link-state-off">
          Only inside the file. The name says "{d.follows}".{' '}
          <button type="button" className="link-button" onClick={() => relink(d)}>
            Use the name
          </button>
        </span>
      ) : (
        <span className="link-state">Same as the name</span>
      )}
    </div>
  )

  const player =
    (focus && files.find((f) => f.video.url === focus.url && f.chapter === focus.chapter)) || files[0] || null
  const extension = context.extension ? `.${context.extension}` : ''
  // The videos with files to save: the ones left unpicked have none.
  const picked = videos.filter((v) => files.some((f) => f.video.url === v.video.url))

  return (
    <section className="card metadata" aria-labelledby="step4-title">
      <div className="extra-row">
        <div className="step-head">
          <span className="step-number" aria-hidden="true">
            4
          </span>
          <h2 id="step4-title" className="panel-title">
            {words.title}
          </h2>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={on}
          aria-labelledby="step4-title"
          onClick={() => onExtras({ ...extras, details: !on })}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>
      <p className="panel-intro">
        The title, artist{layout.split ? ', album, track number' : ''} and year your {context.kind === 'audio' ? 'music' : 'video'} player
        shows. Optional.
      </p>

      {!on ? (
        <p className="note">Off: only the folder and file names are saved. Your player will show the file name and little else.</p>
      ) : files.length === 0 ? (
        <p className="note">Pick at least one {context.item.one} to see the details.</p>
      ) : (
        <>
          <p className="note">
            Filled in from your names in step 3. Change one here and only what your player shows changes. The file name stays as it
            is.
          </p>
          {(showAll ? picked : picked.slice(0, SHOWN_VIDEOS)).map((v, i) => {
            const url = v.video.url
            const own = files.filter((f) => f.video.url === url)
            const open = openVideos[url] ?? i === 0
            const split = own[0].chapter !== null
            const first = own[0].details
            const entry = details[url]
            return (
              <div key={url} className="details-video">
                <button
                  type="button"
                  className="details-video-head"
                  aria-expanded={open}
                  onClick={() => setOpenVideos({ ...openVideos, [url]: !open })}
                >
                  <span className="details-video-title">
                    {v.title.value}{' '}
                    <span className="note">· {fileCount(own.length, context.kind, split)}</span>
                  </span>
                  <span className="video-card-toggle">{open ? 'Close' : 'Open'}</span>
                </button>
                {open && entry?.state === 'loading' && <p className="note">Reading this {context.item.one}…</p>}
                {open && !split && (
                  <div className="name-fields">
                    {field(first.title, 'Title', own[0])}
                    {field(first.artist, 'Artist', own[0])}
                    {field(first.year, 'Year', own[0], true)}
                  </div>
                )}
                {open && split && first.album && (
                  <>
                    <p className="note">The same for every {context.kind === 'audio' ? 'song' : 'chapter'}:</p>
                    <div className="name-fields">
                      {field(first.artist, 'Artist', own[0])}
                      {field(first.album, 'Album', own[0])}
                      {field(first.year, 'Year', own[0], true)}
                    </div>
                    <div className="tag-songs" role="group" aria-label={`Titles in ${v.title.value}`}>
                      {own.map((f) => (
                        <div key={f.chapter} className="tag-song">
                          <span className="tag-song-number">
                            Track {f.details.track} of {f.details.tracks}
                          </span>
                          {field(f.details.title, 'Title', f, false, `of track ${f.details.track}`)}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )
          })}
          {picked.length > SHOWN_VIDEOS && (
            <div className="details-more">
              <button
                type="button"
                className="link-button"
                aria-expanded={showAll}
                onClick={() => {
                  setShowAll(!showAll)
                  // Back to the top of the list, not left far below it.
                  if (showAll) document.getElementById('step4-title')?.scrollIntoView?.({ block: 'nearest' })
                }}
              >
                {showAll ? 'Show fewer' : `Show all ${picked.length} ${context.item.many}`}
              </button>
            </div>
          )}
          {player && (
            <div>
              <h3 className="panel-label">What your player will show</h3>
              <div className="player" aria-label="What your player will show" role="group">
                <div className="player-art" aria-hidden="true">
                  {art && <img src={art} alt="" referrerPolicy="no-referrer" onError={() => setBrokenCover(art)} />}
                </div>
                <div className="player-text">
                  <span className="player-title">{player.details.title.value}</span>
                  <span className="player-sub">
                    {[player.details.artist.value, player.details.album?.value].filter(Boolean).join(' · ')}
                  </span>
                  <span className="player-sub">
                    {[player.details.track ? `Track ${player.details.track} of ${player.details.tracks}` : '', player.details.year.value]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              </div>
              <p className="note player-note">
                File: {player.name}
                {extension}
              </p>
            </div>
          )}
        </>
      )}
    </section>
  )
}
