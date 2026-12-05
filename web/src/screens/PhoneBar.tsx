import { useEffect, useId, useState, type ReactNode } from 'react'
import { BackIcon } from '../components/icons.tsx'

interface PhoneBarProps {
  /** What the preview shows, such as "Your first file". */
  label: string
  /** Shown on the right of the label, such as "12 songs" or "3 changed". */
  count: string
  folder: string
  file: string
  folderChanged?: boolean
  fileChanged?: boolean
  /** The sheet that slides up from the bar. */
  sheetTitle: string
  sheetButton: string
  sheetAction?: { label: string; onClick: () => void }
  children: ReactNode
  onBack?: () => void
  primary: { label: string; onClick: () => void; disabled?: boolean }
  /** A line under the buttons, such as download progress. */
  status?: ReactNode
}

/**
 * On a phone: a bar pinned to the bottom of the screen, so the name being
 * built is always in view and the next step is under the thumb. "See
 * details" slides up a sheet with the rest.
 */
export function PhoneBar({
  label,
  count,
  folder,
  file,
  folderChanged = false,
  fileChanged = false,
  sheetTitle,
  sheetButton,
  sheetAction,
  children,
  onBack,
  primary,
  status,
}: PhoneBarProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const sheetId = `${id}-sheet`
  const titleId = `${id}-title`

  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  return (
    <div className={open ? 'phone-bar phone-bar-open' : 'phone-bar'}>
      {open ? (
        <section id={sheetId} className="phone-sheet" aria-labelledby={titleId}>
          <div className="phone-sheet-head">
            <h2 id={titleId} className="phone-sheet-title">
              {sheetTitle}
            </h2>
            {sheetAction && (
              <button type="button" className="link-button link-button-muted" onClick={sheetAction.onClick}>
                {sheetAction.label}
              </button>
            )}
          </div>
          {children}
        </section>
      ) : (
        <div className="phone-bar-preview" aria-label={label} role="group">
          <div className="phone-bar-label">
            <span>{label}</span>
            <span className="phone-bar-count">{count}</span>
          </div>
          <div className={folderChanged ? 'phone-bar-folder tone-ok' : 'phone-bar-folder'}>{folder}</div>
          <div className={fileChanged ? 'phone-bar-file tone-ok' : 'phone-bar-file'}>{file}</div>
        </div>
      )}
      <div className="phone-bar-buttons">
        {onBack && (
          <button type="button" className="phone-bar-back" aria-label="Back to settings" onClick={onBack}>
            <BackIcon size={18} />
          </button>
        )}
        <button
          type="button"
          className="phone-bar-sheet"
          aria-expanded={open}
          aria-controls={open ? sheetId : undefined}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Hide' : sheetButton}
        </button>
        <button type="button" className="phone-bar-primary" disabled={primary.disabled} onClick={primary.onClick}>
          {primary.label}
        </button>
      </div>
      {status}
    </div>
  )
}

/** The last part of a folder path, such as "Downloads" for C:\Users\me\Downloads. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}
