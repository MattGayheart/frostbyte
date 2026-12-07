// What the person has chosen in step 1, and how it follows a new lookup.

import type { MediaOptions, SoundChoice } from '../api.ts'
import type { PartText } from './part.ts'
import type { Container } from './words.ts'

export interface Choice {
  kind: 'video' | 'audio'
  /** A picture quality card: "best", "1080", "720" or "480". */
  quality: string
  container: Container
  sound: SoundChoice
  /**
   * An exact format ID picked from the format list, or null. The cards and the
   * list act as one choice, so this replaces the quality or sound card while set.
   * It belongs to one link and is cleared when the link changes.
   */
  exact: string | null
  /**
   * Only part of the video, as typed in the From and To boxes, or null for all
   * of it. Like an exact format, it belongs to one link and is not remembered.
   */
  part?: PartText | null
}

export const DEFAULT_CHOICE: Choice = {
  kind: 'video',
  quality: 'best',
  container: 'mp4',
  sound: 'mp3',
  exact: null,
}

/**
 * Keep the person's choices for a newly looked-up link where it offers them,
 * and fall back where it does not. Lists only show what can be picked.
 */
export function fitChoice(choice: Choice, media: MediaOptions | null): Choice {
  const next = { ...choice, exact: null, part: null }
  if (!media) return next
  if (media.qualities.length === 0 && media.audio) next.kind = 'audio'
  if (!media.audio && media.qualities.length > 0) next.kind = 'video'
  if (media.qualities.length > 0 && !media.qualities.some((q) => q.id === next.quality)) next.quality = 'best'
  return next
}
