import { useEffect, useState } from 'react'
import { openDownload, showDownload } from './api.ts'
import { AccessGate } from './access/AccessGate.tsx'
import { Header } from './components/Header.tsx'
import { StatusCard } from './components/StatusCard.tsx'
import { UpdateNotice } from './components/UpdateNotice.tsx'
import { SavedFiles } from './screens/SavedFiles.tsx'
import { Watching } from './screens/Watching.tsx'
import { SettingsPanel } from './screens/SettingsPanel.tsx'
import { SettingsScreen } from './screens/SettingsScreen.tsx'
import { failedCount } from './lookup/progress.ts'
import { sharedLink } from './lookup/shared.ts'
import { useDownloads } from './useDownloads.ts'
import { useBrowserNotifications } from './useBrowserNotifications.ts'
import { useHealth } from './useHealth.ts'
import { useMemory } from './useMemory.ts'

/**
 * The app shell: header and the panels it opens. Until all three helper tools
 * are ready it shows the setup card; after that, the settings screen and the
 * Downloads list. What is remembered (the setup, save locations and
 * the theme) comes from the computer running FrostByte.
 */
export default function App() {
  return (
    <AccessGate>
      <Main />
    </AccessGate>
  )
}

function Main() {
  const memory = useMemory()
  const { health, error, checking, fetching, check, refresh: refreshHealth, getTools, update } = useHealth()
  // Settings, Saved files and Watching open at the top, one at a time.
  const [panel, setPanel] = useState<'settings' | 'saved' | 'watching' | null>(null)
  // A link for the link box, looked up straight away: one shared from a phone
  // (see lookup/shared.ts), or from Saved files' "Download again".
  const [asked, setAsked] = useState<{ link: string; key: number } | null>(() => {
    const link = sharedLink(window.location.search)
    return link ? { link, key: 1 } : null
  })
  useEffect(() => {
    // The shared link is in the link box now: a reload must not look it up again.
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname)
  }, [])
  const ready = !!health?.ready
  useBrowserNotifications(!!health?.here)
  const { downloads, refresh, retry, remove, clearFinished, ...queue } = useDownloads(ready)
  const failed = failedCount(downloads)
  const savedCount = (downloads ?? []).filter((d) => d.state === 'done').length

  // The place in use, as this page knows it; the server's answer until then.
  const place = memory.places.find((p) => p.id === memory.setup.place)
  const savingTo = place
    ? { computer: health?.saving_to.computer ?? 'this computer', folder: place.path }
    : health
      ? health.saving_to
      : null

  function scrollTo(id: string) {
    setTimeout(() => {
      const target = document.getElementById(id)
      if (!target) return
      target.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      target.focus({ preventScroll: true })
    }, 0)
  }

  async function showFile(id: string) {
    await showDownload(id)
  }

  async function openFile(id: string) {
    await openDownload(id)
  }

  function showDownloads() {
    scrollTo('downloads')
  }

  function showWatching() {
    setPanel('watching')
    scrollTo('watching-panel')
  }

  function downloadAgain(link: string) {
    setPanel(null)
    setAsked((old) => ({ link, key: (old?.key ?? 0) + 1 }))
    scrollTo('link-title')
  }

  return (
    <div className="app">
      <div className="page">
        <Header
          settingsOpen={panel === 'settings'}
          onToggleSettings={() => setPanel(panel === 'settings' ? null : 'settings')}
          savedOpen={panel === 'saved'}
          onToggleSaved={() => setPanel(panel === 'saved' ? null : 'saved')}
          watchingOpen={panel === 'watching'}
          onToggleWatching={() => setPanel(panel === 'watching' ? null : 'watching')}
          failed={ready ? failed : 0}
          onShowDownloads={showDownloads}
        />
        {health && <UpdateNotice health={health} onChanged={refreshHealth} />}
        {panel === 'settings' && (
          <SettingsPanel
            memory={memory}
            health={health}
            onUpdate={update}
            onHealthChanged={refreshHealth}
            onDone={() => setPanel(null)}
          />
        )}
        {panel === 'saved' && (
          <SavedFiles
            here={health?.here ?? false}
            onDownloadAgain={downloadAgain}
            onDone={() => setPanel(null)}
            refresh={savedCount}
          />
        )}
        {panel === 'watching' && (
          <Watching
            places={memory.places}
            setup={memory.setup}
            canAdd={ready}
            onDone={() => setPanel(null)}
            onShowDownloads={showDownloads}
          />
        )}
        <main className="main">
          {health?.ready ? (
            memory.loaded && (
              <SettingsScreen
                memory={memory}
                saveFolder={savingTo?.folder ?? health.saving_to.folder}
                computer={health.here ? null : health.saving_to.computer}
                downloads={downloads}
                onRetry={retry}
                onRemove={remove}
                onClearFinished={clearFinished}
                queue={queue}
                onShowFile={health.here ? showFile : undefined}
                onOpenFile={health.here ? openFile : undefined}
                onStarted={refresh}
                onShowDownloads={showDownloads}
                onShowWatching={showWatching}
                asked={asked}
              />
            )
          ) : (
            <StatusCard
              health={health}
              error={error}
              checking={checking}
              fetching={fetching}
              onGetTools={getTools}
              onCheck={check}
            />
          )}
        </main>
      </div>
    </div>
  )
}
