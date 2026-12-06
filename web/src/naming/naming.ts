// Steps 3 and 4: how folder and file names, and the details inside each file
// (the metadata), are built. Pure functions, so they are easy to test.
//
// Names start from what the link gave (titles, the channel, chapter titles),
// then the clean-ups and find-and-replace apply to every name, and anything
// typed by hand always wins. The details inside a file follow the names, unless
// something different was typed for them in step 4.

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

/** Details typed in step 4, by key (see tagKey). They change what a player shows, never a file name. */
export type TagEdits = Record<string, string>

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
  /** What one item is called on screen: "video", or "track" for a link with sound only. */
  item: { one: string; many: string }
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

/** A builder row: a folder by its position, or the file name. */
export type RowKey = number | 'file'

export interface PiecePlace {
  row: RowKey
  index: number
}

const rowAt = (layout: Pick<Layout, 'folders' | 'file'>, row: RowKey) => (row === 'file' ? layout.file : layout.folders[row])

/**
 * Moves a piece within its row or to another row, to just before `to.index`.
 * A row cannot hold the same piece twice, so that move is refused (null).
 * Returns the new rows and where the piece ended up.
 */
export function movePiece(
  layout: Pick<Layout, 'folders' | 'file'>,
  from: PiecePlace,
  to: PiecePlace,
): { folders: PieceId[][]; file: PieceId[]; at: PiecePlace } | null {
  const id = rowAt(layout, from.row)?.[from.index]
  const target = rowAt(layout, to.row)
  if (id === undefined || target === undefined) return null
  const same = from.row === to.row
  if (!same && target.includes(id)) return null
  const folders = layout.folders.map((row) => [...row])
  const next = { folders, file: [...layout.file] }
  const source = rowAt(next, from.row)
  source.splice(from.index, 1)
  const into = rowAt(next, to.row)
  const index = Math.max(0, Math.min(same && from.index < to.index ? to.index - 1 : to.index, into.length))
  into.splice(index, 0, id)
  return { ...next, at: { row: to.row, index } }
}

/** Moves a folder row to just before position `to` (the number of folders puts it last). Returns the rows and its new position. */
export function moveFolder(folders: PieceId[][], from: number, to: number): { folders: PieceId[][]; at: number } {
  const next = [...folders]
  const [row] = next.splice(from, 1)
  const at = Math.max(0, Math.min(to > from ? to - 1 : to, next.length))
  next.splice(at, 0, row)
  return { folders: next, at }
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
  /** The name after the clean-ups, before anything typed by hand. */
  auto: string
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
    const auto = asIs ? value : cleanName(value, cleanups, isSong)
    const finalValue = manual ? edits[key] : auto
    return { key, raw: value, auto, value: finalValue, manual, changed: finalValue !== value }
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
  /** The same folders and name in parts, so the names in them can be renamed where they show. */
  folderParts: Part[][]
  nameParts: Part[]
  /** The details inside the file, and the names they follow. */
  details: FileDetails
  tags: Tags
}

/**
 * A piece of a folder or file name. A "name" part is a name from the link that
 * can be typed over; "text" is fixed (numbers, dates, quality, the playlist);
 * "separator" joins two pieces.
 */
export type Part =
  | { type: 'name'; field: NameField | 'song'; name: Name }
  | { type: 'text'; text: string }
  | { type: 'separator'; text: string }

/** A detail inside the file: the name it follows, unless something else was typed for it. */
export interface Detail {
  key: string
  value: string
  /** The name it follows. */
  follows: string
  /** Typed in step 4, so it no longer follows the name. */
  typed: boolean
}

export interface FileDetails {
  title: Detail
  artist: Detail
  /** The album, for one file per chapter. */
  album: Detail | null
  track: number | null
  tracks: number | null
  year: Detail
}

export type TagField = 'title' | 'artist' | 'album' | 'year'

/** Details typed in step 4 are kept per video, and a song's title per chapter. */
export function tagKey(url: string, field: TagField | number): string {
  return typeof field === 'number' ? `${url}|tag|song|${field}` : `${url}|tag|${field}`
}

function detail(key: string, follows: string, typed: TagEdits): Detail {
  const own = Object.prototype.hasOwnProperty.call(typed, key)
  return { key, value: own ? typed[key] : follows, follows, typed: own }
}

/** The details inside one file. A chapter file's title is its song, and the video's title is the album. */
export function fileDetails(names: VideoNames, chapter: number | null, typed: TagEdits): FileDetails {
  const url = names.video.url
  const split = chapter !== null
  return {
    title: split ? detail(tagKey(url, chapter), names.songs[chapter].value, typed) : detail(tagKey(url, 'title'), names.title.value, typed),
    artist: detail(tagKey(url, 'artist'), names.artist.value, typed),
    album: split ? detail(tagKey(url, 'album'), names.title.value, typed) : null,
    track: split ? chapter + 1 : null,
    tracks: split ? names.songs.length : null,
    year: detail(tagKey(url, 'year'), names.year.value, typed),
  }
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

/** One piece as parts: the names in it can be renamed, the rest is fixed. */
function pieceParts(id: PieceId, names: VideoNames, chapter: number | null, values: Record<PieceId, string>): Part[] {
  const name = (field: NameField | 'song', n: Name): Part[] => (n.value.trim() ? [{ type: 'name', field, name: n }] : [])
  switch (id) {
    case 'artist':
      return name('artist', names.artist)
    case 'title':
      return name('title', names.title)
    case 'song':
      return chapter === null ? name('title', names.title) : name('song', names.songs[chapter])
    case 'year':
      return name('year', names.year)
    case 'movie':
      if (!names.year.value.trim()) return name('title', names.title)
      return [...name('title', names.title), { type: 'text', text: ' (' }, ...name('year', names.year), { type: 'text', text: ')' }]
    default:
      return values[id].trim() ? [{ type: 'text', text: values[id].trim() }] : []
  }
}

function rowParts(row: PieceId[], names: VideoNames, chapter: number | null, values: Record<PieceId, string>, separator: Separator): Part[] {
  const out: Part[] = []
  for (const id of row) {
    const parts = pieceParts(id, names, chapter, values)
    if (!parts.length) continue
    if (out.length) out.push({ type: 'separator', text: separator })
    out.push(...parts)
  }
  return out
}

/** The text a part shows, with the characters Windows does not allow left out, as in the saved name. */
export function partText(part: Part): string {
  const text = part.type === 'name' ? part.name.value.trim() : part.text
  return text.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
}

/** Every file a video becomes, with its folders, name and details. */
export function videoFiles(
  names: VideoNames,
  layout: Layout,
  context: NamingContext,
  typed: TagEdits = {},
): PlannedFile[] {
  const chapters = layout.split && names.songs.length > 0 ? names.songs.map((_, j) => j) : [null]
  return chapters.map((chapter) => {
    const values = pieceValues(names, chapter, context, false)
    const rawValues = pieceValues(names, chapter, context, true)
    const here = place(layout, values, values.title)
    const before = place(layout, rawValues, rawValues.title)
    const folderParts = layout.folders
      .map((row) => rowParts(row, names, chapter, values, layout.separator))
      .filter((parts) => parts.length)
    let nameParts = rowParts(fileRow(layout), names, chapter, values, layout.separator)
    if (!nameParts.length) nameParts = pieceParts('title', names, chapter, values)
    if (!nameParts.length) nameParts = [{ type: 'text', text: here.name }]
    const details = fileDetails(names, chapter, typed)
    const tags: Tags = {
      title: details.title.value,
      artist: details.artist.value,
      album: details.album?.value ?? '',
      track: details.track,
      tracks: details.tracks,
      year: details.year.value,
    }
    return {
      video: names.video,
      chapter,
      folders: here.folders,
      name: here.name,
      rawFolders: before.folders,
      rawName: before.name,
      folderParts,
      nameParts,
      details,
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

/** What the clash warning and the Download button say, from the files clashes() found. */
export function clashTitle(count: number): string {
  return count === 1 ? 'Two files would get the same name' : 'Some files would get the same name'
}

/** "Used twice: "Jack Straw.mp3"", naming up to three of the clashing files. */
export function clashNames(clashing: PlannedFile[], extension: string | null): string {
  const names = [...new Set(clashing.map((file) => filePath(file, extension).join('/')))]
  const shown = names.slice(0, 3).map((name) => `"${name}"`)
  const more = names.length > 3 ? ` and ${names.length - 3} more` : ''
  return `Used more than once: ${shown.join(', ')}${more}.`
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

/** Whether the layout uses a year, so the year check applies. */
export function usesYear(layout: Layout): boolean {
  return [...layout.folders, fileRow(layout)].some((row) => row.includes('year') || row.includes('movie'))
}

/** What a playlist's list leaves out of each video. */
export type DetailNeeded = 'chapters' | 'year' | 'date'

/** What the names need from each video's details, which a playlist's list leaves out: its chapters, year or upload date. */
export function detailsNeeded(layout: Layout): DetailNeeded[] {
  const pieces = [...layout.folders, fileRow(layout)].flat()
  const needed: DetailNeeded[] = []
  if (layout.split) needed.push('chapters')
  if (pieces.includes('year') || pieces.includes('movie')) needed.push('year')
  if (pieces.includes('date')) needed.push('date')
  return needed
}

/** Whether names need each video's details: its chapters, dates or year. */
export function needsDetails(layout: Layout): boolean {
  return detailsNeeded(layout).length > 0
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
// Step 3's file list
// ---------------------------------------------------------------------------

/** A line of step 3's file list: a folder, listed once where its first file is, or a file. */
export interface FileLine {
  depth: number
  isFile: boolean
  parts: Part[]
  file: PlannedFile
}

export function fileLines(files: PlannedFile[]): FileLine[] {
  const lines: FileLine[] = []
  let previous: string[] = []
  for (const file of files) {
    let differs = false
    file.folders.forEach((folder, d) => {
      if (differs || previous[d] !== folder) {
        differs = true
        lines.push({ depth: d + 1, isFile: false, parts: file.folderParts[d] ?? [], file })
      }
    })
    lines.push({ depth: file.folders.length + 1, isFile: true, parts: file.nameParts, file })
    previous = file.folders
  }
  return lines
}

