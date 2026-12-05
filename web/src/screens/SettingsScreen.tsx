import { useRef, useState } from 'react'
import { BAD_LINK, LookupFailed, NOT_ANSWERING, lookUp, type Found, type Job, type Problem } from '../api.ts'
import { DEFAULT_CHOICE, fitChoice, type Choice } from '../lookup/choice.ts'
import { DEFAULT_EXTRAS, type Extras } from '../lookup/extras.ts'
import { buildPlan } from '../lookup/plan.ts'
import { cleanLink, sizeScale } from '../lookup/words.ts'
import { ChooseCard } from './ChooseCard.tsx'
import { DownloadsCard } from './DownloadsCard.tsx'
import { ExtrasCard } from './ExtrasCard.tsx'
import { FoundCard } from './FoundCard.tsx'
import { LinkCard } from './LinkCard.tsx'
import { PlaylistCard } from './PlaylistCard.tsx'
import { SummaryCard } from './SummaryCard.tsx'

interface SettingsScreenProps {
  /** The folder files are saved in. */
  saveFolder: string
  /** Null until the server has answered. */
  downloads: Job[] | null
  onRetry: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  /** Called when videos were added to the queue. */
  onStarted: () => void
}

/**
 * The settings screen: paste a link, see what was found, choose what to save
 * and the extras, then download. Step 3, splitting and naming, joins it in a later stage.
 */
export function SettingsScreen({ saveFolder, downloads, onRetry, onRemove, onStarted }: SettingsScreenProps) {
  const [link, setLink] = useState('')
  const [looking, setLooking] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [picked, setPicked] = useState<boolean[]>([])
  const [choice, setChoice] = useState<Choice>(DEFAULT_CHOICE)
  const [extras, setExtras] = useState<Extras>(DEFAULT_EXTRAS)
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
      // Subtitle languages belong to one link. The switches themselves are kept.
      setExtras((current) => ({ ...current, subtitleLanguages: null }))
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
      {(found || (downloads && downloads.length > 0)) && (
        <div className="flow">
          {found && (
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
              <ExtrasCard key={`extras-${found.url}`} found={found} choice={choice} extras={extras} onExtras={setExtras} />
            </div>
          )}
          <aside className={found ? 'flow-aside' : 'flow-aside flow-aside-alone'}>
            {found && (
              <SummaryCard
                found={found}
                picked={picked}
                choice={choice}
                plan={buildPlan(found, picked, choice, extras)}
                saveFolder={saveFolder}
                onStarted={onStarted}
              />
            )}
            {downloads && downloads.length > 0 && (
              <DownloadsCard downloads={downloads} onRetry={onRetry} onRemove={onRemove} />
            )}
          </aside>
        </div>
      )}
    </>
  )
}
