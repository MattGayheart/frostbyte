// Step 2, "Add the extras": what each switch does, when it cannot apply, and what is sent.

import type { ExtrasPlan, Found } from '../api.ts'
import type { Choice } from './choice.ts'
import { itemWords, languageName } from './words.ts'

export type ExtraId = 'details' | 'cover' | 'subtitles' | 'chapters' | 'sponsors'

export interface Extras {
  details: boolean
  cover: boolean
  subtitles: boolean
  /** Chosen subtitle language codes, or null for "the usual": English, when the link has it. */
  subtitleLanguages: string[] | null
  chapters: boolean
  sponsors: boolean
  sponsorSegments: string[]
}

export const DEFAULT_EXTRAS: Extras = {
  details: true,
  cover: true,
  subtitles: true,
  subtitleLanguages: null,
  chapters: true,
  sponsors: false,
  sponsorSegments: ['sponsor', 'selfpromo'],
}

export const SPONSOR_SEGMENTS = [
  { id: 'sponsor', label: 'Sponsor reads' },
  { id: 'selfpromo', label: 'Self-promotion' },
  { id: 'interaction', label: '"Like and subscribe" reminders' },
  { id: 'intro', label: 'Intros' },
  { id: 'outro', label: 'Outros' },
] as const

export const EXTRA_WORDS: Record<ExtraId, { title: string; sub: string }> = {
  details: {
    title: 'Details inside the file (metadata)',
    sub: 'The title, artist, album, year and genre your player shows. Change them for any file in step 3.',
  },
  cover: { title: 'Cover picture', sub: 'Use the thumbnail as the cover art.' },
  subtitles: { title: 'Subtitles', sub: 'Built into the file. Turn them on in your player.' },
  chapters: { title: 'Chapters', sub: 'Jump between sections from your player.' },
  sponsors: { title: 'Skip sponsors', sub: 'Cut out marked segments using SponsorBlock community data.' },
}

/** The subtitle languages a link offers, as the server listed them. */
export function subtitleLanguages(found: Found): string[] {
  return found.media?.subtitles ?? found.subtitles
}

/** Whether the link's site is YouTube, the only one SponsorBlock covers. */
export function isYouTube(found: Found): boolean {
  return /youtube/i.test(found.site ?? '')
}

/**
 * Whether an extra is left out of step 2 altogether: it never applies to what
 * is being saved (subtitles in a sound file) or to the site (SponsorBlock only
 * covers YouTube). What this link merely lacks shows, switched off, with why.
 */
export function isHidden(id: ExtraId, found: Found, choice: Choice): boolean {
  if (id === 'subtitles') return choice.kind === 'audio'
  if (id === 'sponsors') return !isYouTube(found)
  return false
}

/**
 * Why an extra cannot apply to this link and these choices, or null if it can.
 * `split` is whether each chapter becomes its own file (step 3).
 */
export function whyOff(id: ExtraId, found: Found, choice: Choice, split = false): string | null {
  if (id === 'cover') {
    if (choice.kind === 'video' && choice.container === 'webm') return 'Not available for WebM files. Pick MP4 or MKV to use it.'
    if (found.kind === 'video' && !found.thumbnail) return `This ${itemWords(found.media).one} has no picture to use.`
  }
  if (id === 'subtitles') {
    if (choice.kind === 'audio') return 'Only for video files.'
    if (subtitleLanguages(found).length === 0) {
      return found.kind === 'playlist' ? 'The first video in this playlist has no subtitles.' : 'This video has no subtitles.'
    }
  }
  if ((id === 'chapters' || id === 'sponsors') && choice.part) {
    return `Not for part of a ${itemWords(found.media).one}: they are timed for the whole of it.`
  }
  if (id === 'chapters') {
    if (split) return 'Each chapter is already its own file (step 3).'
    // The same test as "One file per chapter" in step 3, so the two always agree.
    const none = found.details ? found.details.chapters.length === 0 : found.chapters === 0
    if (found.kind === 'video' && none) return `This ${itemWords(found.media).one} has no chapters.`
  }
  if (id === 'sponsors' && !isYouTube(found)) return 'Only for YouTube videos.'
  return null
}

/** The usual subtitle choice: English when offered (plain "en" first), otherwise nothing. */
export function usualLanguages(available: string[]): string[] {
  if (available.includes('en')) return ['en']
  const english = available.find((code) => /^en([-_]|$)/i.test(code))
  return english ? [english] : []
}

export function chosenLanguages(extras: Extras, available: string[]): string[] {
  if (extras.subtitleLanguages === null) return usualLanguages(available)
  return extras.subtitleLanguages.filter((code) => available.includes(code))
}

/**
 * Chips for the subtitle languages, labelled by name. Codes that share a name
 * (YouTube lists "fr" and "fr-4FRWk5BldbA", for example) are told apart.
 */
export function languageChips(available: string[]): { code: string; label: string }[] {
  const named = available.map((code) => ({ code, label: languageName(code) }))
  const counts = new Map<string, number>()
  return named.map(({ code, label }) => {
    const n = (counts.get(label) ?? 0) + 1
    counts.set(label, n)
    return { code, label: n === 1 ? label : `${label} (${n})` }
  })
}

/** What is sent to the server: extras that cannot apply are off. */
export function extrasPlan(extras: Extras, found: Found, choice: Choice, split = false): ExtrasPlan {
  const on = (id: ExtraId) => extras[id] && whyOff(id, found, choice, split) === null
  const languages = chosenLanguages(extras, subtitleLanguages(found))
  return {
    details: on('details'),
    cover: on('cover'),
    subtitles: on('subtitles') && languages.length > 0,
    subtitle_languages: on('subtitles') ? languages : [],
    chapters: on('chapters'),
    sponsors: on('sponsors') && extras.sponsorSegments.length > 0,
    sponsor_segments: on('sponsors') ? extras.sponsorSegments : [],
  }
}
