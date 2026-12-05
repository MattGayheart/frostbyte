// Builds the download plan the server carries out, and the "Ready to go" summary.
// The browser is the one place names are worked out, so the summary shows
// exactly what is saved. The folder and file name builder replaces the simple
// "file named after the video" rule here in stage 4.

import type { DownloadPlan, Found, PlanItem } from '../api.ts'
import type { Choice } from './choice.ts'
import { extrasPlan, type Extras, SPONSOR_SEGMENTS } from './extras.ts'
import { aboutSize, qualityWords, scaled, sizeScale } from './words.ts'

const MAX_NAME = 180

/**
 * A file or folder name Windows accepts. Characters it does not allow are
 * dropped, as the feature list says, and so are leading and trailing spaces and
 * trailing full stops.
 */
export function safeName(text: string): string {
  let name = text
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME).replace(/[. ]+$/, '')
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(name)) name = `${name} (video)`
  return name || 'Untitled'
}

/** The videos being saved: the one video, or the picked videos of a playlist. */
export function pickedVideos(found: Found, picked: boolean[]): { url: string; title: string }[] {
  if (found.kind !== 'playlist') return [{ url: found.url, title: found.title }]
  return found.entries
    .filter((entry, i) => picked[i] && entry.available && entry.url)
    .map((entry) => ({ url: entry.url as string, title: entry.title }))
}

/** One item per video, each named after the video. Repeated names get " (2)", " (3)" and so on. */
export function planItems(videos: { url: string; title: string }[]): PlanItem[] {
  const used = new Set<string>()
  return videos.map(({ url, title }) => {
    const base = safeName(title)
    let name = base
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} (${n})`
    used.add(name.toLowerCase())
    return { url, title, folders: [], name }
  })
}

export function buildPlan(found: Found, picked: boolean[], choice: Choice, extras: Extras): DownloadPlan {
  return {
    kind: choice.kind,
    quality: choice.quality,
    container: choice.container,
    sound: choice.sound,
    exact: choice.exact,
    extras: extrasPlan(extras, found, choice),
    items: planItems(pickedVideos(found, picked)),
  }
}

/** The file extension the saved file will have, when it is known in advance. */
export function extensionOf(plan: DownloadPlan): string | null {
  if (plan.kind === 'video') return plan.container
  return plan.exact ? null : plan.sound
}

const EXTRA_NAMES: [keyof DownloadPlan['extras'], string][] = [
  ['details', 'details'],
  ['cover', 'cover picture'],
  ['subtitles', 'subtitles'],
  ['chapters', 'chapters'],
]

/** The rows of the "Ready to go" summary. */
export function summaryRows(
  found: Found,
  picked: boolean[],
  choice: Choice,
  plan: DownloadPlan,
  saveFolder: string,
): { label: string; value: string }[] {
  const media = found.media
  const count = plan.items.length
  const scale = sizeScale(found, picked)

  let what: string
  let bytes: number | null = null
  if (plan.kind === 'audio') {
    what = `Audio · ${choice.exact ? `exact format ${choice.exact}` : choice.sound.toUpperCase()}`
    const row = media?.formats.find((f) => f.id === choice.exact)
    const card = media?.audio?.choices.find((c) => c.id === choice.sound)
    bytes = choice.exact ? scaled(row?.bytes ?? null, scale) : scaled(card?.bytes ?? null, scale)
  } else {
    const card = media?.qualities.find((q) => q.id === choice.quality)
    const quality = choice.exact
      ? `exact format ${choice.exact}`
      : card
        ? `${qualityWords(card).title}${card.height ? ` (${card.height}p)` : ''}`
        : 'Best available'
    what = `Video · ${quality} · ${choice.container.toUpperCase()}`
    const row = media?.formats.find((f) => f.id === choice.exact)
    bytes = choice.exact ? scaled(row?.bytes ?? null, scale) : scaled(card?.bytes ?? null, scale)
  }

  const extras = EXTRA_NAMES.filter(([key]) => plan.extras[key]).map(([, name]) => name)
  const skipping = plan.extras.sponsors
    ? SPONSOR_SEGMENTS.filter((s) => plan.extras.sponsor_segments.includes(s.id)).map((s) => s.label.toLowerCase())
    : []
  const separator = saveFolder.includes('\\') ? '\\' : '/'
  const first = plan.items[0]
  const extension = extensionOf(plan)
  const firstPath = first
    ? [saveFolder, ...first.folders, first.name + (extension ? `.${extension}` : '')].join(separator)
    : 'Nothing picked yet'

  return [
    { label: 'Saving', value: (found.kind === 'playlist' ? `${count} ${count === 1 ? 'video' : 'videos'} · ` : '') + what },
    { label: 'Files', value: `${count} ${count === 1 ? 'file' : 'files'}` },
    { label: 'Extras', value: extras.length ? extras.join(', ') : 'none' },
    { label: 'Skipping', value: skipping.length ? skipping.join(', ') : 'nothing' },
    { label: 'Size', value: count ? aboutSize(bytes) : 'Nothing picked yet' },
    { label: 'First file', value: firstPath },
  ]
}
