import type { PlaylistEntry } from '../api.ts'
import { formatClock, type ItemWords } from '../lookup/words.ts'

interface PlaylistCardProps {
  entries: PlaylistEntry[]
  picked: boolean[]
  onPicked: (picked: boolean[]) => void
  /** "videos", or "tracks" for a link with sound only. */
  item: ItemWords
}

/** "Which videos?" (or tracks): a checklist of a playlist's videos, with Pick all and Clear all. */
export function PlaylistCard({ entries, picked, onPicked, item }: PlaylistCardProps) {
  const available = entries.map((e) => e.available)
  const count = picked.filter((on, i) => on && available[i]).length
  const pickable = available.filter(Boolean).length
  const allPicked = count === pickable
  const width = String(entries.length).length < 2 ? 2 : String(entries.length).length

  return (
    <section className="card" aria-labelledby="which-title">
      <div className="panel-head">
        <h2 id="which-title" className="which-title">
          Which {item.many}?{' '}
          <span className="which-count">
            {count} of {pickable} picked
          </span>
        </h2>
        <button
          type="button"
          className="pill-button"
          onClick={() => onPicked(available.map((ok) => ok && !allPicked))}
        >
          {allPicked ? 'Clear all' : 'Pick all'}
        </button>
      </div>
      <ul className="picklist">
        {entries.map((entry, i) => (
          <li key={entry.index}>
            <label className={entry.available ? 'pick' : 'pick pick-off'}>
              <input
                type="checkbox"
                checked={picked[i] && entry.available}
                disabled={!entry.available}
                onChange={() => onPicked(picked.map((on, j) => (j === i ? !on : on)))}
              />
              <span className="pick-n">{String(entry.index).padStart(width, '0')}</span>
              <span className="pick-title">{entry.title}</span>
              <span className="pick-side">
                {entry.available ? (entry.duration !== null ? formatClock(entry.duration) : '') : 'Not available'}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  )
}
