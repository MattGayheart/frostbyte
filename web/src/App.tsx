import { useState } from 'react'
import { Header } from './components/Header.tsx'
import { StatusCard } from './components/StatusCard.tsx'
import { SaveLocationsPanel } from './screens/SaveLocationsPanel.tsx'
import { SettingsPanel } from './screens/SettingsPanel.tsx'
import { useTheme } from './theme/theme.ts'
import { useHealth } from './useHealth.ts'

/** The app shell: header, the panels it opens, and the first-run status card. */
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
          <SettingsPanel theme={theme} onTheme={setTheme} onDone={() => setSettingsOpen(false)} />
        )}
        {saveOpen && <SaveLocationsPanel savingTo={savingTo} onDone={() => setSaveOpen(false)} />}
        <main>
          <StatusCard
            health={health}
            error={error}
            checking={checking}
            fetching={fetching}
            onGetTools={getTools}
            onCheck={check}
          />
        </main>
      </div>
    </div>
  )
}
