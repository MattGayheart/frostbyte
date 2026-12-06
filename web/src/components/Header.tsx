import { DownloadMark, EyeIcon, FolderIcon, SlidersIcon, WarningIcon } from './icons.tsx'

interface HeaderProps {
  settingsOpen: boolean
  onToggleSettings: () => void
  savedOpen: boolean
  onToggleSaved: () => void
  watchingOpen: boolean
  onToggleWatching: () => void
  /** How many downloads failed. Shows an alert that jumps to the Downloads list. */
  failed?: number
  onShowDownloads?: () => void
}

/**
 * Always on screen: the name, Watching, Saved files, the Settings button
 * (where files are saved is chosen there) and any failed downloads.
 */
export function Header({
  settingsOpen,
  onToggleSettings,
  savedOpen,
  onToggleSaved,
  watchingOpen,
  onToggleWatching,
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
        <div className="header-buttons">
          <button
            type="button"
            className="header-button"
            onClick={onToggleWatching}
            aria-expanded={watchingOpen}
            aria-label="Watching"
          >
            <EyeIcon />
            <span className="header-button-words">Watching</span>
          </button>
          <button
            type="button"
            className="header-button"
            onClick={onToggleSaved}
            aria-expanded={savedOpen}
            aria-label="Saved files"
          >
            <FolderIcon />
            <span className="header-button-words">Saved files</span>
          </button>
          <button
            type="button"
            className="header-button"
            onClick={onToggleSettings}
            aria-expanded={settingsOpen}
            aria-label="Settings"
          >
            <SlidersIcon />
            <span className="header-button-word-last">Settings</span>
          </button>
        </div>
      </div>
      <div className="header-side">
        {failed > 0 && (
          <button type="button" className="header-button failed-pill" onClick={onShowDownloads}>
            <WarningIcon className="alert-icon" size={18} />
            {failed === 1 ? '1 download failed' : `${failed} downloads failed`}
          </button>
        )}
      </div>
    </header>
  )
}
