// Step 3: how folder and file names, and the details inside each file (the
// metadata), are built. Pure functions, so they are easy to test.
//
// Names start from what the link gave (titles, the channel, chapter titles),
// then the clean-ups and find-and-replace apply to every name, and anything
// typed by hand always wins. The details inside a file follow the names, or
// what the site gave, unless something different was typed for them in a
// file's or folder's editor.

import type { Chapter, Tags } from '../api.ts'
import { safeName } from './safe.ts'

export type PieceId = 'artist' | 'title' | 'movie' | 'track' | 'song' | 'year' | 'date' | 'playlist' | 'plnum' | 'quality'
export type Separator = ' - ' | '_' | ' '

export interface Layout {
  /** One file per chapter instead of one file per video. */
  split: boolean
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

/** Details typed in a file's or folder's editor, by key (see tagKey). They change what a player shows, never a file name. */
export type TagEdits = Record<string, string>

export const DEFAULT_LAYOUT: Layout = { split: false, folders: [], file: ['title'], separator: ' - ' }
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
  /** The genre, on the few sites that give one. Unknown until the details are looked up. */
  genre?: string | null
  /** The description the site gives, which yt-dlp writes into the file. Unknown until the details are looked up. */
  description?: string | null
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

// YouTube's automatic channels for an artist's music are called "Artist - Topic".
const TOPIC = /\s+[-–—]\s+topic$/i

/** The channel's name without YouTube's " - Topic", and whether it had it. */
export function channelName(channel: string | null): { name: string; topic: boolean } {
  const name = channel?.trim() || 'Unknown'
  const topic = TOPIC.test(name)
  return { name: topic ? name.replace(TOPIC, '') : name, topic }
}

const sameName = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Artist and album (or song) for audio, worked out from each video:
 * - a "Topic" channel's titles are only the name, so the channel is the artist;
 * - "Artist - Album" is split in two, or "Album - Artist" when the channel is the second part;
 * - otherwise (no dash, or only a number before it, like "02 - Song") the channel is the artist.
 * Video keeps the channel as the artist and the whole title.
 */
export function artistAndTitle(
  video: Pick<NamingVideo, 'title' | 'channel'>,
  context: Pick<NamingContext, 'kind'>,
): { artist: string; title: string; from: 'title' | 'channel' } {
  const channel = channelName(video.channel)
  const parsed = context.kind === 'audio' && !channel.topic ? splitArtistTitle(video.title) : null
  if (parsed && /\p{L}/u.test(parsed.artist)) {
    if (sameName(parsed.title, channel.name) && !sameName(parsed.artist, channel.name)) {
      return { artist: parsed.title, title: parsed.artist, from: 'title' }
    }
    return { artist: parsed.artist, title: parsed.title, from: 'title' }
  }
  return { artist: channel.name, title: withoutUploadExtras(video.title), from: 'channel' }
}

export interface RawNames {
  artist: string
  title: string
  year: string
  /** True when the year is the upload year, which is often not the release year. */
  yearFromUpload: boolean
  /** Whether the artist was read from an "Artist - Title" title, or is the channel. */
  artistFrom: 'title' | 'channel'
  songs: string[]
}

export function rawNames(video: NamingVideo, context: NamingContext): RawNames {
  const found = artistAndTitle(video, context)
  const year = video.releaseYear ?? video.uploadDate?.slice(0, 4) ?? ''
  return {
    artist: found.artist,
    title: found.title,
    year,
    yearFromUpload: !video.releaseYear && year !== '',
    artistFrom: found.from,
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

/** Hand edits are kept per video. */
export function nameKey(url: string, field: NameField | number): string {
  return typeof field === 'number' ? `${url}|song|${field}` : `${url}|${field}`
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
  artistFrom: 'title' | 'channel'
  songs: Name[]
}

export function videoNames(
  video: NamingVideo,
  context: NamingContext,
  cleanups: Cleanups,
  edits: Edits,
): VideoNames {
  const raw = rawNames(video, context)
  const name = (key: string, value: string, isSong: boolean, asIs = false): Name => {
    const manual = Object.prototype.hasOwnProperty.call(edits, key)
    const auto = asIs ? value : cleanName(value, cleanups, isSong)
    const finalValue = manual ? edits[key] : auto
    return { key, raw: value, auto, value: finalValue, manual, changed: finalValue !== value }
  }
  return {
    video,
    artist: name(nameKey(video.url, 'artist'), raw.artist, false),
    title: name(nameKey(video.url, 'title'), raw.title, false),
    year: name(nameKey(video.url, 'year'), raw.year, false, true),
    yearFromUpload: raw.yearFromUpload,
    artistFrom: raw.artistFrom,
    songs: raw.songs.map((song, j) => name(nameKey(video.url, j), song, true)),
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

/** What a detail is when nothing was typed for it, which its note says. */
export type DetailFrom =
  /** A name in the folder and file names: renaming it changes the detail too. */
  | 'name'
  /** The artist's name, as the album artist follows it. */
  | 'artist'
  | 'channel'
  /** Read from the video's title, such as the artist in "Artist - Title". */
  | 'title'
  | 'upload'
  | 'release'
  /** The link the file came from. */
  | 'link'
  /** Given by the site, such as a genre or a description. */
  | 'site'
  /** Nothing yet: no genre, one disc. */
  | 'none'
  /** The site's own, which is not known until the video is read: its description, or its upload date. */
  | 'unread'

/** A detail inside the file: what it follows, unless something else was typed for it. */
export interface Detail {
  field: TagField
  key: string
  value: string
  /** What it is with nothing typed: the name it follows, or what the site gave. */
  follows: string
  from: DetailFrom
  /** Typed in an editor, so it no longer follows. */
  typed: boolean
}

export interface FileDetails {
  title: Detail
  /** The artist of this song. A chapter file's artist can differ from the album's ("feat."). */
  artist: Detail
  /** The album, for one file per chapter. */
  album: Detail | null
  albumArtist: Detail | null
  track: number | null
  tracks: number | null
  /** The disc number, for one file per chapter. */
  disc: Detail | null
  year: Detail
  genre: Detail
  comment: Detail
  description: Detail
}

export type TagField = 'title' | 'artist' | 'album' | 'albumArtist' | 'year' | 'genre' | 'disc' | 'comment' | 'description'

/**
 * Where a typed detail is kept. The ones a song has for itself (title, artist,
 * comment, description) are kept per chapter, the album's (album, album
 * artist, year, genre, disc) per video, so all its songs share them.
 */
export function tagKey(url: string, field: TagField, chapter: number | null = null): string {
  return chapter === null ? `${url}|tag|${field}` : `${url}|tag|${field}|${chapter}`
}

/** The details a file has for itself, shown first in its editor. */
export function ownDetails(d: FileDetails): Detail[] {
  return d.album ? [d.title, d.artist] : [d.title, d.artist, d.year, d.genre]
}

/** The details every song of an album shares: a change to one changes them all. Empty for one file per video. */
export function sharedDetails(d: FileDetails): Detail[] {
  return d.album ? ([d.album, d.albumArtist, d.year, d.genre, d.disc].filter(Boolean) as Detail[]) : []
}

/** The details kept behind "More details". */
export function moreDetails(d: FileDetails): Detail[] {
  return [d.comment, d.description]
}

/** The details a folder can set for every file in it: those an album shares, or for single videos, the artist and genre. */
export function folderFields(d: FileDetails): TagField[] {
  return d.album ? ['album', 'albumArtist', 'year', 'genre', 'disc'] : ['artist', 'genre']
}

/** Whether a file has anything typed by hand: in its name, or in the details inside it. */
export function fileChanged(file: PlannedFile): boolean {
  const d = file.details
  return (
    file.nameParts.some((p) => p.type === 'name' && p.name.manual) ||
    [...ownDetails(d), ...sharedDetails(d), ...moreDetails(d)].some((detail) => detail.typed)
  )
}

/** The note under a detail that follows something: where its value comes from. */
export function detailSource(d: Detail): string {
  switch (d.from) {
    case 'name':
      return 'Same as the name'
    case 'artist':
      return 'Same as the artist'
    case 'channel':
      return 'From the channel'
    case 'title':
      return 'From the title'
    case 'upload':
      return 'From the upload date'
    case 'release':
      return 'From the release date'
    case 'link':
      return 'The link it came from'
    case 'site':
      return d.field === 'description' ? 'From the video' : 'From the site'
    case 'unread':
      return d.field === 'year' ? 'Empty here: the upload date is written' : "The video's own, kept as it is"
    case 'none':
      return d.field === 'disc' ? 'Empty: one disc' : 'Empty: the site gives none'
  }
}

/** Typing the value it follows joins a detail back to it; anything else is kept for it. */
export function typeDetail(tags: TagEdits, d: Detail, value: string): TagEdits {
  const next = { ...tags }
  if (value === d.follows) delete next[d.key]
  else next[d.key] = value
  return next
}

function detail(field: TagField, key: string, follows: string, from: DetailFrom, typed: TagEdits): Detail {
  const own = Object.prototype.hasOwnProperty.call(typed, key)
  return { field, key, value: own ? typed[key] : follows, follows, from, typed: own }
}

/**
 * The details inside one file. A chapter file's title is its song, and the
 * video's title is the album. A detail follows a name when that name is in the
 * folder or file names, so renaming it there changes the detail too.
 */
export function fileDetails(names: VideoNames, chapter: number | null, typed: TagEdits, layout: Layout = DEFAULT_LAYOUT): FileDetails {
  const url = names.video.url
  const split = chapter !== null
  const pieces = new Set([...layout.folders.flat(), ...fileRow(layout)])
  const own = (field: TagField) => tagKey(url, field, chapter)
  const shared = (field: TagField) => tagKey(url, field)
  const artistFrom: DetailFrom = pieces.has('artist') ? 'name' : names.artistFrom
  // A playlist's list has no dates: the year is empty until the video is read, and yt-dlp writes the upload date.
  const read = names.video.uploadDate !== null || names.video.releaseYear !== null
  const yearFrom: DetailFrom =
    pieces.has('year') || pieces.has('movie')
      ? 'name'
      : !names.year.value
        ? read
          ? 'none'
          : 'unread'
        : names.yearFromUpload
          ? 'upload'
          : 'release'
  const genre = names.video.genre?.trim() ?? ''
  const description = names.video.description ?? null
  return {
    title: split ? detail('title', own('title'), names.songs[chapter].value, 'name', typed) : detail('title', own('title'), names.title.value, 'name', typed),
    artist: detail('artist', own('artist'), names.artist.value, artistFrom, typed),
    album: split ? detail('album', shared('album'), names.title.value, pieces.has('title') || pieces.has('movie') ? 'name' : 'title', typed) : null,
    albumArtist: split ? detail('albumArtist', shared('albumArtist'), names.artist.value, 'artist', typed) : null,
    track: split ? chapter + 1 : null,
    tracks: split ? names.songs.length : null,
    disc: split ? detail('disc', shared('disc'), '', 'none', typed) : null,
    year: detail('year', shared('year'), names.year.value, yearFrom, typed),
    genre: detail('genre', shared('genre'), genre, genre ? 'site' : 'none', typed),
    comment: detail('comment', own('comment'), url, 'link', typed),
    description: detail('description', own('description'), description ?? '', description === null ? 'unread' : description ? 'site' : 'none', typed),
  }
}

/**
 * What is sent to be written into the file. The genre, the link as a comment
 * and the description are written by yt-dlp already, so they are sent only
 * when something else was typed; sent empty, they are taken out of the file.
 */
export function fileTags(d: FileDetails): Tags {
  const typed = (detail: Detail) => (detail.typed ? detail.value : undefined)
  return {
    title: d.title.value,
    artist: d.artist.value,
    album: d.album?.value ?? '',
    album_artist: d.albumArtist?.value ?? '',
    track: d.track,
    tracks: d.tracks,
    disc: d.disc?.value ?? '',
    year: d.year.value,
    genre: typed(d.genre),
    comment: typed(d.comment),
    description: typed(d.description),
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
    const details = fileDetails(names, chapter, typed, layout)
    const tags = fileTags(details)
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

/** A folder in step 3's list, with the folders and files inside it. */
export interface FileFolder {
  /** Its path inside the save location, which tells it apart. */
  id: string
  /** 0 for a folder right in the save location. */
  depth: number
  /** Its name in parts, from its first file, so the names in it can be renamed. */
  parts: Part[]
  folders: FileFolder[]
  files: PlannedFile[]
}

/** Tells a file apart from the others: its video and chapter. */
export function fileId(file: PlannedFile): string {
  return `${file.video.url}#${file.chapter ?? ''}`
}

/**
 * The files as a tree of folders, in the order they come. Names that differ only
 * in capitals stay two folders, as a Mac or Linux computer would make them; the
 * artist-spelling check offers to make them one.
 */
export function fileTree(files: PlannedFile[]): { folders: FileFolder[]; files: PlannedFile[] } {
  const root = { folders: [] as FileFolder[], files: [] as PlannedFile[] }
  for (const file of files) {
    let here = root
    file.folders.forEach((name, d) => {
      const id = file.folders.slice(0, d + 1).join('/')
      let folder = here.folders.find((f) => f.id === id)
      if (!folder) {
        folder = { id, depth: d, parts: file.folderParts[d] ?? [{ type: 'text', text: name }], folders: [], files: [] }
        here.folders.push(folder)
      }
      here = folder
    })
    here.files.push(file)
  }
  return root
}

/** Every file in a folder and the folders inside it. */
export function filesIn(folder: FileFolder): PlannedFile[] {
  return [...folder.folders.flatMap(filesIn), ...folder.files]
}

