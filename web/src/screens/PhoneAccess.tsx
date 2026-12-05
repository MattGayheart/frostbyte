import { useEffect, useState, type FormEvent } from 'react'
import { changeNetwork, getNetwork, qrCodeFor, type NetworkState } from '../api.ts'

const PIN_PATTERN = /^[0-9]{4,8}$/

const KIND_WORDS = {
  home: 'On your Wi-Fi',
  tailscale: 'Through Tailscale, from anywhere',
}

/**
 * "Phones and tablets" in the Settings panel: the switch that lets other
 * devices in, the address and QR code to open on a phone, and the PIN.
 * Only the computer running FrostByte can change these; a phone sees them
 * read-only, with how to add FrostByte to its home screen.
 */
export function PhoneAccess() {
  const [state, setState] = useState<NetworkState | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(0)

  useEffect(() => {
    let alive = true
    getNetwork()
      .then((answer) => alive && setState(answer))
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function change(what: { allowed?: boolean; pin?: string | null }): Promise<boolean> {
    setBusy(true)
    setProblem(null)
    try {
      setState(await changeNetwork(what))
      return true
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!state) {
    return (
      <>
        <h3 className="panel-label">Phones and tablets</h3>
        {problem ? (
          <p className="field-problem" role="alert">
            {problem}
          </p>
        ) : (
          <p className="note">Loading…</p>
        )}
      </>
    )
  }

  const address = state.addresses[Math.min(shown, state.addresses.length - 1)]

  return (
    <section className="phones" aria-labelledby="phones-title">
      <h3 id="phones-title" className="panel-label">
        Phones and tablets
      </h3>
      <div className="extra-row">
        <div className="extra-text">
          <div id="allow-phones" className="extra-title">
            Allow phones on my network
          </div>
          <div id="allow-phones-sub" className="extra-sub">
            Use FrostByte from a phone or tablet on the same Wi-Fi. Files are still saved on this computer.
          </div>
        </div>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={state.allowed}
          aria-labelledby="allow-phones"
          aria-describedby="allow-phones-sub"
          disabled={busy || !state.local}
          onClick={() => void change({ allowed: !state.allowed })}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>

      {!state.local && <p className="note">Only the computer running FrostByte can change these settings.</p>}

      {state.local && state.allowed && (
        <>
          {!state.listening && (
            <p className="field-problem" role="alert">
              Phones cannot reach FrostByte yet. Restart FrostByte to let them in.
            </p>
          )}
          {address ? (
            <div className="phone-address">
              <img className="phone-qr" src={qrCodeFor(address.ip)} alt={`QR code for ${address.url}`} width={168} height={168} />
              <div className="phone-address-text">
                <p className="note">On your phone, scan the code with the camera, or type this address:</p>
                <p className="phone-url">{address.url}</p>
                <p className="extra-sub">{KIND_WORDS[address.kind]}</p>
                {state.addresses.length > 1 && (
                  <div className="phone-address-picks" role="group" aria-label="Addresses">
                    {state.addresses.map((a, i) => (
                      <button
                        key={a.ip}
                        type="button"
                        className="chip-pick"
                        aria-pressed={a === address}
                        onClick={() => setShown(i)}
                      >
                        {a.kind === 'home' ? 'Wi-Fi' : 'Tailscale'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="field-problem" role="alert">
              This computer does not seem to be on a network. Connect it to your Wi-Fi, then close Settings and open it
              again.
            </p>
          )}
          <p className="note">
            If the phone cannot open it, the computer's firewall may be blocking it. On Windows, allow FrostByte (Python)
            on private networks when Windows asks.
          </p>
          <p className="note">
            Only use this on a network you trust, such as your home Wi-Fi. Never forward a port to FrostByte on your
            router. To reach it from outside the house, use Tailscale.
          </p>
        </>
      )}

      {state.allowed && (state.local ? <PinSetting state={state} busy={busy} onChange={change} /> : <PinStatus state={state} />)}
      {state.allowed && <HomeScreenTip local={state.local} />}

      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}

function PinStatus({ state }: { state: NetworkState }) {
  return <p className="note">{state.pin_set ? 'Phones need a PIN to open FrostByte.' : 'No PIN is set.'}</p>
}

interface PinSettingProps {
  state: NetworkState
  busy: boolean
  onChange: (what: { pin: string | null }) => Promise<boolean>
}

/** Set, change or remove the PIN. The PIN itself is never shown again once saved. */
function PinSetting({ state, busy, onChange }: PinSettingProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    const pin = draft.trim()
    if (!PIN_PATTERN.test(pin)) {
      setProblem('Use 4 to 8 digits for the PIN.')
      return
    }
    if (await onChange({ pin })) {
      setEditing(false)
      setDraft('')
      setSaved('PIN saved. Phones will ask for it once.')
    }
  }

  async function remove() {
    if (await onChange({ pin: null })) setSaved('PIN removed. Phones on your network open FrostByte straight away.')
  }

  const form = editing || !state.pin_set
  return (
    <div className="phone-pin">
      <h4 className="remembered-title">PIN (optional)</h4>
      {form ? (
        <form className="field-form" onSubmit={save} noValidate>
          <label className="note" htmlFor="new-pin">
            {state.pin_set
              ? 'Type a new PIN. Phones that had the old one will be asked again.'
              : 'Keep out other people on the same Wi-Fi. Phones ask for the PIN once.'}
          </label>
          <div className="field-row">
            <input
              id="new-pin"
              className="field field-short"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              placeholder="4 to 8 digits"
              value={draft}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'new-pin-problem' : undefined}
              onChange={(event) => {
                setDraft(event.target.value.replace(/\D/g, ''))
                setProblem(null)
                setSaved(null)
              }}
            />
            <button type="submit" className="button button-secondary" disabled={busy || draft.trim() === ''}>
              Set PIN
            </button>
            {editing && (
              <button
                type="button"
                className="button button-quiet"
                onClick={() => {
                  setEditing(false)
                  setDraft('')
                  setProblem(null)
                }}
              >
                Cancel
              </button>
            )}
          </div>
          {problem && (
            <p id="new-pin-problem" className="field-problem" role="alert">
              {problem}
            </p>
          )}
        </form>
      ) : (
        <div className="field-row">
          <p className="note phone-pin-set">A PIN is set.</p>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => {
              setEditing(true)
              setSaved(null)
            }}
          >
            Change PIN
          </button>
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => void remove()}>
            Remove PIN
          </button>
        </div>
      )}
      {saved && (
        <p className="note" role="status">
          {saved}
        </p>
      )}
    </div>
  )
}

/** How to put FrostByte on the phone's home screen, so it opens like an app. */
function HomeScreenTip({ local }: { local: boolean }) {
  return (
    <div className="phone-home">
      <h4 className="remembered-title">{local ? 'On the phone: add it to the home screen' : 'Add FrostByte to your home screen'}</h4>
      <ul className="phone-home-steps">
        <li>
          <strong>iPhone or iPad:</strong> in Safari, tap Share, then Add to Home Screen.
        </li>
        <li>
          <strong>Android:</strong> in Chrome, tap the ⋮ menu, then Add to Home screen.
        </li>
      </ul>
    </div>
  )
}
