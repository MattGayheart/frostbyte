// Step 3 and the "Check the names" screen: how folder and file names, and the
// tags inside each file, are built. Pure functions, so they are easy to test.
//
// Names start from what the link gave (titles, the channel, chapter titles),
// then the clean-ups and find-and-replace apply to every name, and anything
// typed by hand always wins.

import type { Chapter, Tags } from '../api.ts'
import { safeName } from './safe.ts'

export type PieceId = 'artist' | 'title' | 'movie' | 'track' | 'song' | 'year' | 'date' | 'playlist' | 'plnum' | 'quality'
export type Separator = ' - ' | '_' | ' '
export type Source = 'title' | 'channel'

export interface Layout {
  /** One file per chapter instead of one file per video. */
  split: boolean
  /** Where artist and album come from, for audio. */
  source: Source
  /** Folder rows, outermost first. Each row joins its pieces. */
  folders: PieceId[][]
  file: PieceId[]
  separator: Separator
}

export interface Cleanups {
  numbers: boolean
  brackets: boolean
  capitals: boolean
  replacements: { find: string; replace: string }[]
}

/** Names typed by hand, by key (see nameKey). */
export type Edits = Record<string, string>

export const DEFAULT_LAYOUT: Layout = { split: false, source: 'title', folders: [], file: ['title'], separator: ' - ' }
export const SPLIT_LAYOUT: Pick<Layout, 'folders' | 'file'> = { folders: [['artist'], ['title']], file: ['track', 'song'] }
export const DEFAULT_CLEANUPS: Cleanups = { numbers: true, brackets: false, capitals: false, replacements: [] }

/** A video as naming sees it: the details when they are known, otherwise what the playlist listed. */
export interface NamingVideo {
  url: string
  /** Its number in the playlist, from 1. */
  index: number
  title: string
  channel: string | null
  uploadDate: string | null
  releaseYear: string | null
  /** Null until the video's details are looked up. */
  chapters: Chapter[] | null
}

export interface NamingContext {
  kind: 'video' | 'audio'
  isPlaylist: boolean
  /** Whether "One file per chapter" can apply: a playlist, or a video with chapters. */
  canSplit: boolean
  playlistTitle: string
  /** How many videos the playlist has, for the width of "Number in playlist". */
  playlistSize: number
  /** "1080p", for the Quality piece. */
  quality: string
  /** The file extension, when it is known in advance. */
  extension: string | null
}

// ---------------------------------------------------------------------------
// Pieces and layouts
// ---------------------------------------------------------------------------

/** Piece names. Wording follows the media type: Artist, Album and Song for audio. */
export function pieceLabels(kind: 'video' | 'audio', split: boolean): Record<PieceId, string> {
  const audio = kind === 'audio'
  const title = audio && split ? 'Album' : 'Title'
  return {
    artist: audio ? 'Artist' : 'Channel',
    title,
    movie: `${title} (Year)`,
    track: audio ? 'Track number' : 'Chapter number',
    song: audio ? 'Song' : 'Chapter title',
    year: 'Year',
    date: 'Date',
    playlist: 'Playlist',
    plnum: 'Number in playlist',
    quality: 'Quality',
  }
}

const ALL_PIECES: PieceId[] = ['artist', 'title', 'movie', 'track', 'song', 'year', 'date', 'playlist', 'plnum', 'quality']

/** The pieces that make sense here. */
export function availablePieces(layout: Layout, context: NamingContext): PieceId[] {
  return ALL_PIECES.filter((id) => {
    if (id === 'track' || id === 'song') return layout.split
    if (id === 'playlist' || id === 'plnum') return context.isPlaylist
    if (id === 'quality') return context.kind === 'video'
    return true
  })
}

/**
 * The layout as it applies here, with pieces that do not apply left out. A
 * remembered "One file per chapter" on a link without chapters becomes one file
 * per video: the chapter title stands for the title, as it does for a playlist
 * video without chapters, and the chapter number goes. The rest is kept.
 */
export function usableLayout(layout: Layout, context: NamingContext): Layout {
  const whole = layout.split && !context.canSplit ? perVideo(layout) : layout
  const ok = new Set(availablePieces(whole, context))
  return {
    ...whole,
    folders: whole.folders.map((row) => row.filter((id) => ok.has(id))),
    file: whole.file.filter((id) => ok.has(id)),
  }
}

/** A chapter layout as one file per video. */
function perVideo(layout: Layout): Layout {
  const row = (pieces: PieceId[]) => {
    const out: PieceId[] = []
    for (const id of pieces) {
      const now = id === 'song' ? 'title' : id
      if (now !== 'track' && !out.includes(now)) out.push(now)
    }
    return out
  }
  return { ...layout, split: false, folders: layout.folders.map(row), file: row(layout.file) }
}

/** The file row actually used: an empty one falls back to the title, or track and song. */
export function fileRow(layout: Layout): PieceId[] {
  if (layout.file.length) return layout.file
  return layout.split ? ['track', 'song'] : ['title']
}

export interface Recipe {
  label: string
  folders: PieceId[][]
  file: PieceId[]
}

/** "Artist  /  Title  /  01 - Song", for recipes and the layout reminder. */
export function layoutLabel(layout: Pick<Layout, 'folders' | 'file' | 'separator'>, labels: Record<PieceId, string>): string {
  const word = (id: PieceId) => (id === 'track' || id === 'plnum' ? '01' : labels[id])
  return [...layout.folders.filter((row) => row.length), layout.file]
    .map((row) => row.map(word).join(layout.separator))
    .join('  /  ')
}

/** Ready-made layouts to start from. */
export function recipes(layout: Layout, context: NamingContext): Recipe[] {
  const labels = pieceLabels(context.kind, layout.split)
  const make = (folders: PieceId[][], file: PieceId[], prefix = ''): Recipe => ({
    label: prefix + layoutLabel({ folders, file, separator: ' - ' }, labels),
    folders,
    file,
  })
  if (layout.split) {
    return [
      make([['artist'], ['title']], ['track', 'song']),
      make([['year'], ['artist'], ['title']], ['track', 'song']),
      make([['artist', 'title']], ['track', 'song']),
      make([], ['artist', 'title', 'track', 'song']),
    ]
  }
  const out = [
    make([], ['title']),
    make([['artist']], ['title']),
    make([], ['date', 'title']),
    make([['movie']], ['movie'], 'Movie:  '),
  ]
  if (context.isPlaylist) out.push(make([['playlist']], ['plnum', 'title']))
  return out
}

export function sameRows(a: Pick<Layout, 'folders' | 'file'>, b: Pick<Layout, 'folders' | 'file'>): boolean {
  return JSON.stringify([a.folders, a.file]) === JSON.stringify([b.folders, b.file])
}

// ---------------------------------------------------------------------------
// Names from what the link gave
// ---------------------------------------------------------------------------

// Bracketed extras that say how something was uploaded, not what it is called.
const UPLOAD_EXTRAS =
  /\s*[([](?:full album|full ep|complete album|official (?:music |lyric )?video|official audio|official visuali[sz]er|lyrics?(?: video)?|audio|visuali[sz]er|hd|hq|4k|1080p|720p)(?:\s*[,/]?\s*(?:hd|hq|4k|1080p|720p|remastered))?[)\]]/gi
const TRAILING_EXTRAS = /\s*[-|–—]\s*(?:full album|full ep|complete album)\s*$/i

/** Drops extras such as "(Full Album)" or "[Official Video]". */
export function withoutUploadExtras(text: string): string {
  const out = text.replace(UPLOAD_EXTRAS, '').replace(TRAILING_EXTRAS, '').replace(/\s+/g, ' ').trim()
  return out || text.trim()
}

/** "Artist - Album" split into its parts, or null when the title has no dash between them. */
export function splitArtistTitle(title: string): { artist: string; title: string } | null {
  const match = /^(.+?)\s+[-–—]\s+(.+)$/.exec(withoutUploadExtras(title))
  if (!match) return null
  return { artist: match[1].trim(), title: match[2].trim() }
}

/** Whether artist and album come from the video title (audio only). */
export function fromTitle(layout: Layout, context: NamingContext): boolean {
  return context.kind === 'audio' && layout.source === 'title'
}

export interface RawNames {
  artist: string
  title: string
  year: string
  /** True when the year is the upload year, which is often not the release year. */
  yearFromUpload: boolean
  songs: string[]
}

export function rawNames(video: NamingVideo, layout: Layout, context: NamingContext): RawNames {
  const channel = video.channel?.trim() || 'Unknown'
  const parsed = fromTitle(layout, context) ? splitArtistTitle(video.title) : null
  const year = video.releaseYear ?? video.uploadDate?.slice(0, 4) ?? ''
  return {
    artist: parsed ? parsed.artist : channel,
    title: parsed ? parsed.title : withoutUploadExtras(video.title),
    year,
    yearFromUpload: !video.releaseYear && year !== '',
    songs: (video.chapters ?? []).map((c) => c.title),
  }
}

// ---------------------------------------------------------------------------
// Clean-ups, replacements and hand edits
// ---------------------------------------------------------------------------

// "03. Low Tide", "1 - Paper Moons", "07) Signal Box". A number without a mark after it
// ("2 Become 1") is part of the name, so it stays.
const LEADING_NUMBER = /^\s*\d{1,3}\s*[.\-)\]:]+\s*/
const IN_BRACKETS = /\s*[([][^)\]]*[)\]]/g

/** "HARBOR LIGHTS" and "low tide" become "Harbor Lights" and "Low Tide". */
export function tidyCapitals(text: string): string {
  return text.toLowerCase().replace(/(^|[\s\-([/"])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
}

export function cleanName(raw: string, cleanups: Cleanups, isSong: boolean): string {
  let text = raw
  if (cleanups.numbers && isSong) text = text.replace(LEADING_NUMBER, '')
  if (cleanups.brackets) text = text.replace(IN_BRACKETS, '')
  if (cleanups.capitals) text = tidyCapitals(text)
  for (const { find, replace } of cleanups.replacements) {
    if (find) text = text.split(find).join(replace)
  }
  return text.replace(/\s+/g, ' ').trim()
}

export type NameField = 'artist' | 'title' | 'year'

/** Hand edits are kept per video, and artist and album per source, so switching back finds them again. */
export function nameKey(url: string, field: NameField | number, source: Source): string {
  if (typeof field === 'number') return `${url}|song|${field}`
  return field === 'year' ? `${url}|year` : `${url}|${field}|${source}`
}

export interface Name {
  key: string
  raw: string
  value: string
  /** Typed by hand. */
  manual: boolean
  changed: boolean
}

export interface VideoNames {
  video: NamingVideo
  artist: Name
  title: Name
  year: Name
  yearFromUpload: boolean
  songs: Name[]
}

export function videoNames(
  video: NamingVideo,
  layout: Layout,
  context: NamingContext,
  cleanups: Cleanups,
  edits: Edits,
): VideoNames {
  const raw = rawNames(video, layout, context)
  const name = (key: string, value: string, isSong: boolean, asIs = false): Name => {
    const manual = Object.prototype.hasOwnProperty.call(edits, key)
    const finalValue = manual ? edits[key] : asIs ? value : cleanName(value, cleanups, isSong)
    return { key, raw: value, value: finalValue, manual, changed: finalValue !== value }
  }
  return {
    video,
    artist: name(nameKey(video.url, 'artist', layout.source), raw.artist, false),
    title: name(nameKey(video.url, 'title', layout.source), raw.title, false),
    year: name(nameKey(video.url, 'year', layout.source), raw.year, false, true),
    yearFromUpload: raw.yearFromUpload,
    songs: raw.songs.map((song, j) => name(nameKey(video.url, j, layout.source), song, true)),
  }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export interface PlannedFile {
  video: NamingVideo
  /** The chapter, when the video is split. */
  chapter: number | null
  folders: string[]
  name: string
  /** The same file's folders and name with no clean-ups or hand edits, to mark what changed. */
  rawFolders: string[]
  rawName: string
  tags: Tags
}

const pad = (n: number, of: number) => String(n).padStart(Math.max(2, String(of).length), '0')

function pieceValues(names: VideoNames, chapter: number | null, context: NamingContext, raw: boolean) {
  const pick = (n: Name) => (raw ? n.raw : n.value)
  const title = pick(names.title)
  const year = pick(names.year)
  const songs = names.songs
  return {
    artist: pick(names.artist),
    title,
    movie: year ? `${title} (${year})` : title,
    track: chapter === null ? '' : pad(chapter + 1, songs.length),
    // A video without chapters stays whole: its song is its title.
    song: chapter === null ? title : pick(songs[chapter]),
    year,
    date: names.video.uploadDate ?? '',
    playlist: context.playlistTitle,
    plnum: pad(names.video.index, context.playlistSize),
    quality: context.quality,
  } satisfies Record<PieceId, string>
}

/** Each piece's value for a video's first file, shown beside "+ Add" as an example. */
export function pieceExamples(names: VideoNames, layout: Layout, context: NamingContext): Record<PieceId, string> {
  return pieceValues(names, layout.split && names.songs.length ? 0 : null, context, false)
}

function join(row: PieceId[], values: Record<PieceId, string>, separator: Separator): string {
  return row
    .map((id) => values[id].trim())
    .filter(Boolean)
    .join(separator)
}

/** The folders and name for one file. Empty folder rows are skipped. */
function place(layout: Layout, values: Record<PieceId, string>, fallback: string) {
  const folders = layout.folders
    .map((row) => join(row, values, layout.separator))
    .filter(Boolean)
    .map(safeName)
  const name = safeName(join(fileRow(layout), values, layout.separator) || fallback)
  return { folders, name }
}

/** Every file a video becomes, with its folders, name and tags. */
export function videoFiles(names: VideoNames, layout: Layout, context: NamingContext): PlannedFile[] {
  const chapters = layout.split && names.songs.length > 0 ? names.songs.map((_, j) => j) : [null]
  return chapters.map((chapter) => {
    const values = pieceValues(names, chapter, context, false)
    const rawValues = pieceValues(names, chapter, context, true)
    const here = place(layout, values, values.title)
    const before = place(layout, rawValues, rawValues.title)
    const split = chapter !== null
    const tags: Tags = {
      title: split ? values.song : values.title,
      artist: values.artist,
      album: split ? values.title : '',
      track: split ? chapter + 1 : null,
      tracks: split ? names.songs.length : null,
      year: values.year,
    }
    return {
      video: names.video,
      chapter,
      folders: here.folders,
      name: here.name,
      rawFolders: before.folders,
      rawName: before.name,
      tags,
    }
  })
}

export function filePath(file: Pick<PlannedFile, 'folders' | 'name'>, extension: string | null): string[] {
  return [...file.folders, file.name + (extension ? `.${extension}` : '')]
}

/** Files that would get the same name as an earlier one (Windows does not tell capitals apart). */
export function clashes(files: PlannedFile[]): PlannedFile[] {
  const seen = new Set<string>()
  const out: PlannedFile[] = []
  for (const file of files) {
    const key = [...file.folders, file.name].join('/').toLowerCase()
    if (seen.has(key)) out.push(file)
    seen.add(key)
  }
  return out
}

/** "Fix it for me": add what tells the files apart to the file name. */
export function fixClashes(layout: Layout, context: NamingContext): Layout {
  const file = fileRow(layout)
  if (layout.split) {
    return { ...layout, file: [...file.filter((id) => id !== 'track' && id !== 'song'), 'track', 'song'] }
  }
  const next = [...file]
  if (context.isPlaylist && !next.includes('plnum')) next.unshift('plnum')
  if (!next.includes('title')) next.push('title')
  return { ...layout, file: next }
}

/**
 * Which of a video's names its folders and file names use. Any other name only
 * goes into the details inside the file (when that extra is on). `whole` is a
 * video saved as one file, whose "Chapter title" or "Song" piece is its title.
 */
export function namesUsed(layout: Layout, whole: boolean): Record<NameField, boolean> {
  const used = new Set([...layout.folders.flat(), ...fileRow(layout)])
  return {
    artist: used.has('artist'),
    title: used.has('title') || used.has('movie') || (whole && used.has('song')),
    year: used.has('year') || used.has('movie'),
  }
}

/** Whether the layout uses a year, so the year check applies. */
export function usesYear(layout: Layout): boolean {
  return [...layout.folders, fileRow(layout)].some((row) => row.includes('year') || row.includes('movie'))
}

/** Whether names need each video's details: its chapters, dates or year. */
export function needsDetails(layout: Layout): boolean {
  return layout.split || [...layout.folders, fileRow(layout)].some((row) => row.some((id) => ['year', 'date', 'movie'].includes(id)))
}

/** A year written in the title in brackets, such as "(1925)", when it differs from the one in use. */
export function yearInTitle(video: NamingVideo, year: string): string | null {
  const match = /[([]((?:18|19|20)\d\d)[)\]]/.exec(video.title)
  return match && match[1] !== year ? match[1] : null
}

/** Artists that differ only in capitals or spacing, which would make two folders. */
export function artistSpellings(all: VideoNames[]): { use: string; others: VideoNames[] } | null {
  const groups = new Map<string, VideoNames[]>()
  for (const names of all) {
    const key = names.artist.value.trim().replace(/\s+/g, ' ').toLowerCase()
    groups.set(key, [...(groups.get(key) ?? []), names])
  }
  for (const group of groups.values()) {
    const use = group[0].artist.value
    const others = group.filter((n) => n.artist.value !== use)
    if (others.length) return { use, others }
  }
  return null
}

// ---------------------------------------------------------------------------
// The folder tree preview
// ---------------------------------------------------------------------------

export interface TreeLine {
  text: string
  depth: number
  isFile: boolean
  changed: boolean
}

/**
 * The folder tree for some files, under the save folder. A folder is listed
 * once, where its first file is. changed marks names that differ from the
 * name the link gave.
 */
export function treeLines(root: string, files: PlannedFile[], extension: string | null): TreeLine[] {
  const lines: TreeLine[] = [{ text: root, depth: 0, isFile: false, changed: false }]
  let previous: string[] = []
  for (const file of files) {
    const path = filePath(file, extension)
    const rawPath = filePath({ folders: file.rawFolders, name: file.rawName }, extension)
    let differs = false
    path.forEach((part, d) => {
      const isFile = d === path.length - 1
      const changed = part !== rawPath[d]
      if (isFile) {
        lines.push({ text: part, depth: d + 1, isFile: true, changed })
      } else if (differs || previous[d] !== part) {
        differs = true
        lines.push({ text: part, depth: d + 1, isFile: false, changed })
      }
    })
    previous = path.slice(0, -1)
  }
  return lines
}
