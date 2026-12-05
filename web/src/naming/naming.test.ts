import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CLEANUPS,
  DEFAULT_LAYOUT,
  SPLIT_LAYOUT,
  artistSpellings,
  cleanName,
  clashes,
  fixClashes,
  layoutLabel,
  pieceLabels,
  splitArtistTitle,
  tidyCapitals,
  treeLines,
  usableLayout,
  videoFiles,
  videoNames,
  withoutUploadExtras,
  yearInTitle,
  type Layout,
  type NamingContext,
  type NamingVideo,
} from './naming.ts'
import { safeName } from './safe.ts'

const AUDIO_PLAYLIST: NamingContext = {
  kind: 'audio',
  isPlaylist: true,
  canSplit: true,
  playlistTitle: 'Late Night Jazz Albums',
  playlistSize: 4,
  quality: '',
  extension: 'mp3',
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

    const names = videoNames(ALBUM, SPLIT, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, { [`${ALBUM.url}|song|2`]: 'Who knows' })
    expect(names.artist.value).toBe('Mara Lindqvist Trio')
    expect(names.title.value).toBe('Harbor Lights')
    expect(names.songs.map((s) => s.value)).toEqual(['low tide', 'Salt And Brass (Remastered)', 'Who knows'])
    expect(names.songs[2].manual).toBe(true)
    expect(names.year).toMatchObject({ value: '2024', changed: false })
    expect(names.yearFromUpload).toBe(true)
  })

  it('uses the channel as artist when asked, or when the title has no dash', () => {
    const channelFirst = videoNames(ALBUM, { ...SPLIT, source: 'channel' }, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    expect(channelFirst.artist.value).toBe('Blue Hour Records')
    expect(channelFirst.title.value).toBe('Mara Lindqvist Trio - Harbor Lights')
    const noDash = videoNames({ ...ALBUM, title: 'Paper Moons' }, SPLIT, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    expect(noDash.artist.value).toBe('Blue Hour Records')
  })
})

describe('files', () => {
  it('makes Artist / Album / 01 - Song with tags', () => {
    const names = videoNames(ALBUM, SPLIT, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const files = videoFiles(names, SPLIT, AUDIO_PLAYLIST)
    expect(files.map((f) => [...f.folders, f.name].join('/'))).toEqual([
      'Mara Lindqvist Trio/Harbor Lights/01 - low tide',
      'Mara Lindqvist Trio/Harbor Lights/02 - Salt And Brass (Remastered)',
      'Mara Lindqvist Trio/Harbor Lights/03 - Who Knows',
    ])
    // Tags keep what file names cannot have.
    expect(files[2].tags).toEqual({ title: 'Who Knows?', artist: 'Mara Lindqvist Trio', album: 'Harbor Lights', track: 3, tracks: 3, year: '2024' })
    expect(files[0].rawName).toBe('01 - 01. low tide')
  })

  it('keeps a video without chapters whole, and skips empty folders', () => {
    const plain = { ...ALBUM, chapters: [], uploadDate: null }
    const layout: Layout = { ...SPLIT, folders: [['year'], ['artist'], ['title']] }
    const files = videoFiles(videoNames(plain, layout, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {}), layout, AUDIO_PLAYLIST)
    expect(files).toHaveLength(1)
    expect([...files[0].folders, files[0].name].join('/')).toBe('Mara Lindqvist Trio/Harbor Lights/Harbor Lights')
    expect(files[0].tags.track).toBeNull()
  })

  it('builds names from any pieces, joined as asked', () => {
    const context: NamingContext = { ...AUDIO_PLAYLIST, kind: 'video', quality: '1080p' }
    const layout: Layout = { ...DEFAULT_LAYOUT, folders: [['playlist']], file: ['plnum', 'title', 'quality'], separator: '_' }
    const files = videoFiles(videoNames({ ...ALBUM, index: 3 }, layout, context, DEFAULT_CLEANUPS, {}), layout, context)
    expect([...files[0].folders, files[0].name].join('/')).toBe(
      'Late Night Jazz Albums/03_Mara Lindqvist Trio - Harbor Lights_1080p',
    )
    const movie: Layout = { ...DEFAULT_LAYOUT, folders: [['movie']], file: ['movie'] }
    const film = { ...ALBUM, title: "The Keeper's Daughter: A Film (1925)", releaseYear: '1925' }
    const movieFiles = videoFiles(videoNames(film, movie, context, DEFAULT_CLEANUPS, {}), movie, context)
    expect(movieFiles[0].name).toBe("The Keeper's Daughter A Film (1925) (1925)")
  })

  it('leaves out pieces that do not apply and falls back when the file row is empty', () => {
    const single: NamingContext = { ...AUDIO_PLAYLIST, isPlaylist: false }
    const layout = usableLayout({ ...DEFAULT_LAYOUT, file: ['plnum', 'track'] }, single)
    expect(layout.file).toEqual([])
    const files = videoFiles(videoNames(ALBUM, layout, single, DEFAULT_CLEANUPS, {}), layout, single)
    expect(files[0].name).toBe('Harbor Lights')
  })

  it('treats a remembered chapter layout as one file per video when the link has no chapters', () => {
    const plain: NamingContext = { ...AUDIO_PLAYLIST, kind: 'video', isPlaylist: false, canSplit: false, quality: '1080p' }
    const layout = usableLayout({ ...SPLIT, folders: [['artist'], ['song']], file: ['track', 'song', 'quality'] }, plain)
    expect(layout).toMatchObject({ split: false, folders: [['artist'], ['title']], file: ['title', 'quality'] })
    const files = videoFiles(videoNames({ ...ALBUM, chapters: [] }, layout, plain, DEFAULT_CLEANUPS, {}), layout, plain)
    expect(files[0].name).toBe('Mara Lindqvist Trio - Harbor Lights - 1080p')
    // Where chapters can apply, the layout is left as it is.
    expect(usableLayout({ ...SPLIT, file: ['track', 'song', 'quality'] }, { ...plain, canSplit: true }).split).toBe(true)
  })

  it('finds names that clash and fixes them', () => {
    const layout: Layout = { ...DEFAULT_LAYOUT, folders: [['artist']], file: ['artist'] }
    const video = (n: number): NamingVideo => ({ ...ALBUM, url: `u${n}`, index: n, title: `Mara Lindqvist Trio - Album ${n}` })
    const files = [video(1), video(2)].flatMap((v) => videoFiles(videoNames(v, layout, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {}), layout, AUDIO_PLAYLIST))
    expect(clashes(files)).toHaveLength(1)
    const fixed = fixClashes(layout, AUDIO_PLAYLIST)
    expect(fixed.file).toEqual(['plnum', 'artist', 'title'])
    expect(fixClashes({ ...SPLIT, file: ['song'] }, AUDIO_PLAYLIST).file).toEqual(['track', 'song'])
  })
})

describe('checks and previews', () => {
  it('spots one artist with two spellings', () => {
    const a = videoNames(ALBUM, SPLIT, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const b = videoNames({ ...ALBUM, url: 'b', title: 'MARA LINDQVIST TRIO - Northern Line' }, SPLIT, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const found = artistSpellings([a, b])
    expect(found?.use).toBe('Mara Lindqvist Trio')
    expect(found?.others.map((n) => n.artist.value)).toEqual(['MARA LINDQVIST TRIO'])
    expect(artistSpellings([a])).toBeNull()
  })

  it('offers a year written in the title', () => {
    expect(yearInTitle({ ...ALBUM, title: "The Keeper's Daughter (1925) [Full Silent Film]" }, '2019')).toBe('1925')
    expect(yearInTitle({ ...ALBUM, title: 'Something (2019)' }, '2019')).toBeNull()
  })

  it('draws the folder tree with each folder once and marks changes', () => {
    const names = videoNames(ALBUM, SPLIT, AUDIO_PLAYLIST, DEFAULT_CLEANUPS, {})
    const lines = treeLines('C:\\Music', videoFiles(names, SPLIT, AUDIO_PLAYLIST).slice(0, 2), 'mp3')
    expect(lines.map((l) => `${'  '.repeat(l.depth)}${l.text}${l.changed ? ' *' : ''}`)).toEqual([
      'C:\\Music',
      '  Mara Lindqvist Trio',
      '    Harbor Lights',
      '      01 - low tide.mp3 *',
      '      02 - Salt And Brass (Remastered).mp3 *',
    ])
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
