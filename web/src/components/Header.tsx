import { DownloadMark, SlidersIcon, WarningIcon } from './icons.tsx'

interface HeaderProps {
  settingsOpen: boolean
  onToggleSettings: () => void
  saveOpen: boolean
  onToggleSave: () => void
  /** Where files are saved. Unknown until the server has answered. */
  savingTo: { computer: string; folder: string } | null
  /** How many downloads failed. Shows an alert that jumps to the Downloads list. */
  failed?: number
  onShowDownloads?: () => void
}

/**
 * Always on screen: the name, the Settings button, any failed downloads, and
 * where files are being saved.
 */
export function Header({
  settingsOpen,
  onToggleSettings,
  saveOpen,
  onToggleSave,
  savingTo,
  failed = 0,
  onShowDownloads,
}: HeaderProps) {
  return (
    <header className="header">
      <div className="header-main">
        <div className="wordmark">
          <span className="wordmark-badge" aria-hidden="true">
            <DownloadMark />
          </span>
          <span className="wordmark-name">FrostByte</span>
        </div>
        <button
          type="button"
          className="header-button"
          onClick={onToggleSettings}
          aria-expanded={settingsOpen}
          aria-label="Settings"
        >
          <SlidersIcon />
          Settings
        </button>
      </div>
      <div className="header-side">
        {failed > 0 && (
          <button type="button" className="header-button failed-pill" onClick={onShowDownloads}>
            <WarningIcon className="alert-icon" size={18} />
            {failed === 1 ? '1 download failed' : `${failed} downloads failed`}
          </button>
        )}
        <button type="button" className="header-button save-pill" onClick={onToggleSave} aria-expanded={saveOpen}>
          <span className="save-pill-dot" aria-hidden="true" />
          <span>
            Saving to <strong>{savingTo ? savingTo.computer : 'this computer'}</strong>
          </span>
          {savingTo && <span className="save-pill-path">{savingTo.folder}</span>}
          <span className="save-pill-change">Change</span>
        </button>
      </div>
    </header>
  )
}
