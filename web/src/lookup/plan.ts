// Builds the download plan the server carries out, and the "Ready to go" summary.
// The browser is the one place names are worked out, so step 3's file list, the
// details in its editors and the summary show exactly what is saved.

import type { DownloadPlan, Found, PlanItem, Problem, VideoDetails } from '../api.ts'
import {
  clashes,
  detailsNeeded,
  usableLayout,
  videoFiles,
  videoNames,
  filePath,
  type Cleanups,
  type Edits,
  type Layout,
  type NamingContext,
  type NamingVideo,
  type PlannedFile,
  type TagEdits,
  type VideoNames,
} from '../naming/naming.ts'
import { safeName } from '../naming/safe.ts'
import type { Choice } from './choice.ts'
import { partLength, partRange, partWords, type PartRange } from './part.ts'
import { extrasPlan, isYouTube, type Extras, SPONSOR_SEGMENTS } from './extras.ts'
import { aboutSize, formatLength, itemWords, qualityWords, scaled, sizeScale, type ItemWords } from './words.ts'

export { safeName }

/** Step 3: the layout and clean-ups, names typed by hand, and details typed for inside the files. */
export interface Naming {
  layout: Layout
  cleanups: Cleanups
  edits: Edits
  tags: TagEdits
}

/** What is known about each video's details, by link. */
export type DetailsEntry =
  | { state: 'loading' }
  | { state: 'ready'; details: VideoDetails }
  | { state: 'failed'; problem: Problem }
export type DetailsCache = Record<string, DetailsEntry>

/** How many of a playlist's videos are read at once. */
export const READ_AT_ONCE = 3

/** Above this many videos to read, reading them is slow enough to say so. */
export const MANY_TO_READ = 50

/** While a playlist's videos are read: how many are done, of how many, and why it takes a while when there are many. */
export interface Reading {
  done: number
  of: number
  slow: string | null
}

const andList = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

/**
 * Says plainly why Download waits while many videos are read, and how to skip
 * the wait: the names use something a playlist's list leaves out, so every
 * video is looked up on the site first. Null when there are few to read, or
 * when the names need nothing more than the list gives.
 */
export function slowReading(layout: Layout, count: number, item: ItemWords): string | null {
  const needed = detailsNeeded(layout)
  if (!needed.length || count <= MANY_TO_READ) return null
  const what = andList(needed.map((n) => (n === 'date' ? 'upload date' : n)))
  const out = andList(needed.filter((n) => n !== 'chapters').map((n) => `the ${n}`))
  const skip = [needed.includes('chapters') ? `pick "One file per ${item.one}"` : '', out ? `take ${out} out of the names` : ''].filter(
    Boolean,
  )
  return (
    `Your names use each ${item.one}'s ${what}, which the playlist's list leaves out, so FrostByte looks up all ${count} ${item.many} ` +
    `on the site first, ${READ_AT_ONCE} at a time. That takes a while, and so many lookups in a row can make the site ask ` +
    `FrostByte to prove it is not a robot. To download straight away, ${skip.join(' and ')} in step 3.`
  )
}

/** The picked videos, with their details where they are known. */
export function namingVideos(found: Found, picked: boolean[], cache: DetailsCache): NamingVideo[] {
  const fromDetails = (d: VideoDetails, index: number, fallbackChannel: string | null): NamingVideo => ({
    url: d.url,
    index,
    title: d.title,
    channel: d.channel ?? fallbackChannel,
    uploadDate: d.upload_date,
    releaseYear: d.release_year,
    chapters: d.chapters,
    genre: d.genre ?? null,
    description: d.description ?? null,
  })
  if (found.kind !== 'playlist') {
    if (found.details) return [fromDetails({ ...found.details, url: found.url }, 1, found.channel)]
    return [
      { url: found.url, index: 1, title: found.title, channel: found.channel, uploadDate: found.upload_date, releaseYear: null, chapters: null },
    ]
  }
  return found.entries
    .filter((entry, i) => picked[i] && entry.available && entry.url)
    .map((entry) => {
      const url = entry.url as string
      const known = cache[url]
      const channel = entry.channel ?? found.channel
      if (known?.state === 'ready') return fromDetails({ ...known.details, url }, entry.index, channel)
      return { url, index: entry.index, title: entry.title, channel, uploadDate: null, releaseYear: null, chapters: null }
    })
}

/** The file extension the saved files will have, when it is known in advance. */
export function extensionFor(choice: Choice): string | null {
  if (choice.kind === 'video') return choice.container
  return choice.exact ? null : choice.sound
}

export function namingContext(found: Found, choice: Choice): NamingContext {
  const media = found.media
  let quality = ''
  if (choice.exact) quality = media?.formats.find((f) => f.id === choice.exact)?.quality.split(' ')[0] ?? ''
  else {
    const height = media?.qualities.find((q) => q.id === choice.quality)?.height
    if (height) quality = `${height}p`
  }
  return {
    kind: choice.kind,
    isPlaylist: found.kind === 'playlist',
    // Part of a video is one file: its chapters are timed for the whole video.
    canSplit: found.kind === 'playlist' || ((found.details?.chapters.length ?? 0) > 0 && !choice.part),
    playlistTitle: found.kind === 'playlist' ? found.title : '',
    playlistSize: found.entries.length,
    item: itemWords(found.media),
    quality,
    extension: extensionFor(choice),
  }
}

export interface Prepared {
  context: NamingContext
  layout: Layout
  videos: VideoNames[]
  files: PlannedFile[]
  /** Files that would get the same name as an earlier one. */
  clashing: PlannedFile[]
  plan: DownloadPlan
  /** The part of the video to save, or null for all of it. */
  part: PartRange | null
  /** Why the From and To times do not work, or null. Download waits until they do. */
  partProblem: string | null
}

/** Everything that follows from the choices: the names, the files and the plan. */
export function prepare(
  found: Found,
  picked: boolean[],
  choice: Choice,
  extras: Extras,
  naming: Naming,
  cache: DetailsCache,
  /** The save location's id, or null for the one in use. */
  place: string | null = null,
): Prepared {
  const context = namingContext(found, choice)
  const layout = usableLayout(naming.layout, context)
  const videos = namingVideos(found, picked, cache).map((v) => videoNames(v, layout, context, naming.cleanups, naming.edits))
  const perVideo = videos.map((names) => videoFiles(names, layout, context, naming.tags))
  const files = perVideo.flat()
  const length = found.duration ?? found.media?.duration ?? null
  const cut = found.kind !== 'playlist' && choice.part ? partRange(choice.part, length) : null
  const part = cut?.range ?? null
  const items: PlanItem[] = videos.map((names, i) => {
    const own = perVideo[i]
    const chapters = names.video.chapters ?? []
    const size = videoBytes(found, choice, names.video.url)
    if (own[0]?.chapter !== null && own[0]?.chapter !== undefined) {
      return {
        url: names.video.url,
        title: names.video.title,
        folders: [],
        name: safeName(names.video.title),
        tags: null,
        size,
        chapters: own.map((f) => ({
          start: chapters[f.chapter as number].start,
          end: chapters[f.chapter as number].end,
          folders: f.folders,
          name: f.name,
          tags: f.tags,
        })),
      }
    }
    const span = part ? partLength(part, length) : null
    return {
      url: names.video.url,
      title: names.video.title,
      folders: own[0].folders,
      name: own[0].name,
      tags: own[0].tags,
      chapters: [],
      // Only the part is downloaded, so it comes to its share of the whole.
      size: size !== null && span !== null && length ? Math.round((size * span) / length) : size,
      ...(part ? { part } : {}),
    }
  })
  return {
    context,
    layout,
    videos,
    files,
    clashing: clashes(files),
    part,
    partProblem: cut?.problem ?? null,
    plan: {
      kind: choice.kind,
      quality: choice.quality,
      container: choice.container,
      sound: choice.sound,
      exact: choice.exact,
      extras: extrasPlan(extras, found, choice, layout.split),
      place,
      title: found.title,
      items,
    },
  }
}

const EXTRA_NAMES: [keyof DownloadPlan['extras'], string][] = [
  ['cover', 'cover picture'],
  ['subtitles', 'subtitles'],
  ['chapters', 'chapters'],
]

/** "8 songs", "1 file", "12 chapter files". */
export function fileCount(count: number, kind: 'video' | 'audio', split: boolean): string {
  if (count === 1) return '1 file'
  if (!split) return `${count} files`
  return kind === 'audio' ? `${count} songs` : `${count} chapter files`
}

/** About how many bytes the picked videos come to, or null when the site gives no size. */
export function estimatedBytes(found: Found, picked: boolean[], choice: Choice): number | null {
  return scaled(sampleBytes(found, choice), sizeScale(found, picked))
}

/** The size of the video the choices were read from (a playlist's first), or null. */
function sampleBytes(found: Found, choice: Choice): number | null {
  const media = found.media
  if (choice.exact) return media?.formats.find((f) => f.id === choice.exact)?.bytes ?? null
  if (choice.kind === 'audio') return media?.audio?.choices.find((c) => c.id === choice.sound)?.bytes ?? null
  return media?.qualities.find((q) => q.id === choice.quality)?.bytes ?? null
}

/**
 * About how many bytes one video comes to, for the Downloads list until yt-dlp
 * says. A playlist's video is the one read, scaled by how long each is.
 */
export function videoBytes(found: Found, choice: Choice, url: string): number | null {
  const sample = sampleBytes(found, choice)
  if (sample === null || found.kind !== 'playlist') return sample
  const length = found.entries.find((e) => e.url === url)?.duration
  const sampleLength = found.media?.duration
  return length && sampleLength ? Math.round((sample * length) / sampleLength) : sample
}

/** The rows of the "Ready to go" summary. */
export function summaryRows(
  found: Found,
  picked: boolean[],
  choice: Choice,
  prepared: Prepared,
  saveFolder: string,
): { label: string; value: string }[] {
  const { plan, files } = prepared
  const media = found.media
  const count = plan.items.length
  const item = prepared.context.item
  const length = found.duration ?? found.media?.duration ?? null
  const span = prepared.part ? partLength(prepared.part, length) : null
  const whole = estimatedBytes(found, picked, choice)
  const bytes = whole !== null && span !== null && length ? Math.round((whole * span) / length) : whole

  let what: string
  if (plan.kind === 'audio') {
    what = `Audio · ${choice.exact ? `exact format ${choice.exact}` : choice.sound.toUpperCase()}`
  } else {
    const card = media?.qualities.find((q) => q.id === choice.quality)
    const quality = choice.exact
      ? `exact format ${choice.exact}`
      : card
        ? `${qualityWords(card).title}${card.height ? ` (${card.height}p)` : ''}`
        : 'Best available'
    what = `Video · ${quality} · ${choice.container.toUpperCase()}`
  }

  const extras = EXTRA_NAMES.filter(([key]) => plan.extras[key]).map(([, name]) => name)
  const skipping = plan.extras.sponsors
    ? SPONSOR_SEGMENTS.filter((s) => plan.extras.sponsor_segments.includes(s.id)).map((s) => s.label.toLowerCase())
    : []
  const separator = saveFolder.includes('\\') ? '\\' : '/'
  const first = files[0]
  const firstPath = first ? [saveFolder, ...filePath(first, prepared.context.extension)].join(separator) : 'Nothing picked yet'

  return [
    { label: 'Saving', value: (found.kind === 'playlist' ? `${count} ${count === 1 ? item.one : item.many} · ` : '') + what },
    ...(prepared.part ? [{ label: 'Part', value: partWords(prepared.part, length, formatLength) }] : []),
    {
      label: 'Files',
      // Chapters are counted once each video's details are read.
      value:
        prepared.layout.split && prepared.videos.some((v) => v.video.chapters === null)
          ? `${count} ${count === 1 ? item.one : item.many}, one file per chapter`
          : fileCount(files.length, plan.kind, prepared.layout.split),
    },
    { label: 'Extras', value: extras.length ? extras.join(', ') : 'none' },
    // SponsorBlock only covers YouTube, so other sites have nothing to skip.
    ...(isYouTube(found) ? [{ label: 'Skipping', value: skipping.length ? skipping.join(', ') : 'nothing' }] : []),
    { label: 'Metadata', value: plan.extras.details ? 'On' : 'Off' },
    { label: 'Size', value: count ? aboutSize(bytes) : 'Nothing picked yet' },
    { label: 'First file', value: firstPath },
  ]
}
