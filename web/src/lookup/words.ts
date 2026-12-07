// Plain-language wording for what a lookup found. Pure functions, so they are easy to test.

import type { AudioOptions, Found, MediaOptions, QualityOption, SoundChoice } from '../api.ts'

/** What one item of a link is called: "video", or "track" for a link with sound only. */
export interface ItemWords {
  one: string
  many: string
}

const VIDEO_WORDS: ItemWords = { one: 'video', many: 'videos' }
const TRACK_WORDS: ItemWords = { one: 'track', many: 'tracks' }

/**
 * A link with sound only (SoundCloud, say) is made of tracks, not videos.
 * Read from its formats: no picture quality at all, but sound. For a playlist,
 * from its first item, like the formats.
 */
export function itemWords(media: MediaOptions | null): ItemWords {
  return media && media.qualities.length === 0 && media.audio !== null ? TRACK_WORDS : VIDEO_WORDS
}

/** "Video", "Tracks": the word with a capital first letter. */
export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/**
 * The link to look up, or null if the text is not a web address.
 * Mirrors clean_link in server/frostbyte/ytdlp.py. An address typed without
 * https:// (such as youtube.com/watch?v=...) gets it added.
 */
export function cleanLink(text: string): string | null {
  let link = text.trim()
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(link) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(link)) {
    link = 'https://' + link
  }
  return /^https?:\/\/[^\s/?#]+\.[^\s/?#]+\S*$/i.test(link) && link.length <= 4000 ? link : null
}

/** A YouTube link to one video that also names the playlist it was opened from. */
export interface VideoInPlaylist {
  /** The video on its own. */
  video: string
  /** The whole playlist. */
  playlist: string
}

const YOUTUBE_HOSTS = /^(?:www\.|m\.|music\.)?youtube\.com$/i

/**
 * Both links, when a YouTube link is a video opened from a playlist, such as
 * watch?v=…&list=…; otherwise null. Mixes (lists starting RD, which YouTube makes
 * up from the video) and Watch later and Liked (WL, LL, only for the person
 * signed in) are not playlists anyone means to save, so they are not offered.
 */
export function videoInPlaylist(link: string): VideoInPlaylist | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  let id: string | null = null
  if (host === 'youtu.be' || host === 'www.youtu.be') id = url.pathname.slice(1).split('/')[0] || null
  else if (YOUTUBE_HOSTS.test(host) && url.pathname === '/watch') id = url.searchParams.get('v')
  else if (YOUTUBE_HOSTS.test(host)) id = /^\/(?:shorts|live)\/([\w-]+)/.exec(url.pathname)?.[1] ?? null
  const list = url.searchParams.get('list')
  if (!id || !list || !/^[\w-]+$/.test(id) || !/^[\w-]+$/.test(list) || /^(RD|WL$|LL$)/.test(list)) return null
  const site = host === 'music.youtube.com' ? 'https://music.youtube.com' : 'https://www.youtube.com'
  return { video: `${site}/watch?v=${id}`, playlist: `${site}/playlist?list=${list}` }
}

/** "820 MB", "3.1 GB", "450 KB". Sizes are in thousands, as file managers on phones show them. */
export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}

/** "About 820 MB", or a plain note when the site gives no size. */
export function aboutSize(bytes: number | null): string {
  return bytes === null ? 'Size not known' : `About ${formatSize(bytes)}`
}

/** "42 min 18 s", "1 h 22 min", "19 s". */
export function formatLength(seconds: number): string {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`
  if (m > 0) return s > 0 ? `${m} min ${s} s` : `${m} min`
  return `${s} s`
}

/** "41:08" or "1:02:03", for lists. */
export function formatClock(seconds: number): string {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-03-14" becomes "14 Mar 2026". */
export function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return `${day} ${MONTHS[month - 1]} ${year}`
}

function nameOf(code: string): string | null {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code)
    return name && name.toLowerCase() !== code.toLowerCase() ? name : null
  } catch {
    return null
  }
}

/**
 * "en" becomes "English". Sites add their own endings to codes, such as
 * YouTube's "nl-3qLcwtbWM-Y" or "en-orig", so when the whole code is not known
 * its first part is tried. Codes the browser does not know are shown as they are.
 */
export function languageName(code: string): string {
  // A plain tag such as "pt-BR" or "zh-Hans" is named whole. Anything longer
  // would be read as made-up regions and variants, so only its first part is named.
  const plain = /^[a-z]{2,3}([-_][A-Za-z]{4})?([-_]([A-Z]{2}|\d{3}))?$/.test(code)
  return (plain ? nameOf(code) : null) ?? nameOf(code.split(/[-_]/)[0]) ?? code
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The short facts shown as chips on the "found" card. */
export function facts(found: Found): string[] {
  const out: string[] = []
  if (found.kind === 'playlist') {
    const item = itemWords(found.media)
    out.push(plural(found.entries.length, item.one, item.many))
    const known = found.entries.filter((e) => e.duration !== null)
    if (known.length > 0) {
      const total = known.reduce((sum, e) => sum + (e.duration ?? 0), 0)
      out.push(`${formatLength(total)} in total`)
    }
    if (found.upload_date) out.push(`Uploaded ${formatDate(found.upload_date)}`)
    return out
  }
  if (found.duration !== null) out.push(formatLength(found.duration))
  if (found.upload_date) out.push(`Uploaded ${formatDate(found.upload_date)}`)
  if (found.chapters !== null) out.push(found.chapters ? plural(found.chapters, 'chapter', 'chapters') : 'No chapters')
  if (found.subtitles.length > 0) out.push(`Subtitles: ${found.subtitles.map(languageName).join(', ')}`)
  return out
}

/**
 * How much bigger the download is than the one video the formats were read
 * from. 1 for a single video. For a playlist, the picked videos' total length
 * divided by that video's length, or the number picked when lengths are not known.
 */
export function sizeScale(found: Found, picked: boolean[]): number {
  if (found.kind !== 'playlist') return 1
  const chosen = found.entries.filter((e, i) => picked[i] && e.available)
  const sample = found.media?.duration
  if (sample && chosen.every((e) => e.duration !== null)) {
    return chosen.reduce((sum, e) => sum + (e.duration ?? 0), 0) / sample
  }
  return chosen.length
}

export function scaled(bytes: number | null, scale: number): number | null {
  return bytes === null ? null : Math.round(bytes * scale)
}

function pictureName(height: number): string {
  if (height >= 4320) return `8K · ${height}p`
  if (height >= 2160) return `4K · ${height}p`
  if (height === 1080) return 'Full HD · 1080p'
  if (height === 720) return 'HD · 720p'
  return `${height}p`
}

/** Title and subtitle for a picture quality card. */
export function qualityWords(option: QualityOption): { title: string; sub: string } {
  const h = option.height
  const fps = option.fps && option.fps >= 50 ? ` · ${Math.round(option.fps)} fps` : ''
  switch (option.id) {
    case '1080':
      return { title: 'Full HD', sub: `${h}p · great on TVs` }
    case '720':
      return { title: 'HD', sub: `${h}p · good on phones` }
    case '480':
      return { title: 'Small file', sub: `${h}p · saves space` }
    default:
      return { title: 'Best available', sub: h ? pictureName(h) + fps : 'The best the site offers' }
  }
}

export const CONTAINERS = [
  { id: 'mp4', title: 'MP4', sub: 'Plays on almost anything' },
  { id: 'mkv', title: 'MKV', sub: 'Holds every extra' },
  { id: 'webm', title: 'WebM', sub: 'Open format, no cover picture' },
] as const

export type Container = (typeof CONTAINERS)[number]['id']

const SOUND_WORDS: Record<SoundChoice, { title: string; sub: string }> = {
  mp3: { title: 'MP3', sub: 'Plays on everything' },
  m4a: { title: 'M4A', sub: 'Good for Apple devices' },
  opus: { title: 'Opus', sub: 'Small and modern' },
  flac: { title: 'FLAC', sub: 'Large files, no extra quality' },
}

export function soundWords(id: SoundChoice, original: boolean): { title: string; sub: string } {
  const words = SOUND_WORDS[id]
  return original ? { title: words.title, sub: 'The original, not converted' } : words
}

/** The note above the sound format cards, naming the original sound. */
export function soundNote(audio: AudioOptions): string {
  if (!audio.codec) return 'The site does not say which sound format it uses, so every choice here is converted.'
  const original = audio.kbps ? `${audio.codec}, ${audio.kbps} kbps` : audio.codec
  const anyOriginal = audio.choices.some((c) => c.original)
  return anyOriginal
    ? `The original sound is ${original}. Any other choice here is converted from it.`
    : `The original sound is ${original}. Every choice here is converted from it.`
}
