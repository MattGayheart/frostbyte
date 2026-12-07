import { useState } from 'react'
import { saveSettings, type Health } from '../api.ts'

interface UpdateNoticeProps {
  health: Health
  /** Ask the server again once "Not now" is saved. */
  onChanged: () => void
}

/**
 * "FrostByte 0.6.0 is out", at the top of the page on the computer running
 * FrostByte, with how to get it and "Not now". A running program cannot replace
 * itself, so updating is downloading the new one and putting it in place.
 */
export function UpdateNotice({ health, onChanged }: UpdateNoticeProps) {
  const [hidden, setHidden] = useState<string | null>(null)
  const update = health.app.update
  if (!(health.here || health.server) || !update || update.dismissed || hidden === update.version) return null

  function notNow() {
    if (!update) return
    setHidden(update.version)
    saveSettings({ dismiss_update: update.version })
      .then(onChanged)
      .catch(() => {
        // It shows again next time. Nothing else is lost.
      })
  }

  return (
    <section className="card notice notice-info update-notice" aria-labelledby="update-title">
      <div className="alert-text">
        <div id="update-title" className="alert-title">
          FrostByte {update.version} is out
        </div>
        <div className="alert-todo">
          {health.server
            ? `You have ${health.app.version}. Where FrostByte runs, get the new image and start it again, such as with docker compose pull, then docker compose up -d. Your settings, save locations and helper tools are kept in its data folder.`
            : health.app.packaged
            ? `You have ${health.app.version}. Download the new one, quit FrostByte from its icon, then put the new folder (on a Mac, the new FrostByte.app) in place of this one. Your settings, save locations and helper tools stay as they are.`
            : `You have ${health.app.version}. Get the newest code, then start FrostByte again.`}
        </div>
      </div>
      <div className="notice-actions">
        <a className="button button-primary" href={update.url} target="_blank" rel="noreferrer">
          {health.app.packaged ? 'See what’s new and download' : 'See what’s new'}
        </a>
        <button type="button" className="button button-quiet" onClick={notNow}>
          Not now
        </button>
      </div>
    </section>
  )
}
