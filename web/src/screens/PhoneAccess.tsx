import { useEffect, useState, type FormEvent } from 'react'
import {
  allowThroughFirewall,
  changeNetwork,
  getFirewall,
  getNetwork,
  makeHomeNetwork,
  openWindowsPage,
  qrCodeFor,
  type FirewallOutcome,
  type FirewallState,
  type NetworkState,
} from '../api.ts'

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
 *
 * On Windows, the firewall has to let phones through. FrostByte asks for that
 * itself before the switch turns on (one Windows "Yes"), so the Windows
 * firewall window, where Cancel blocks FrostByte for good, never comes up.
 */
export function PhoneAccess({ computer }: { computer: string | null }) {
  const [state, setState] = useState<NetworkState | null>(null)
  const [wall, setWall] = useState<FirewallState | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(0)
  // Turning the switch on waits here while Windows' permission is asked for.
  const [asking, setAsking] = useState(false)
  const [askOutcome, setAskOutcome] = useState<FirewallOutcome | null>(null)

  useEffect(() => {
    let alive = true
    getNetwork()
      .then((answer) => {
        if (!alive) return
        setState(answer)
        // Only the computer itself may look at its firewall.
        if (answer.local) getFirewall().then((found) => alive && setWall(found), () => undefined)
      })
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  /** Windows has not been told to let phones through, so turning on asks for that first. */
  const needsPermission = !!wall && wall.supported && !wall.unknown && (!wall.allowed || wall.blocked)

  function flip() {
    if (!state) return
    if (!state.allowed && needsPermission) {
      setAsking(true)
      setAskOutcome(null)
      return
    }
    void change({ allowed: !state.allowed })
  }

  async function letThrough() {
    setBusy(true)
    setProblem(null)
    try {
      const answer = await allowThroughFirewall()
      setWall(answer.firewall)
      setAskOutcome(answer.outcome)
      if (answer.outcome === 'done') {
        setAsking(false)
        await change({ allowed: true })
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not ask Windows.')
    } finally {
      setBusy(false)
    }
  }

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
      <div className="setting-group">
        <h3 className="panel-label">Phones and tablets</h3>
        {problem ? (
          <p className="field-problem" role="alert">
            {problem}
          </p>
        ) : (
          <p className="note">Loading…</p>
        )}
      </div>
    )
  }

  if (state.server) return <ServerAccess state={state} busy={busy} problem={problem} onChange={change} />

  const address = state.addresses[Math.min(shown, state.addresses.length - 1)]
  // On the phone itself, the address it opened FrostByte with is the one to share to.
  const shareBase = state.local ? address?.url : window.location.origin

  return (
    <section className="phones setting-group" aria-labelledby="phones-title">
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
          disabled={busy || asking || !state.local}
          onClick={flip}
        >
          <span className="switch-track">
            <span className="switch-knob" />
          </span>
        </button>
      </div>

      <p className={state.local ? 'note' : 'note tone-warn'}>
        {state.local
          ? 'Only this computer can change these settings. Phones and tablets can see them but not change them.'
          : `You can only change these settings on the computer FrostByte runs on${computer ? ` (${computer})` : ''}, not on a phone or tablet.`}
      </p>

      {state.local && asking && (
        <div className="permission" role="group" aria-labelledby="permission-title">
          <h4 id="permission-title" className="remembered-title">
            Windows needs your permission first
          </h4>
          <p className="note">
            So your phone can reach FrostByte, Windows has to let it through its firewall, on your home network only.
            After you press Continue, Windows asks "Do you want to allow this app to make changes to your device?" Press{' '}
            <strong>Yes</strong>.
          </p>
          {askOutcome && askOutcome !== 'done' && (
            <>
              <p className="field-problem" role="alert">
                {askOutcome === 'declined'
                  ? 'Windows was not given permission, so phones cannot get in yet. Press Continue to try again.'
                  : 'Windows did not make the change. Press Continue to try again, or do it by hand.'}
              </p>
              <ByHand wall={wall} onWall={setWall} />
            </>
          )}
          <div className="field-row">
            <button type="button" className="button button-primary" disabled={busy} onClick={() => void letThrough()}>
              {busy ? 'Waiting for Windows…' : 'Continue'}
            </button>
            <button type="button" className="button button-quiet" disabled={busy} onClick={() => setAsking(false)}>
              Not now
            </button>
          </div>
          {busy && (
            <p className="note" role="status">
              Look for the Windows window and press Yes. It may be behind this one, flashing on the taskbar.
            </p>
          )}
        </div>
      )}

      {state.local && state.allowed && wall && <FirewallHelp wall={wall} onWall={setWall} />}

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
            Only use this on a network you trust, such as your home Wi-Fi. Never forward a port to FrostByte on your
            router. To reach it from outside the house, use Tailscale.
          </p>
        </>
      )}

      {state.allowed && (state.local ? <PinSetting state={state} busy={busy} onChange={change} /> : <PinStatus state={state} />)}
      {state.allowed && <HomeScreenTip local={state.local} />}
      {state.allowed && shareBase && <ShareTip base={shareBase} />}

      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}

/** "your cable (Ethernet) connection" or "your Wi-Fi network "Home"". Windows' own names for a cable are only numbers. */
function networkWords(network: NonNullable<FirewallState['network']>): string {
  return network.wireless ? `your Wi-Fi network "${network.name}"` : 'your cable (Ethernet) connection'
}

interface FirewallProps {
  wall: FirewallState
  onWall: (wall: FirewallState) => void
}

/**
 * With the switch on: what still keeps phones out on Windows, each with a
 * button that fixes it after the Windows "Yes", and steps to do it by hand.
 */
function FirewallHelp({ wall, onWall }: FirewallProps) {
  const [working, setWorking] = useState<'allow' | 'home' | null>(null)
  const [outcome, setOutcome] = useState<{ what: 'allow' | 'home'; outcome: FirewallOutcome } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  if (!wall.supported || wall.unknown) return null
  const blocking = wall.blocked || !wall.allowed
  const publicNetwork = wall.network?.public ? wall.network : null
  if (!blocking && !publicNetwork) return null

  async function fix(what: 'allow' | 'home') {
    setWorking(what)
    setProblem(null)
    setOutcome(null)
    try {
      const answer = what === 'allow' ? await allowThroughFirewall() : await makeHomeNetwork()
      onWall(answer.firewall)
      setOutcome({ what, outcome: answer.outcome })
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not ask Windows.')
    } finally {
      setWorking(null)
    }
  }

  const failed = (what: 'allow' | 'home') => outcome?.what === what && outcome.outcome !== 'done'
  const waiting = (
    <p className="note" role="status">
      Look for the Windows window and press Yes. It may be behind this one, flashing on the taskbar.
    </p>
  )

  return (
    <>
      {blocking && (
        <div className="permission permission-problem" role="group" aria-labelledby="blocked-title">
          <h4 id="blocked-title" className="remembered-title">
            {wall.blocked ? 'Windows is blocking phones from reaching FrostByte' : 'Windows is not letting phones through yet'}
          </h4>
          <p className="note">
            {wall.blocked
              ? 'This usually happens when Cancel was pressed in a Windows firewall window. '
              : ''}
            Press Fix it, then press <strong>Yes</strong> when Windows asks. Phones are let in on your home network only.
          </p>
          <div className="field-row">
            <button type="button" className="button button-primary" disabled={working !== null} onClick={() => void fix('allow')}>
              {working === 'allow' ? 'Waiting for Windows…' : 'Fix it'}
            </button>
          </div>
          {working === 'allow' && waiting}
          {failed('allow') && (
            <>
              <p className="field-problem" role="alert">
                {outcome?.outcome === 'declined'
                  ? 'Windows was not given permission, so nothing changed.'
                  : 'Windows did not make the change.'}{' '}
                Press Fix it to try again, or do it by hand.
              </p>
              <ByHand wall={wall} onWall={onWall} />
            </>
          )}
        </div>
      )}

      {publicNetwork && (
        <div className="permission permission-problem" role="group" aria-labelledby="public-title">
          <h4 id="public-title" className="remembered-title">
            Windows treats {networkWords(publicNetwork)} as public
          </h4>
          <p className="note">
            On a public network, Windows keeps phones out. If this is your home network, press the button, then press{' '}
            <strong>Yes</strong> when Windows asks. Only do this at home, never on a café, school or work network.
          </p>
          <div className="field-row">
            <button type="button" className="button button-secondary" disabled={working !== null} onClick={() => void fix('home')}>
              {working === 'home' ? 'Waiting for Windows…' : 'This is my home network'}
            </button>
          </div>
          {working === 'home' && waiting}
          {failed('home') && (
            <>
              <p className="field-problem" role="alert">
                {outcome?.outcome === 'declined'
                  ? 'Windows was not given permission, so nothing changed.'
                  : 'Windows did not make the change.'}{' '}
                Press the button to try again, or do it by hand.
              </p>
              <ByHand wall={wall} onWall={onWall} network />
            </>
          )}
        </div>
      )}

      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}

/** Steps to fix it in Windows by hand, with a button that opens the right page and one to check again. */
function ByHand({ wall, onWall, network = false }: { wall: FirewallState | null; onWall: (wall: FirewallState) => void; network?: boolean }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const page = network ? 'network' : wall?.blocked ? 'rules' : 'firewall'

  const steps =
    page === 'network'
      ? [
          'Press Open network settings.',
          wall?.network?.wireless ? `If you see a list, click "${wall.network.name} properties" first.` : null,
          'Under Network profile type, choose Private network.',
          'Come back here and press Check again.',
        ]
      : page === 'rules'
        ? [
            'Press Open Windows Firewall.',
            'Click Inbound Rules on the left.',
            'Find each FrostByte entry with a red circle, right-click it and choose Delete.',
            'Come back here and press Check again.',
          ]
        : [
            'Press Open Windows Firewall.',
            'Click Change settings.',
            'Find FrostByte in the list and tick Private. If it is not there, click Allow another app, then Browse, and pick FrostByte.',
            'Come back here and press Check again.',
          ]

  async function open() {
    setProblem(null)
    try {
      await openWindowsPage(page)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Windows did not open that page.')
    }
  }

  async function check() {
    setChecking(true)
    setProblem(null)
    try {
      onWall(await getFirewall())
    } catch {
      setProblem('Could not check. Try again.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="by-hand">
      <h5 className="by-hand-title">By hand</h5>
      <ol className="by-hand-steps">
        {steps.filter(Boolean).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="field-row">
        <button type="button" className="button button-secondary" onClick={() => void open()}>
          {page === 'network' ? 'Open network settings' : 'Open Windows Firewall'}
        </button>
        <button type="button" className="button button-quiet" disabled={checking} onClick={() => void check()}>
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}

interface ServerAccessProps {
  state: NetworkState
  busy: boolean
  problem: string | null
  onChange: (what: { pin: string | null }) => Promise<boolean>
}

/**
 * "Phones and tablets" when FrostByte runs as a server, such as in Docker on a
 * NAS: every device on the network can open it, so there is no switch. The PIN
 * keeps other people out, and any device that got in may change it.
 */
function ServerAccess({ state, busy, problem, onChange }: ServerAccessProps) {
  return (
    <section className="phones setting-group" aria-labelledby="phones-title">
      <h3 id="phones-title" className="panel-label">
        Phones and tablets
      </h3>
      <p className="note">
        FrostByte runs as a server here, so every phone, tablet and computer on your network can open it at{' '}
        <strong>{window.location.origin}</strong>. Any of them can change its settings.
      </p>
      {!state.pin_set && <p className="note tone-warn">Set a PIN to keep other people on your network out.</p>}
      <PinSetting state={state} busy={busy} onChange={onChange} />
      <p className="note">
        Only use this on a network you trust, such as your home Wi-Fi. Never forward a port to FrostByte on your router. To
        reach it from outside the house, use Tailscale.
      </p>
      <HomeScreenTip local={false} />
      <ShareTip base={window.location.origin} />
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

/**
 * Sharing a link straight to FrostByte from a phone's Share menu. Phones reach
 * FrostByte over http, where a web app cannot join the Share menu itself, so a
 * shortcut on the phone opens FrostByte with the link in its address (see
 * lookup/shared.ts). Over https, installing it from Chrome is enough.
 */
function ShareTip({ base }: { base: string }) {
  const start = `${base}/?url=`
  return (
    <div className="phone-home">
      <h4 className="remembered-title">Share links straight to FrostByte</h4>
      <p className="note">
        Set this up once on the phone. Then tap Share in the YouTube app or a browser, pick FrostByte, and the link opens here
        already looked up. It starts with this address:
      </p>
      <p className="phone-url">{start}</p>
      <ul className="phone-home-steps">
        <li>
          <strong>iPhone or iPad:</strong> in the Shortcuts app, make a new shortcut and add the Open URLs action. Type the
          address above into it, then add Shortcut Input right after it. In the shortcut&apos;s details, turn on Show in Share
          Sheet, and name it FrostByte.
        </li>
        <li>
          <strong>Android:</strong> install the free HTTP Shortcuts app. Make a text variable and let it receive values from
          the Share dialog. Then make a Browser shortcut that opens the address above with that variable at the end, and name
          it FrostByte. The menu names can differ a little between versions.
        </li>
      </ul>
      <p className="extra-sub">
        Where FrostByte is reached over https, adding it to the home screen from Chrome on Android puts it in the Share menu
        by itself.
      </p>
    </div>
  )
}
