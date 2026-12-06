import type { Room } from '../api.ts'
import { WarningIcon } from '../components/icons.tsx'
import { formatSize } from '../lookup/words.ts'

interface RoomWarningProps {
  room: Room | null
  /** About how big the files are, or null when the site gives no size. */
  bytes: number | null
  onCheckAgain: () => void
}

/**
 * In Ready to go: a kind word when the save location's drive looks too full
 * for these files. Sizes are estimates, so Download stays on; if the drive
 * fills up, the downloads wait for room and carry on by themselves.
 */
export function RoomWarning({ room, bytes, onCheckAgain }: RoomWarningProps) {
  if (!room || room.free === null) return null
  const free = room.free
  const tight = bytes !== null && bytes > free - room.low_bytes
  if (!tight && !room.low) return null

  let title: string
  let said: string
  if (bytes !== null && bytes > free) {
    title = `There isn’t enough room on ${room.drive}`
    said = `This download needs about ${formatSize(bytes)}, and ${room.drive} has ${formatSize(free)} free.`
  } else if (tight && bytes !== null) {
    title = `${room.drive} will be almost full`
    said = `This download needs about ${formatSize(bytes)}, and ${room.drive} has ${formatSize(free)} free.`
  } else {
    title = `${room.drive} is almost full`
    said = `It has ${formatSize(free)} free, which may not be enough.`
  }

  return (
    <div className="alert alert-warn room-warning" role="group" aria-labelledby="room-title">
      <WarningIcon className="alert-icon" size={20} />
      <div className="alert-text">
        <div id="room-title" className="alert-title">
          {title}
        </div>
        <div className="alert-todo">
          {said} To make room, {room.make_room.charAt(0).toLowerCase() + room.make_room.slice(1)}. Or choose a save location on another drive in
          Settings.
        </div>
        <div className="alert-todo">If you download anyway, FrostByte pauses when the drive is full and carries on once there is room.</div>
        <div className="alert-actions">
          <button type="button" className="button button-quiet" onClick={onCheckAgain}>
            Check again
          </button>
        </div>
      </div>
    </div>
  )
}
