import { useEffect, useState } from 'react'
import { getSettings, saveSettings, type Settings, type SigninBrowser } from '../api.ts'

interface SigninSettingProps {
  /** True on the computer FrostByte runs on. Only there can the browser be chosen. */
  here: boolean
}

/** What to expect from each choice, under its name. */
function choiceSub(browser: SigninBrowser): string {
  if (!browser.found) return 'Not found on this computer.'
  if (browser.easy) return 'Works best. Stay signed in to the site there.'
  return `Close ${browser.name} completely first. It may still keep its sign-in locked.`
}

/**
 * "Sign in through your browser": lets yt-dlp ask sites as the person signed
 * in to them in a browser on this computer, for robot checks and videos that
 * only play for signed-in accounts.
 */
export function SigninSetting({ here }: SigninSettingProps) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getSettings()
      .then((answer) => alive && setSettings(answer))
      .catch(() => alive && setProblem('Could not load this setting. Close Settings and open it again.'))
    return () => {
      alive = false
    }
  }, [])

  async function choose(browser: string | null) {
    setProblem(null)
    setSaving(true)
    try {
      setSettings(await saveSettings({ signin_browser: browser }))
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save this setting.')
    } finally {
      setSaving(false)
    }
  }

  const chosen = settings?.signin_browser ?? null
  const chosenBrowser = settings?.browsers.find((browser) => browser.key === chosen) ?? null

  return (
    <div className="setting-group">
      <h3 className="panel-label">Sign in through your browser</h3>
      <p className="note">
        Some sites, YouTube most of all, now and then ask whether FrostByte is a robot, and some videos only play for
        signed-in accounts. FrostByte can ask those sites as you, with the sign-ins of a browser on this computer.
      </p>
      {!settings && !problem && <p className="note">Loading…</p>}
      {settings && (
        <>
          <div className="choices" role="group" aria-label="Sign in through your browser">
            <button
              type="button"
              className="choice"
              aria-pressed={chosen === null}
              disabled={!here || saving}
              onClick={() => void choose(null)}
            >
              <div className="choice-title">Off</div>
              <div className="choice-sub">Ask sites without signing in.</div>
            </button>
            {settings.browsers.map((browser) => (
              <button
                key={browser.key}
                type="button"
                className="choice"
                aria-pressed={chosen === browser.key}
                disabled={!here || saving}
                onClick={() => void choose(browser.key)}
              >
                <div className="choice-title">{browser.name}</div>
                <div className="choice-sub">{choiceSub(browser)}</div>
              </button>
            ))}
          </div>
          {settings.browsers.length === 0 && (
            <p className="note">FrostByte found no browser on this computer that it can sign in through.</p>
          )}
          {chosenBrowser && !chosenBrowser.easy && (
            <p className="note tone-warn" role="status">
              {chosenBrowser.name} cannot share its sign-in while it is open, and on Windows it often locks it even when
              closed. If looking links up fails, choose Firefox instead.
            </p>
          )}
          <p className="note">
            The browser's sign-ins are read only while FrostByte asks a site. FrostByte never keeps them or sends them
            anywhere else. Sites see the downloads as coming from your account.
          </p>
          {!here && <p className="note">Choose this on the computer running FrostByte.</p>}
        </>
      )}
      {problem && (
        <p className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
