import { useCallback, useEffect, useRef, useState } from 'react'
import { BAD_LINK, LookupFailed, NOT_ANSWERING, lookUp, lookUpDetails, type Found, type Job, type Problem } from '../api.ts'
import { fitChoice, type Choice } from '../lookup/choice.ts'
import type { Extras } from '../lookup/extras.ts'
import { prepare, READ_AT_ONCE, slowReading, type DetailsCache, type Naming, type Reading } from '../lookup/plan.ts'
import { cleanLink, itemWords, sizeScale } from '../lookup/words.ts'
import { needsDetails, type Edits, type TagEdits } from '../naming/naming.ts'
import type { DownloadsState } from '../useDownloads.ts'
import type { Memory } from '../useMemory.ts'
import { ChooseCard } from './ChooseCard.tsx'
import { DownloadsCard } from './DownloadsCard.tsx'
import { ExtrasCard } from './ExtrasCard.tsx'
import { FoundCard } from './FoundCard.tsx'
import { LinkCard } from './LinkCard.tsx'
import { NamingCard } from './NamingCard.tsx'
import { PlaylistCard } from './PlaylistCard.tsx'
import { SummaryBar, SummaryCard, useDownload } from './SummaryCard.tsx'
import { WatchSetting } from './WatchSetting.tsx'
import { useFileChecks } from '../useFileChecks.ts'
import { useNarrow } from '../useNarrow.ts'

interface SettingsScreenProps {
  /** The setup in use and the save locations. */
  memory: Memory
  /** The computer files are saved on, when this page is open somewhere else, such as on a phone. */
  computer: string | null
  /** The folder files are saved in. */
  saveFolder: string
  /** Null until the server has answered. */
  downloads: Job[] | null
  onRetry: (id: string) => Promise<void>
  onRemove: (id: string) => Promise<void>
  onClearFinished: () => Promise<void>
  /** Pause all, and pausing and moving one download. */
  queue: Pick<DownloadsState, 'paused' | 'pauseAll' | 'hold' | 'move'>
  /** Open the file manager at a saved file. Only on the computer FrostByte runs on. */
  onShowFile?: (id: string) => Promise<void>
  /** Open a saved file in the computer's own app. Only on the computer FrostByte runs on. */
  onOpenFile?: (id: string) => Promise<void>
  /**
   * A link to put in the link box and look up, such as from Saved files' "Download again". A new key asks again.
   * With `watch`, it came from Add on the Watching page: it is set up to be watched, not downloaded.
   */
  asked?: Asked | null
  /** Called when videos were added to the queue. */
  onStarted: () => void
  onShowDownloads: () => void
  /** Open the Watching page. */
  onShowWatching: () => void
}

export interface Asked {
  link: string
  key: number
  /** From Add on the Watching page. `again`: it is already watched, and the person chose to watch it again. */
  watch?: { again: boolean }
}

const sameChoice = (a: Omit<Choice, 'exact'>, b: Omit<Choice, 'exact'>) =>
  a.kind === b.kind && a.quality === b.quality && a.container === b.container && a.sound === b.sound

/**
 * The settings flow: paste a link, see what was found, choose what to save,
 * the extras, the names and the details inside the files, then download from
 * "Ready to go".
 */
export function SettingsScreen({
  memory,
  computer,
  saveFolder,
  downloads,
  onRetry,
  onRemove,
  onClearFinished,
  queue,
  onShowFile,
  onOpenFile,
  onStarted,
  onShowDownloads,
  onShowWatching,
  asked = null,
}: SettingsScreenProps) {
  const narrow = useNarrow()
  const [link, setLink] = useState('')
  const [looking, setLooking] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  // Set while a link from Add on the Watching page is set up to be watched.
  const [adding, setAdding] = useState<{ again: boolean } | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  // Counts lookups, so looking up the same link again starts afresh.
  const [lookups, setLookups] = useState(0)
  const [picked, setPicked] = useState<boolean[]>([])
  // An exact format and names typed by hand belong to one download. Everything
  // else is the setup, which is remembered for next time.
  const [exact, setExact] = useState<string | null>(null)
  const [edits, setEdits] = useState<Edits>({})
  const [tags, setTags] = useState<TagEdits>({})
  const { setup, updateSetup, holdSetup, reload } = memory
  // While a link is open, a setup saved in another window (or on the phone) must
  // not replace this one halfway: the names would change under the user's hands.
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
  const naming: Naming = { layout: setup.layout, cleanups: setup.cleanups, edits, tags }
  const setNaming = (next: Naming) => {
    setEdits(next.edits)
    setTags(next.tags)
    updateSetup((current) => ({ ...current, layout: next.layout, cleanups: next.cleanups }))
  }
  const [details, setDetails] = useState<DetailsCache>({})
  // Only the newest lookup may update the screen.
  const latest = useRef(0)

  // --- reading a playlist's videos one by one, a few at a time, only while the names need them ---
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
  /** The videos to read now, first to last. Those still waiting that are no longer wanted are not read. */
  const want = useCallback(
    (urls: string[]) => {
      const wanted = new Set(urls)
      const dropped = waiting.current.filter((url) => !wanted.has(url))
      waiting.current = waiting.current.filter((url) => wanted.has(url))
      dropped.forEach((url) => requested.current.delete(url))
      const fresh = urls.filter((url) => !requested.current.has(url))
      fresh.forEach((url) => requested.current.add(url))
      waiting.current.push(...fresh)
      if (dropped.length || fresh.length) {
        setDetails((cache) => {
          const next = { ...cache }
          dropped.forEach((url) => delete next[url])
          fresh.forEach((url) => (next[url] = { state: 'loading' }))
          return next
        })
      }
      pump()
    },
    [pump],
  )

  async function run(typed = link) {
    const url = cleanLink(typed)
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
      setLookups((n) => n + 1)
      setPicked(answer.entries.map((e) => e.available))
      setExact(null)
      // Keep the setup where the new link offers its choices. Where it does not
      // (no 1080p, say), the nearest choice is used.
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

  // "Download again" from Saved files, or Add on the Watching page: the link goes in the box and is looked up.
  const askedKey = asked?.key ?? 0
  useEffect(() => {
    if (!asked) return
    setAdding(asked.watch ?? null)
    setLink(asked.link)
    void run(asked.link)
    // Only when a new link is asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedKey])

  const prepared = found ? prepare(found, picked, choice, extras, naming, details, setup.place) : null
  const pickedUrls = prepared ? prepared.videos.map((v) => v.video.url) : []
  const isPlaylist = found?.kind === 'playlist'

  // A playlist's list gives each video's title, channel and place, which is all
  // most names use. Only when the names use chapters, dates or years is each
  // video read, one by one, first to last: a channel can have thousands, and
  // every one is a lookup on the site.
  const namesNeedDetails = isPlaylist && prepared !== null && needsDetails(prepared.layout)
  const readUrls = namesNeedDetails ? pickedUrls.join(' ') : ''
  useEffect(() => {
    want(readUrls ? readUrls.split(' ') : [])
  }, [readUrls, want])
  const readDone = pickedUrls.filter((url) => details[url] && details[url].state !== 'loading').length
  const reading: Reading | null =
    namesNeedDetails && readDone < pickedUrls.length
      ? { done: readDone, of: pickedUrls.length, slow: slowReading(prepared.layout, pickedUrls.length, prepared.context.item) }
      : null

  const checks = useFileChecks(prepared?.plan ?? null, reading !== null, found?.url ?? '', found)
  const download = useDownload(prepared, checks, reading, downloads, saveFolder, onStarted, found ? `${lookups}` : '')
  const watch =
    found?.kind === 'playlist' && prepared ? (
      <WatchSetting
        found={found}
        choice={choice}
        prepared={prepared}
        cleanups={naming.cleanups}
        adding={adding}
        onWatching={() => setAdding(null)}
        onShowWatching={onShowWatching}
      />
    ) : null

  return (
    <>
      <LinkCard
        computer={computer}
        link={link}
        onLink={(value) => {
          setLink(value)
          setProblem(null)
        }}
        onLookUp={() => {
          setAdding(null)
          void run()
        }}
        looking={looking}
        problem={problem}
      />
      {(found || (downloads && downloads.length > 0)) && (
        <div className="flow">
          {found && prepared && (
            <div className="flow-main">
              {adding && !looking && <AddingNote isPlaylist={found.kind === 'playlist'} onCancel={() => setAdding(null)} />}
              <FoundCard found={found} />
              {found.kind === 'playlist' && found.entries.length > 0 && (
                <PlaylistCard entries={found.entries} picked={picked} onPicked={setPicked} item={itemWords(found.media)} />
              )}
              <ChooseCard
                key={found.url}
                media={found.media}
                isPlaylist={found.kind === 'playlist'}
                scale={sizeScale(found, picked)}
                choice={choice}
                onChoice={setChoice}
              />
              <ExtrasCard
                key={`extras-${found.url}`}
                found={found}
                choice={choice}
                split={prepared.layout.split}
                extras={extras}
                onExtras={setExtras}
              />
              <NamingCard
                found={found}
                prepared={prepared}
                naming={naming}
                onNaming={setNaming}
                saveFolder={saveFolder}
                details={details}
                reading={reading}
                extras={extras}
                onExtras={setExtras}
                cover={extras.cover && found.kind === 'video' ? found.thumbnail : null}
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
                download={download}
                checks={checks}
                onShowDownloads={onShowDownloads}
                watch={watch}
              />
            )}
            {downloads && downloads.length > 0 && (
              <DownloadsCard
                downloads={downloads}
                onRetry={onRetry}
                onRemove={onRemove}
                onClearFinished={onClearFinished}
                onShow={onShowFile}
                onOpen={onOpenFile}
                paused={queue.paused}
                onPauseAll={queue.pauseAll}
                onHold={queue.hold}
                onMove={queue.move}
              />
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
          download={download}
          checks={checks}
          onShowDownloads={onShowDownloads}
          watch={watch}
        />
      )}
    </>
  )
}

/** Above the steps while a link from Add on the Watching page is set up. */
function AddingNote({ isPlaylist, onCancel }: { isPlaylist: boolean; onCancel: () => void }) {
  return (
    <div className="card adding-note" role="group" aria-label="Adding a watch">
      {isPlaylist ? (
        <p className="note">
          <strong>Adding a watch.</strong> Choose what new videos are saved as in the steps below, then press Start watching in Ready
          to go. Nothing is downloaded now unless you press Download.
        </p>
      ) : (
        <p className="note tone-warn">
          <strong>This link is one video,</strong> not a channel or playlist, so there is nothing new to watch for. It can still be
          downloaded below.
        </p>
      )}
      <button type="button" className="link-button" onClick={onCancel}>
        {isPlaylist ? 'Cancel adding' : 'OK'}
      </button>
    </div>
  )
}
