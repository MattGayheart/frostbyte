// Watching a channel or playlist: how often, in words, and what a watch is set up with.

import type { Every, EveryUnit, Found, NewWatch, WatchMode } from '../api.ts'
import type { Cleanups } from '../naming/naming.ts'
import type { Choice } from './choice.ts'
import { namingContext, type Prepared } from './plan.ts'

export const UNITS: EveryUnit[] = ['minutes', 'hours', 'days', 'weeks', 'months', 'years']

/** Mirrors watch.UNITS on the server: a month is 30 days, a year 365. */
const UNIT_SECONDS: Record<EveryUnit, number> = {
  minutes: 60,
  hours: 3600,
  days: 86400,
  weeks: 7 * 86400,
  months: 30 * 86400,
  years: 365 * 86400,
}

/** Checking more often than this only bothers the site. */
export const SHORTEST_MINUTES = 15
export const DEFAULT_EVERY: Every = { count: 1, unit: 'days' }

const ONE: Record<EveryUnit, string> = {
  minutes: 'minute',
  hours: 'hour',
  days: 'day',
  weeks: 'week',
  months: 'month',
  years: 'year',
}

export function everySeconds(every: Every): number {
  return every.count * UNIT_SECONDS[every.unit]
}

/** "every day", "every 6 hours". */
export function everyWords(every: Every): string {
  return every.count === 1 ? `every ${ONE[every.unit]}` : `every ${every.count} ${every.unit}`
}

/** Why this cannot be used, or null. `count` is what was typed. */
export function everyProblem(count: string, unit: EveryUnit): string | null {
  if (!/^\d{1,4}$/.test(count.trim()) || Number(count) < 1) return 'Type a whole number, such as 6.'
  if (everySeconds({ count: Number(count), unit }) < SHORTEST_MINUTES * 60) {
    return `Every ${SHORTEST_MINUTES} minutes at the most often, so the site does not see FrostByte as a robot.`
  }
  if (everySeconds({ count: Number(count), unit }) > 10 * UNIT_SECONDS.years) return 'Check at least once every 10 years.'
  return null
}

/**
 * The link to watch. A YouTube channel's own address lists its tabs (Videos,
 * Live, Shorts) rather than its videos, and those never change, so nothing new
 * would ever turn up. Its Videos tab is watched instead.
 */
export function watchLink(url: string): string {
  const match = /^(https?:\/\/(?:(?:www|m)\.)?youtube\.com\/(?:@[^/?#]+|channel\/[^/?#]+|c\/[^/?#]+|user\/[^/?#]+))\/?$/i.exec(url)
  return match ? `${match[1]}/videos` : url
}

/** "18:30", the time of day of a moment in seconds since 1970, on this device's clock. */
export function timeOfDay(seconds: number): string {
  const at = new Date(seconds * 1000)
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

/** The next time the clock says `time` ("18:30"): today if it is still ahead, otherwise tomorrow. In seconds since 1970. */
export function nextAt(time: string, now: number = Date.now()): number {
  const [hours, minutes] = time.split(':').map(Number)
  const at = new Date(now)
  at.setHours(hours, minutes, 0, 0)
  if (at.getTime() <= now) at.setDate(at.getDate() + 1)
  return at.getTime() / 1000
}

/** "6:30 PM", or however this device writes times. */
export function timeWords(time: string): string {
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** "every day at 6:30 PM", "every 2 hours from 6:30 PM", or "every day" with no set time. */
export function checkWords(every: Every, start: number | null): string {
  if (!start) return everyWords(every)
  const at = timeWords(timeOfDay(start))
  return every.unit === 'minutes' || every.unit === 'hours' ? `${everyWords(every)} from ${at}` : `${everyWords(every)} at ${at}`
}

/** "in 5 hours", "in 3 minutes", "any moment now". */
export function untilWords(seconds: number): string {
  if (seconds < 60) return 'any moment now'
  return `in ${spanWords(seconds)}`
}

/** "5 minutes ago", "just now". */
export function agoWords(seconds: number): string {
  if (seconds < 60) return 'just now'
  return `${spanWords(seconds)} ago`
}

function spanWords(seconds: number): string {
  const steps: [number, string][] = [
    [365 * 86400, 'year'],
    [30 * 86400, 'month'],
    [7 * 86400, 'week'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ]
  for (const [size, name] of steps) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size)
      return `${count} ${name}${count === 1 ? '' : 's'}`
    }
  }
  return 'a moment'
}

/**
 * A watch of this channel or playlist, set up the way steps 1 to 4 are now.
 * Everything listed now counts as seen, picked or not, so only videos added
 * later are new. An exact format belongs to one video, so new ones use the
 * quality card picked in step 1 instead.
 */
export function newWatch(
  found: Found,
  choice: Choice,
  prepared: Prepared,
  cleanups: Cleanups,
  every: Every,
  mode: WatchMode,
): NewWatch {
  const { plan, layout } = prepared
  return {
    url: found.url,
    title: found.title,
    channel: found.channel,
    thumbnail: found.thumbnail,
    every,
    mode,
    known: found.entries.flatMap((entry) => (entry.url ? [entry.url] : [])),
    playlist_size: found.entries.length,
    setup: {
      kind: plan.kind,
      quality: plan.quality,
      container: plan.container,
      sound: plan.sound,
      extras: plan.extras,
      place: plan.place,
      layout,
      cleanups,
      quality_label: namingContext(found, { ...choice, exact: null }).quality,
    },
  }
}
