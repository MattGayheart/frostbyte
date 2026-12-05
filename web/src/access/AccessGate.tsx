import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { LOCKED_EVENT, getAccess, unlock } from '../api.ts'
import { DownloadMark } from '../components/icons.tsx'

const PIN_PATTERN = /^[0-9]{4,8}$/

/**
 * Shows FrostByte, or the PIN screen when this device must give the PIN first.
 *
 * FrostByte is shown straight away and the check runs alongside it: on the
 * computer itself, and on a phone with no PIN set, nothing changes. When any
 * request is refused for want of the PIN (after the PIN was changed, say),
 * the check runs again.
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const [locked, setLocked] = useState(false)

  const check = useCallback(async () => {
    const access = await getAccess()
    setLocked(access.pin_needed)
  }, [])

  useEffect(() => {
    void check()
    const recheck = () => void check()
    window.addEventListener(LOCKED_EVENT, recheck)
    return () => window.removeEventListener(LOCKED_EVENT, recheck)
  }, [check])

  if (locked) return <PinScreen onUnlocked={() => setLocked(false)} />
  return <>{children}</>
}

function PinScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [pin, setPin] = useState('')
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const typed = pin.trim()
    if (!PIN_PATTERN.test(typed)) {
      setProblem('The PIN is 4 to 8 digits.')
      return
    }
    setChecking(true)
    setProblem(null)
    try {
      await unlock(typed)
      onUnlocked()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not check the PIN. Try again.')
      setPin('')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="app">
      <div className="page pin-page">
        <main className="main">
          <form className="card pin-card" onSubmit={submit} noValidate aria-labelledby="pin-title">
            <span className="wordmark-badge pin-badge" aria-hidden="true">
              <DownloadMark />
            </span>
            <h1 id="pin-title" className="pin-title">
              Enter the PIN
            </h1>
            <p className="note">
              FrostByte on this network is protected with a PIN. You will find it in <strong>Settings</strong> on the
              computer running FrostByte. This phone remembers it afterwards.
            </p>
            <label className="panel-label" htmlFor="pin">
              PIN
            </label>
            <input
              id="pin"
              className="field pin-field"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              autoFocus
              value={pin}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'pin-problem' : undefined}
              onChange={(event) => {
                setPin(event.target.value.replace(/\D/g, ''))
                setProblem(null)
              }}
            />
            {problem && (
              <p id="pin-problem" className="field-problem" role="alert">
                {problem}
              </p>
            )}
            <button type="submit" className="button button-primary pin-button" disabled={checking}>
              {checking ? 'Checking…' : 'Open FrostByte'}
            </button>
          </form>
        </main>
      </div>
    </div>
  )
}
