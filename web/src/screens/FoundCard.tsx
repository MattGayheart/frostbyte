import { useState } from 'react'
import type { Found } from '../api.ts'
import { facts, itemWords } from '../lookup/words.ts'

/** What the lookup found: thumbnail, title, channel and short facts. */
export function FoundCard({ found }: { found: Found }) {
  const [broken, setBroken] = useState<string | null>(null)
  const showImage = found.thumbnail && broken !== found.thumbnail

  return (
    <section className="card found" aria-labelledby="found-title">
      <div className="found-thumb">
        {showImage ? (
          <img
            src={found.thumbnail ?? undefined}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBroken(found.thumbnail)}
          />
        ) : (
          <div className="found-thumb-empty" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
            No picture
          </div>
        )}
      </div>
      <div className="found-text">
        <div className="eyebrow tone-ok">{found.kind === 'playlist' ? 'Found a playlist' : `Found a ${itemWords(found.media).one}`}</div>
        <h2 id="found-title" className="found-title">
          {found.title}
        </h2>
        {found.channel && <div className="found-channel">{found.channel}</div>}
        <ul className="chips" aria-label="Facts">
          {facts(found).map((fact) => (
            <li key={fact} className="chip">
              {fact}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
