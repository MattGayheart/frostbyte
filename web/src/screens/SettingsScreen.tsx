import { useCallback, useEffect, useRef, useState } from 'react'
import { BAD_LINK, LookupFailed, NOT_ANSWERING, lookUp, lookUpDetails, type Found, type Job, type Problem } from '../api.ts'
import { fitChoice, type Choice } from '../lookup/choice.ts'
import type { Extras } from '../lookup/extras.ts'
import { prepare, type DetailsCache, type Naming } from '../lookup/plan.ts'
import { cleanLink, sizeScale } from '../lookup/words.ts'
import { needsDetails, type Edits } from '../naming/naming.ts'
import type { Memory } from '../useMemory.ts'
import { ChooseCard } from './ChooseCard.tsx'
import { DownloadsCard } from './DownloadsCard.tsx'
import { ExtrasCard } from './ExtrasCard.tsx'
import { FoundCard } from './FoundCard.tsx'
import { LinkCard } from './LinkCard.tsx'
import { NamesScreen } from './NamesScreen.tsx'
import { NamingCard } from './NamingCard.tsx'
import { PlaylistCard } from './PlaylistCard.tsx'
import { PresetCard } from './PresetCard.tsx'
import { SummaryBar, SummaryCard } from './SummaryCard.tsx'
import { useNarrow } from '../useNarrow.ts'

interface SettingsScreenProps {
  /** The setup in use, presets and save locations. */
  memory: Memory
  /** The folder files are saved in. */
  saveFolder: string
  /** Null until the server has answered. */
  downloads: Job[] | null
  onRetry: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  /** Called when videos were added to the queue. */
  onStarted: () => void
  /** Which screen shows: the settings, or "Check the names". */
  screen: 'settings' | 'names'
  onScreen: (screen: 'settings' | 'names') => void
  onShowDownloads: () => void
  onManagePresets: () => void
}

const sameChoice = (a: Omit<Choice, 'exact'>, b: Omit<Choice, 'exact'>) =>
  a.kind === b.kind && a.quality === b.quality && a.container === b.container && a.sound === b.sound

/** How many of a playlist's videos are read at once. */
const READ_AT_ONCE = 3
/** How many videos step 3's preview reads, when names need each video's details. */
const PREVIEW_READS = 4

/**
 * The settings flow: paste a link, see what was found, choose what to save,
 * the extras and the names, then check the names on the second screen and download.
 */
export function SettingsScreen({
  memory,
  saveFolder,
  downloads,
  onRetry,
  onRemove,
  onStarted,
  screen,
  onScreen,
  onShowDownloads,
  onManagePresets,
}: SettingsScreenProps) {
  const narrow = useNarrow()
  const [link, setLink] = useState('')
  const [looking, setLooking] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [picked, setPicked] = useState<boolean[]>([])
  // An exact format and names typed by hand belong to one download. Everything
  // else is the setup, which is remembered and can be saved as a preset.
  const [exact, setExact] = useState<string | null>(null)
  const [edits, setEdits] = useState<Edits>({})
  const { setup, updateSetup, holdSetup, reload } = memory
  // While a link is open, a setup saved in another window (or on the phone) must
  // not replace this one halfway: step 3 and the names screen would disagree.
  useEffect(() => {
    holdSetup(found !== null)
    return () => holdSetup(false)
  }, [found, holdSetup])
  const choice: Choice = { ...setup.choice, exact }
  const setChoice = (next: Choice) => {
    const { exact: nextExact, ...rest } = next
    setExact(nextExact)
    updateSetup((current) => ({ ...current, choice: rest }))
  }
  const extras = setup.extras
  const setExtras = (next: Extras) => updateSetup((current) => ({ ...current, extras: next }))
  const naming: Naming = { layout: setup.layout, cleanups: setup.cleanups, edits }
  const setNaming = (next: Naming) => {
    setEdits(next.edits)
    updateSetup((current) => ({ ...current, layout: next.layout, cleanups: next.cleanups }))
  }
  const [details, setDetails] = useState<DetailsCache>({})
  // Only the newest lookup may update the screen.
  const latest = useRef(0)

  // --- reading a playlist's videos one by one, a few at a time ---
  const requested = useRef(new Set<string>())
  const waiting = useRef<string[]>([])
  const running = useRef(0)
  const pump = useCallback(() => {
    while (running.current < READ_AT_ONCE && waiting.current.length) {
      const url = waiting.current.shift() as string
      running.current += 1
      lookUpDetails(url)
        .then((answer) => setDetails((cache) => ({ ...cache, [url]: { state: 'ready', details: answer } })))
        .catch((error: unknown) =>
          setDetails((cache) => ({
            ...cache,
            [url]: { state: 'failed', problem: error instanceof LookupFailed ? error.problem : NOT_ANSWERING },
          })),
        )
        .finally(() => {
          running.current -= 1
          pump()
        })
    }
  }, [])
  const want = useCallback(
    (urls: string[]) => {
      const fresh = urls.filter((url) => !requested.current.has(url))
      if (!fresh.length) return
      fresh.forEach((url) => requested.current.add(url))
      waiting.current.push(...fresh)
      setDetails((cache) => ({ ...cache, ...Object.fromEntries(fresh.map((url) => [url, { state: 'loading' as const }])) }))
      pump()
    },
    [pump],
  )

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
      // A new link starts from the setup saved last, wherever it was changed.
      const [answer] = await Promise.all([lookUp(url), reload()])
      if (ticket !== latest.current) return
      setFound(answer)
      setPicked(answer.entries.map((e) => e.available))
      setExact(null)
      // Keep the setup where the new link offers its choices. Where it does not
      // (no 1080p, say), the nearest choice is used and the preset shows as Custom.
      updateSetup((current) => {
        const { exact: _none, ...fitted } = fitChoice({ ...current.choice, exact: null }, answer.media)
        return sameChoice(fitted, current.choice) ? current : { ...current, choice: fitted }
      })
    } catch (error) {
      if (ticket !== latest.current) return
      setFound(null)
      setProblem(error instanceof LookupFailed ? error.problem : NOT_ANSWERING)
    } finally {
      if (ticket === latest.current) setLooking(false)
    }
  }

  const prepared = found ? prepare(found, picked, choice, extras, naming, details, setup.place) : null
  const pickedUrls = prepared ? prepared.videos.map((v) => v.video.url) : []
  const isPlaylist = found?.kind === 'playlist'

  // Step 3's preview reads the first few videos when names need their chapters or dates.
  const previewUrls = isPlaylist && needsDetails(naming.layout) ? pickedUrls.slice(0, PREVIEW_READS).join('\n') : ''
  useEffect(() => {
    if (previewUrls) want(previewUrls.split('\n'))
  }, [previewUrls, want])

  // The names screen reads every picked video, for its chapters, dates and tags.
  const allUrls = isPlaylist && screen === 'names' ? pickedUrls.join('\n') : ''
  useEffect(() => {
    if (allUrls) want(allUrls.split('\n'))
  }, [allUrls, want])

  if (screen === 'names' && found && prepared) {
    return (
      <NamesScreen
        memory={memory}
        prepared={prepared}
        naming={naming}
        onNaming={setNaming}
        saveFolder={saveFolder}
        details={details}
        onBack={() => onScreen('settings')}
        onShowDownloads={onShowDownloads}
        downloads={downloads}
        onStarted={onStarted}
      />
    )
  }

  const reading = previewUrls !== '' && previewUrls.split('\n').some((url) => details[url]?.state === 'loading')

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
          {found && prepared && (
            <div className="flow-main">
              <FoundCard found={found} />
              {found.kind === 'playlist' && found.entries.length > 0 && (
                <PlaylistCard entries={found.entries} picked={picked} onPicked={setPicked} />
              )}
              <PresetCard memory={memory} onManage={onManagePresets} />
              <ChooseCard
                key={found.url}
                media={found.media}
                isPlaylist={found.kind === 'playlist'}
                scale={sizeScale(found, picked)}
                choice={choice}
                onChoice={setChoice}
              />
              <ExtrasCard key={`extras-${found.url}`} found={found} choice={choice} extras={extras} onExtras={setExtras} />
              <NamingCard
                found={found}
                prepared={prepared}
                naming={naming}
                onNaming={setNaming}
                saveFolder={saveFolder}
                reading={reading}
              />
            </div>
          )}
          <aside className={found && !narrow ? 'flow-aside' : 'flow-aside flow-aside-alone'}>
            {found && prepared && !narrow && (
              <SummaryCard
                found={found}
                picked={picked}
                choice={choice}
                prepared={prepared}
                saveFolder={saveFolder}
                onNext={() => onScreen('names')}
              />
            )}
            {downloads && downloads.length > 0 && (
              <DownloadsCard downloads={downloads} onRetry={onRetry} onRemove={onRemove} />
            )}
          </aside>
        </div>
      )}
      {narrow && found && prepared && (
        <SummaryBar
          found={found}
          picked={picked}
          choice={choice}
          prepared={prepared}
          saveFolder={saveFolder}
          onNext={() => onScreen('names')}
        />
      )}
    </>
  )
}
