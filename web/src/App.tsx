import { useState } from 'react'
import { Header } from './components/Header.tsx'
import { StatusCard } from './components/StatusCard.tsx'
import { SaveLocationsPanel } from './screens/SaveLocationsPanel.tsx'
import { SettingsPanel } from './screens/SettingsPanel.tsx'
import { SettingsScreen } from './screens/SettingsScreen.tsx'
import { useTheme } from './theme/theme.ts'
import { useHealth } from './useHealth.ts'

/**
 * The app shell: header and the panels it opens. Until both helper tools are
 * ready it shows the setup card; after that, the settings screen.
 */
export default function App() {
  const [theme, setTheme] = useTheme()
  const { health, error, checking, fetching, check, getTools } = useHealth()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const savingTo = health ? health.saving_to : null

  return (
    <div className="app">
      <div className="page">
        <Header
          settingsOpen={settingsOpen}
          onToggleSettings={() => setSettingsOpen(!settingsOpen)}
          saveOpen={saveOpen}
          onToggleSave={() => setSaveOpen(!saveOpen)}
          savingTo={savingTo}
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
            <SettingsScreen />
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
