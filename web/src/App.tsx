import { useState } from 'react'
import { Header } from './components/Header.tsx'
import { StatusCard } from './components/StatusCard.tsx'
import { SaveLocationsPanel } from './screens/SaveLocationsPanel.tsx'
import { SettingsPanel } from './screens/SettingsPanel.tsx'
import { SettingsScreen } from './screens/SettingsScreen.tsx'
import { failedCount } from './lookup/progress.ts'
import { useTheme } from './theme/theme.ts'
import { useDownloads } from './useDownloads.ts'
import { useHealth } from './useHealth.ts'

/**
 * The app shell: header and the panels it opens. Until both helper tools are
 * ready it shows the setup card; after that, the settings screen and the
 * Downloads list.
 */
export default function App() {
  const [theme, setTheme] = useTheme()
  const { health, error, checking, fetching, check, getTools } = useHealth()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [screen, setScreen] = useState<'settings' | 'names'>('settings')
  const savingTo = health ? health.saving_to : null
  const ready = !!health?.ready
  const { downloads, refresh, retry, remove } = useDownloads(ready)
  const failed = failedCount(downloads)

  function showDownloads() {
    // The Downloads list is on the settings screen.
    setScreen('settings')
    setTimeout(() => {
      const list = document.getElementById('downloads')
      if (!list) return
      list.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      list.focus({ preventScroll: true })
    }, 0)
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
        {settingsOpen && (
          <SettingsPanel
            theme={theme}
            onTheme={setTheme}
            health={health}
            onDone={() => setSettingsOpen(false)}
          />
        )}
        {saveOpen && <SaveLocationsPanel savingTo={savingTo} onDone={() => setSaveOpen(false)} />}
        <main className="main">
          {health?.ready ? (
            <SettingsScreen
              saveFolder={health.saving_to.folder}
              downloads={downloads}
              onRetry={retry}
              onRemove={remove}
              onStarted={refresh}
              screen={screen}
              onScreen={setScreen}
              onShowDownloads={showDownloads}
            />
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
