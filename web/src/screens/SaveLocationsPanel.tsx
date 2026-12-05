interface SaveLocationsPanelProps {
  savingTo: { computer: string; folder: string } | null
  onDone: () => void
}

/**
 * Save locations, opened from "Change" in the header.
 * For now it only shows the one folder in use. Adding, picking and removing
 * folders arrives in stage 5.
 */
export function SaveLocationsPanel({ savingTo, onDone }: SaveLocationsPanelProps) {
  return (
    <section className="card" aria-labelledby="save-title">
      <div className="panel-head">
        <h2 id="save-title" className="panel-title">
          Save locations
        </h2>
        <button type="button" className="button button-quiet" onClick={onDone}>
          Done
        </button>
      </div>
      <p className="panel-intro">
        {savingTo ? `Folders on ${savingTo.computer}.` : 'Folders on the computer running FrostByte.'} Files are
        saved there, not on the device you are holding.
      </p>
      {savingTo && (
        <div className="place" aria-current="true">
          <span className="place-dot" aria-hidden="true" />
          <span className="place-text">
            <span className="place-name">Downloads</span>
            <span className="place-path">{savingTo.folder}</span>
          </span>
          <span className="place-tag">In use</span>
        </div>
      )}
      <p className="note">Adding your own folders is coming in a later version of FrostByte.</p>
    </section>
  )
}
