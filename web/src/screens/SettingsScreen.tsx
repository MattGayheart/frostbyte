import { useRef, useState } from 'react'
import { BAD_LINK, LookupFailed, NOT_ANSWERING, lookUp, type Found, type Problem } from '../api.ts'
import { DEFAULT_CHOICE, fitChoice, type Choice } from '../lookup/choice.ts'
import { cleanLink, sizeScale } from '../lookup/words.ts'
import { ChooseCard } from './ChooseCard.tsx'
import { FoundCard } from './FoundCard.tsx'
import { LinkCard } from './LinkCard.tsx'
import { PlaylistCard } from './PlaylistCard.tsx'

/**
 * The settings screen: paste a link, see what was found, and choose what to save.
 * Steps 2 and 3 and the summary join it in later stages.
 */
export function SettingsScreen() {
  const [link, setLink] = useState('')
  const [looking, setLooking] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [picked, setPicked] = useState<boolean[]>([])
  const [choice, setChoice] = useState<Choice>(DEFAULT_CHOICE)
  // Only the newest lookup may update the screen.
  const latest = useRef(0)

  async function run() {
    const url = cleanLink(link)
    if (!url) {
      setProblem(BAD_LINK)
      return
    }
    const ticket = ++latest.current
    setLooking(true)
    setProblem(null)
    try {
      const answer = await lookUp(url)
      if (ticket !== latest.current) return
      setFound(answer)
      setPicked(answer.entries.map((e) => e.available))
      setChoice((current) => fitChoice(current, answer.media))
    } catch (error) {
      if (ticket !== latest.current) return
      setFound(null)
      setProblem(error instanceof LookupFailed ? error.problem : NOT_ANSWERING)
    } finally {
      if (ticket === latest.current) setLooking(false)
    }
  }

  return (
    <>
      <LinkCard
        link={link}
        onLink={(value) => {
          setLink(value)
          setProblem(null)
        }}
        onLookUp={() => void run()}
        looking={looking}
        problem={problem}
      />
      {found && (
        <div className="flow">
          <div className="flow-main">
            <FoundCard found={found} />
            {found.kind === 'playlist' && found.entries.length > 0 && (
              <PlaylistCard entries={found.entries} picked={picked} onPicked={setPicked} />
            )}
            <ChooseCard
              key={found.url}
              media={found.media}
              isPlaylist={found.kind === 'playlist'}
              scale={sizeScale(found, picked)}
              choice={choice}
              onChoice={setChoice}
            />
          </div>
        </div>
      )}
    </>
  )
}
