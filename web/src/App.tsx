import { useState } from 'react'
import { AccessGate } from './access/AccessGate.tsx'
import { Header } from './components/Header.tsx'
import { StatusCard } from './components/StatusCard.tsx'
import { SaveLocationsPanel } from './screens/SaveLocationsPanel.tsx'
import { SettingsPanel } from './screens/SettingsPanel.tsx'
import { SettingsScreen } from './screens/SettingsScreen.tsx'
import { failedCount } from './lookup/progress.ts'
import { useDownloads } from './useDownloads.ts'
import { useHealth } from './useHealth.ts'
import { useMemory } from './useMemory.ts'

/**
 * The app shell: header and the panels it opens. Until both helper tools are
 * ready it shows the setup card; after that, the settings screen and the
 * Downloads list. What is remembered (the setup, presets, save locations and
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
  const { health, error, checking, fetching, check, getTools, update } = useHealth()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [screen, setScreen] = useState<'settings' | 'names'>('settings')
  const ready = !!health?.ready
  const { downloads, refresh, retry, remove } = useDownloads(ready)
  const failed = failedCount(downloads)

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

  function showDownloads() {
    // The Downloads list is on the settings screen.
    setScreen('settings')
    scrollTo('downloads')
  }

  function managePresets() {
    setSettingsOpen(true)
    scrollTo('settings-panel')
  }

  return (
    <div className="app">
      <div className="page">
        <Header
          settingsOpen={settingsOpen}
          onToggleSettings={() => setSettingsOpen(!settingsOpen)}
          saveOpen={saveOpen}
          onToggleSave={() => setSaveOpen(!saveOpen)}
          savingTo={savingTo}
          failed={ready ? failed : 0}
          onShowDownloads={showDownloads}
        />
        {settingsOpen && <SettingsPanel memory={memory} health={health} onUpdate={update} onDone={() => setSettingsOpen(false)} />}
        {saveOpen && (
          <SaveLocationsPanel
            memory={memory}
            computer={health ? health.saving_to.computer : null}
            onDone={() => setSaveOpen(false)}
          />
        )}
        <main className="main">
          {health?.ready ? (
            memory.loaded && (
              <SettingsScreen
                memory={memory}
                saveFolder={savingTo?.folder ?? health.saving_to.folder}
                downloads={downloads}
                onRetry={retry}
                onRemove={remove}
                onStarted={refresh}
                screen={screen}
                onScreen={setScreen}
                onShowDownloads={showDownloads}
                onManagePresets={managePresets}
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
