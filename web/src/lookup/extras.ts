// Step 2, "Add the extras", and the metadata switch in step 4: what each switch does, when it cannot apply, and what is sent.

import type { ExtrasPlan, Found } from '../api.ts'
import type { Choice } from './choice.ts'
import { languageName } from './words.ts'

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
  details: { title: 'Details inside the file (metadata)', sub: 'The title, artist and year your player shows.' },
  cover: { title: 'Cover picture', sub: 'Use the thumbnail as the cover art.' },
  subtitles: { title: 'Subtitles', sub: 'Built into the file. Turn them on in your player.' },
  chapters: { title: 'Chapters', sub: 'Jump between sections from your player.' },
  sponsors: { title: 'Skip sponsors', sub: 'Cut out marked segments using SponsorBlock community data.' },
}

/** The subtitle languages a link offers, as the server listed them. */
export function subtitleLanguages(found: Found): string[] {
  return found.media?.subtitles ?? found.subtitles
}

/** Why an extra cannot apply to this link and these choices, or null if it can. */
export function whyOff(id: ExtraId, found: Found, choice: Choice): string | null {
  if (id === 'cover' && choice.kind === 'video' && choice.container === 'webm') {
    return 'Not available for WebM files. Pick MP4 or MKV to use it.'
  }
  if (id === 'subtitles') {
    if (choice.kind === 'audio') return 'Only for video files.'
    if (subtitleLanguages(found).length === 0) {
      return found.kind === 'playlist' ? 'The first video in this playlist has no subtitles.' : 'This video has no subtitles.'
    }
  }
  if (id === 'sponsors' && !/youtube/i.test(found.site ?? '')) return 'Only for YouTube videos.'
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
export function extrasPlan(extras: Extras, found: Found, choice: Choice): ExtrasPlan {
  const on = (id: ExtraId) => extras[id] && whyOff(id, found, choice) === null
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
