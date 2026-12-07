import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CLEANUPS,
  DEFAULT_LAYOUT,
  SPLIT_LAYOUT,
  artistSpellings,
  cleanName,
  clashes,
  detailsNeeded,
  fixClashes,
  layoutLabel,
  pieceLabels,
  splitArtistTitle,
  artistAndTitle,
  channelName,
  tidyCapitals,
  fileChanged,
  fileTree,
  filesIn,
  detailSource,
  folderFields,
  moreDetails,
  ownDetails,
  sharedDetails,
  typeDetail,
  moveFolder,
  movePiece,
  needsDetails,
  partText,
  tagKey,
  usableLayout,
  videoFiles,
  videoNames,
  withoutUploadExtras,
  yearInTitle,
  type Layout,
  type NamingContext,
  type NamingVideo,
  type Part,
} from './naming.ts'
import { safeName } from './safe.ts'
import cases from './cases.json'

const AUDIO_PLAYLIST: NamingContext = {
  kind: 'audio',
  isPlaylist: true,
  canSplit: true,
  playlistTitle: 'Late Night Jazz Albums',
  playlistSize: 4,
  quality: '',
  extension: 'mp3',
  item: { one: 'video', many: 'videos' },
}

const ALBUM: NamingVideo = {
  url: 'https://example.com/a',
  index: 1,
  title: 'Mara Lindqvist Trio - Harbor Lights (Full Album)',
  channel: 'Blue Hour Records',
  uploadDate: '2024-05-17',
  releaseYear: null,
  chapters: [
    { title: '01. low tide', start: 0, end: 200 },
    { title: '02. Salt And Brass (Remastered)', start: 200, end: 400 },
    { title: '03. Who Knows?', start: 400, end: 600 },
  ],
}

const SPLIT: Layout = { ...DEFAULT_LAYOUT, split: true, ...SPLIT_LAYOUT }

describe('names from the link', () => {
  it('drops upload extras and splits "Artist - Album"', () => {
    expect(withoutUploadExtras('Harbor Lights (Full Album)')).toBe('Harbor Lights')
    expect(withoutUploadExtras('Signal Box [Official Video] (HD)')).toBe('Signal Box')
    expect(withoutUploadExtras('Night Ferry [Live]')).toBe('Night Ferry [Live]')
    expect(splitArtistTitle(ALBUM.title)).toEqual({ artist: 'Mara Lindqvist Trio', title: 'Harbor Lights' })
    expect(splitArtistTitle('Paper Moons')).toBeNull()
  })

  it('cleans up names, and anything typed by hand wins', () => {
    expect(cleanName('01. low tide', DEFAULT_CLEANUPS, true)).toBe('low tide')
    expect(cleanName('2 Become 1', DEFAULT_CLEANUPS, true)).toBe('2 Become 1')
    expect(cleanName('01. low tide', DEFAULT_CLEANUPS, false)).toBe('01. low tide') // only song titles lose numbers
    const all = { numbers: true, brackets: true, capitals: true, replacements: [{ find: 'Brass', replace: 'Copper' }] }
    expect(cleanName('02. SALT AND Brass (Remastered)', all, true)).toBe('Salt And Copper')
    expect(tidyCapitals("HARBOR LIGHTS (live) o'clock")).toBe("Harbor Lights (Live) O'clock")

    const names = videoNames(ALBUM, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, { [`${ALBUM.url}|song|2`]: 'Who knows' })
    expect(names.artist.value).toBe('Mara Lindqvist Trio')
    expect(names.title.value).toBe('Harbor Lights')
    expect(names.songs.map((s) => s.value)).toEqual(['low tide', 'Salt And Brass (Remastered)', 'Who knows'])
    expect(names.songs[2].manual).toBe(true)
    expect(names.year).toMatchObject({ value: '2024', changed: false })
    expect(names.yearFromUpload).toBe(true)
  })

  it('uses the channel as artist when the title has no dash, or only a number before it', () => {
    const noDash = videoNames({ ...ALBUM, title: 'Paper Moons' }, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    expect([noDash.artist.value, noDash.title.value, noDash.artistFrom]).toEqual(['Blue Hour Records', 'Paper Moons', 'channel'])
    const numbered = videoNames({ ...ALBUM, title: '02 - Low Tide' }, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    expect([numbered.artist.value, numbered.title.value]).toEqual(['Blue Hour Records', '02 - Low Tide'])
  })

  it("drops ' - Topic' and keeps a Topic channel's titles whole", () => {
    const topic = { ...ALBUM, title: 'Iron Hymns - Remastered', channel: 'Steel Nation - Topic' }
    const names = videoNames(topic, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    expect([names.artist.value, names.title.value, names.artistFrom]).toEqual(['Steel Nation', 'Iron Hymns - Remastered', 'channel'])
    expect(channelName('Steel Nation - Topic')).toEqual({ name: 'Steel Nation', topic: true })
    expect(channelName('Topic Records')).toEqual({ name: 'Topic Records', topic: false })
  })

  it('reads "Album - Artist" the other way round when the channel is the artist', () => {
    const own = videoNames({ ...ALBUM, title: 'Iron Hymns - Steel Nation', channel: 'Steel Nation' }, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    expect([own.artist.value, own.title.value]).toEqual(['Steel Nation', 'Iron Hymns'])
  })

  it('keeps the channel and the whole title for video', () => {
    const video = artistAndTitle({ title: 'Steel Nation - Iron Hymns', channel: 'Steel Nation - Topic' }, { kind: 'video' })
    expect(video).toEqual({ artist: 'Steel Nation', title: 'Steel Nation - Iron Hymns', from: 'channel' })
  })
})

describe('files', () => {
  it('makes Artist / Album / 01 - Song with tags', () => {
    const names = videoNames(ALBUM, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const files = videoFiles(names, SPLIT, AUDIO_PLAYLIST)
    expect(files.map((f) => [...f.folders, f.name].join('/'))).toEqual([
      'Mara Lindqvist Trio/Harbor Lights/01 - low tide',
      'Mara Lindqvist Trio/Harbor Lights/02 - Salt And Brass (Remastered)',
      'Mara Lindqvist Trio/Harbor Lights/03 - Who Knows',
    ])
    // Tags keep what file names cannot have.
    expect(files[2].tags).toEqual({ title: 'Who Knows?', artist: 'Mara Lindqvist Trio', album: 'Harbor Lights', album_artist: 'Mara Lindqvist Trio', track: 3, tracks: 3, disc: '', year: '2024' })
    expect(files[0].rawName).toBe('01 - 01. low tide')
  })

  it('keeps a video without chapters whole, and skips empty folders', () => {
    const plain = { ...ALBUM, chapters: [], uploadDate: null }
    const layout: Layout = { ...SPLIT, folders: [['year'], ['artist'], ['title']] }
    const files = videoFiles(videoNames(plain, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {}), layout, AUDIO_PLAYLIST)
    expect(files).toHaveLength(1)
    expect([...files[0].folders, files[0].name].join('/')).toBe('Mara Lindqvist Trio/Harbor Lights/Harbor Lights')
    expect(files[0].tags.track).toBeNull()
  })

  it('builds names from any pieces, joined as asked', () => {
    const context: NamingContext = { ...AUDIO_PLAYLIST, kind: 'video', quality: '1080p' }
    const layout: Layout = { ...DEFAULT_LAYOUT, folders: [['playlist']], file: ['plnum', 'title', 'quality'], separator: '_' }
    const files = videoFiles(videoNames({ ...ALBUM, index: 3 }, context, DEFAULT_CLEANUPS, {}), layout, context)
    expect([...files[0].folders, files[0].name].join('/')).toBe(
      'Late Night Jazz Albums/03_Mara Lindqvist Trio - Harbor Lights_1080p',
    )
    const movie: Layout = { ...DEFAULT_LAYOUT, folders: [['movie']], file: ['movie'] }
    const film = { ...ALBUM, title: "The Keeper's Daughter: A Film (1925)", releaseYear: '1925' }
    const movieFiles = videoFiles(videoNames(film, context, DEFAULT_CLEANUPS, {}), movie, context)
    expect(movieFiles[0].name).toBe("The Keeper's Daughter A Film (1925) (1925)")
  })

  it('leaves out pieces that do not apply and falls back when the file row is empty', () => {
    const single: NamingContext = { ...AUDIO_PLAYLIST, isPlaylist: false }
    const layout = usableLayout({ ...DEFAULT_LAYOUT, file: ['plnum', 'track'] }, single)
    expect(layout.file).toEqual([])
    const files = videoFiles(videoNames(ALBUM, single, DEFAULT_CLEANUPS, {}), layout, single)
    expect(files[0].name).toBe('Harbor Lights')
  })

  it('treats a remembered chapter layout as one file per video when the link has no chapters', () => {
    const plain: NamingContext = { ...AUDIO_PLAYLIST, kind: 'video', isPlaylist: false, canSplit: false, quality: '1080p' }
    const layout = usableLayout({ ...SPLIT, folders: [['artist'], ['song']], file: ['track', 'song', 'quality'] }, plain)
    expect(layout).toMatchObject({ split: false, folders: [['artist'], ['title']], file: ['title', 'quality'] })
    const files = videoFiles(videoNames({ ...ALBUM, chapters: [] }, plain, DEFAULT_CLEANUPS, {}), layout, plain)
    expect(files[0].name).toBe('Mara Lindqvist Trio - Harbor Lights - 1080p')
    // Where chapters can apply, the layout is left as it is.
    expect(usableLayout({ ...SPLIT, file: ['track', 'song', 'quality'] }, { ...plain, canSplit: true }).split).toBe(true)
  })

  it('finds names that clash and fixes them', () => {
    const layout: Layout = { ...DEFAULT_LAYOUT, folders: [['artist']], file: ['artist'] }
    const video = (n: number): NamingVideo => ({ ...ALBUM, url: `u${n}`, index: n, title: `Mara Lindqvist Trio - Album ${n}` })
    const files = [video(1), video(2)].flatMap((v) => videoFiles(videoNames(v, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {}), layout, AUDIO_PLAYLIST))
    expect(clashes(files)).toHaveLength(1)
    const fixed = fixClashes(layout, AUDIO_PLAYLIST)
    expect(fixed.file).toEqual(['plnum', 'artist', 'title'])
    expect(fixClashes({ ...SPLIT, file: ['song'] }, AUDIO_PLAYLIST).file).toEqual(['track', 'song'])
  })
})

describe('checks and previews', () => {
  it('spots one artist with two spellings', () => {
    const a = videoNames(ALBUM, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const b = videoNames({ ...ALBUM, url: 'b', title: 'MARA LINDQVIST TRIO - Northern Line' }, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const found = artistSpellings([a, b])
    expect(found?.use).toBe('Mara Lindqvist Trio')
    expect(found?.others.map((n) => n.artist.value)).toEqual(['MARA LINDQVIST TRIO'])
    expect(artistSpellings([a])).toBeNull()
  })

  it('offers a year written in the title', () => {
    expect(yearInTitle({ ...ALBUM, title: "The Keeper's Daughter (1925) [Full Silent Film]" }, '2019')).toBe('1925')
    expect(yearInTitle({ ...ALBUM, title: 'Something (2019)' }, '2019')).toBeNull()
  })

  it('lists each folder once, in parts that can be renamed, with the files inside it', () => {
    const names = videoNames(ALBUM, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const files = videoFiles(names, SPLIT, AUDIO_PLAYLIST).slice(0, 2)
    // A second album by the same artist goes in the same folder.
    const other = videoNames({ ...ALBUM, url: 'https://example.com/b', title: 'Mara Lindqvist Trio - Low Tides (Full Album)' }, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const tree = fileTree([...files, ...videoFiles(other, SPLIT, AUDIO_PLAYLIST).slice(0, 1)])
    const text = (parts: Part[]) => parts.map((p) => (p.type === 'name' ? `[${partText(p)}]` : partText(p))).join('')
    expect(tree.files).toEqual([])
    expect(tree.folders.map((f) => text(f.parts))).toEqual(['[Mara Lindqvist Trio]'])
    const [artist] = tree.folders
    expect(artist.folders.map((f) => [f.depth, text(f.parts)])).toEqual([
      [1, '[Harbor Lights]'],
      [1, '[Low Tides]'],
    ])
    expect(artist.folders[0].files.map((f) => text(f.nameParts))).toEqual(['01 - [low tide]', '02 - [Salt And Brass (Remastered)]'])
    expect(filesIn(artist)).toHaveLength(3)
  })

  it('words layouts by media type', () => {
    expect(layoutLabel({ ...SPLIT }, pieceLabels('audio', true))).toBe('Artist  /  Album  /  01 - Song')
    expect(layoutLabel({ ...SPLIT }, pieceLabels('video', true))).toBe('Channel  /  Title  /  01 - Chapter title')
  })

  it('makes safe names', () => {
    expect(safeName('Who Knows?')).toBe('Who Knows')
    expect(safeName('AC/DC: Live.')).toBe('ACDC Live')
    expect(safeName('con')).toBe('con (video)')
    expect(safeName('  ')).toBe('Untitled')
  })
})

describe('moving pieces and folders', () => {
  const rows = { folders: [['artist'], ['title']] as Layout['folders'], file: ['track', 'song'] as Layout['file'] }

  it('moves a piece within its row', () => {
    expect(movePiece(rows, { row: 'file', index: 1 }, { row: 'file', index: 0 })).toEqual({
      folders: rows.folders,
      file: ['song', 'track'],
      at: { row: 'file', index: 0 },
    })
    expect(movePiece(rows, { row: 'file', index: 0 }, { row: 'file', index: 2 })?.file).toEqual(['song', 'track'])
  })

  it('moves a piece to another row, but never twice into one row', () => {
    const moved = movePiece(rows, { row: 0, index: 0 }, { row: 1, index: 0 })
    expect(moved?.folders).toEqual([[], ['artist', 'title']])
    expect(moved?.at).toEqual({ row: 1, index: 0 })
    expect(movePiece({ ...rows, folders: [['title'], ['title']] }, { row: 0, index: 0 }, { row: 1, index: 1 })).toBeNull()
  })

  it('moves folders up and down', () => {
    expect(moveFolder([['artist'], ['title'], ['year']], 2, 0)).toEqual({ folders: [['year'], ['artist'], ['title']], at: 0 })
    expect(moveFolder([['artist'], ['title'], ['year']], 0, 3)).toEqual({ folders: [['title'], ['year'], ['artist']], at: 2 })
  })
})

describe('details inside the file', () => {
  it('follow the names until something else is typed, without changing the file name', () => {
    const names = videoNames(ALBUM, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const [first] = videoFiles(names, SPLIT, AUDIO_PLAYLIST)
    expect(first.details.title).toMatchObject({ value: 'low tide', follows: 'low tide', typed: false })
    expect(first.tags).toMatchObject({ title: 'low tide', artist: 'Mara Lindqvist Trio', album: 'Harbor Lights', track: 1 })

    const typed = { [tagKey(ALBUM.url, 'title', 0)]: 'Low Tide (Intro)', [tagKey(ALBUM.url, 'album')]: 'Harbor Lights (Deluxe)' }
    const [changed, second] = videoFiles(names, SPLIT, AUDIO_PLAYLIST, typed)
    expect(changed.details.title).toMatchObject({ value: 'Low Tide (Intro)', follows: 'low tide', typed: true })
    expect(changed.tags).toMatchObject({ title: 'Low Tide (Intro)', album: 'Harbor Lights (Deluxe)' })
    expect(changed.name).toBe(first.name)
    expect(changed.folders).toEqual(first.folders)
    // The album is the album's: every song has it. The title is the song's own.
    expect(second.tags).toMatchObject({ title: 'Salt And Brass (Remastered)', album: 'Harbor Lights (Deluxe)' })
    expect(fileChanged(changed)).toBe(true)
    expect(fileChanged(first)).toBe(false)
  })

  it('say where each comes from, and keep a song\'s artist apart from the album artist', () => {
    const video = { ...ALBUM, genre: 'Jazz', description: 'Recorded live.' }
    const names = videoNames(video, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const [first, second] = videoFiles(names, SPLIT, AUDIO_PLAYLIST)
    const d = first.details
    expect(ownDetails(d).map((x) => [x.field, detailSource(x)])).toEqual([
      ['title', 'Same as the name'],
      ['artist', 'Same as the name'],
    ])
    expect(sharedDetails(d).map((x) => [x.field, x.value, detailSource(x)])).toEqual([
      ['album', 'Harbor Lights', 'Same as the name'],
      ['albumArtist', 'Mara Lindqvist Trio', 'Same as the artist'],
      ['year', '2024', 'From the upload date'],
      ['genre', 'Jazz', 'From the site'],
      ['disc', '', 'Empty: one disc'],
    ])
    expect(moreDetails(d).map((x) => [x.field, x.value, detailSource(x)])).toEqual([
      ['comment', ALBUM.url, 'The link it came from'],
      ['description', 'Recorded live.', 'From the video'],
    ])
    expect(folderFields(d)).toEqual(['album', 'albumArtist', 'year', 'genre', 'disc'])

    // "feat." on one song leaves the album artist and the other songs as they were.
    const typed = typeDetail({}, second.details.artist, 'Mara Lindqvist Trio feat. Ines')
    const [, featured] = videoFiles(names, SPLIT, AUDIO_PLAYLIST, typed)
    expect(featured.tags).toMatchObject({ artist: 'Mara Lindqvist Trio feat. Ines', album_artist: 'Mara Lindqvist Trio' })
    expect(videoFiles(names, SPLIT, AUDIO_PLAYLIST, typed)[0].tags.artist).toBe('Mara Lindqvist Trio')
    // Typing the value it follows joins it back.
    expect(typeDetail(typed, featured.details.artist, 'Mara Lindqvist Trio')).toEqual({})
  })

  it('send the genre, comment and description only when they were changed, as yt-dlp writes them', () => {
    const names = videoNames(ALBUM, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const [first] = videoFiles(names, SPLIT, AUDIO_PLAYLIST)
    expect(first.tags).toMatchObject({ genre: undefined, comment: undefined, description: undefined, disc: '' })
    expect(detailSource(first.details.description)).toBe("The video's own, kept as it is")
    const typed = {
      ...typeDetail({}, first.details.comment, ''),
      ...typeDetail({}, first.details.genre, 'Jazz'),
      ...typeDetail({}, first.details.disc!, '1/2'),
    }
    const [changed] = videoFiles(names, SPLIT, AUDIO_PLAYLIST, typed)
    // An emptied comment is sent empty, which takes the link out of the file.
    expect(changed.tags).toMatchObject({ comment: '', genre: 'Jazz', disc: '1/2', description: undefined })
  })

  it('for one file per video: the artist and year are its own, and say where they come from', () => {
    const plain = { ...AUDIO_PLAYLIST }
    const names = videoNames({ ...ALBUM, chapters: [] }, plain, DEFAULT_CLEANUPS, {})
    const [file] = videoFiles(names, DEFAULT_LAYOUT, plain)
    expect(ownDetails(file.details).map((x) => [x.field, detailSource(x)])).toEqual([
      ['title', 'Same as the name'],
      ['artist', 'From the title'],
      ['year', 'From the upload date'],
      ['genre', 'Empty: the site gives none'],
    ])
    expect(sharedDetails(file.details)).toEqual([])
    expect(folderFields(file.details)).toEqual(['artist', 'genre'])
    expect(file.tags).toMatchObject({ album: '', album_artist: '', disc: '' })
    // A playlist's list has no dates: the year waits for yt-dlp, which writes the upload date.
    const unread = videoNames({ ...ALBUM, chapters: null, uploadDate: null }, plain, DEFAULT_CLEANUPS, {})
    const [listed] = videoFiles(unread, DEFAULT_LAYOUT, plain)
    expect([listed.details.year.value, detailSource(listed.details.year)]).toEqual(['', 'Empty here: the upload date is written'])
    expect(listed.tags.year).toBe('')
  })
})

// The server names a watched channel's new videos itself (server/frostbyte/naming.py).
// Both check these cases, so the two name files the same way.
describe("what names need from each video's details", () => {
  it('needs nothing for names the playlist list gives', () => {
    expect(detailsNeeded(DEFAULT_LAYOUT)).toEqual([])
    expect(needsDetails({ ...DEFAULT_LAYOUT, folders: [['artist'], ['playlist']], file: ['plnum', 'title', 'quality'] })).toBe(false)
  })

  it('needs the chapters for one file per chapter, and the year or date when a name uses one', () => {
    expect(detailsNeeded({ ...DEFAULT_LAYOUT, split: true, ...SPLIT_LAYOUT })).toEqual(['chapters'])
    expect(detailsNeeded({ ...DEFAULT_LAYOUT, folders: [['year']] })).toEqual(['year'])
    expect(detailsNeeded({ ...DEFAULT_LAYOUT, file: ['movie'] })).toEqual(['year'])
    expect(detailsNeeded({ ...DEFAULT_LAYOUT, split: true, folders: [['date']], file: ['movie', 'song'] })).toEqual([
      'chapters',
      'year',
      'date',
    ])
    expect(needsDetails({ ...DEFAULT_LAYOUT, file: ['date', 'title'] })).toBe(true)
  })
})

describe('the cases the server shares', () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      const context: NamingContext = {
        kind: c.context.kind as 'video' | 'audio',
        isPlaylist: true,
        canSplit: true,
        playlistTitle: c.context.playlistTitle,
        playlistSize: c.context.playlistSize,
        item: { one: 'video', many: 'videos' },
        quality: c.context.quality,
        extension: null,
      }
      const layout = usableLayout(c.layout as Layout, context)
      const names = videoNames(c.video as NamingVideo, context, c.cleanups, {})
      const files = videoFiles(names, layout, context).map((f) => ({ chapter: f.chapter, folders: f.folders, name: f.name, tags: f.tags }))
      expect(files).toEqual(c.files)
    })
  }
})
