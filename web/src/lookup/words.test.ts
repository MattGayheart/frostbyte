import { describe, expect, it } from 'vitest'
import type { Found, MediaOptions } from '../api.ts'
import { DEFAULT_CHOICE, fitChoice } from './choice.ts'
import {
  aboutSize,
  cleanLink,
  facts,
  formatClock,
  formatDate,
  formatLength,
  formatSize,
  qualityWords,
  sizeScale,
  soundNote,
} from './words.ts'

const MEDIA: MediaOptions = {
  duration: 100,
  qualities: [
    { id: 'best', height: 2160, fps: 60, bytes: 1000 },
    { id: '720', height: 720, fps: 30, bytes: 300 },
  ],
  audio: {
    codec: 'Opus',
    kbps: 160,
    choices: [
      { id: 'mp3', original: false, bytes: 50 },
      { id: 'm4a', original: false, bytes: 40 },
      { id: 'opus', original: true, bytes: 30 },
      { id: 'flac', original: false, bytes: 200 },
    ],
  },
  formats: [],
  subtitles: [],
}

const VIDEO: Found = {
  kind: 'video',
  url: 'https://example.com/v',
  site: 'Youtube',
  title: 'Restoring a Sailboat',
  channel: 'Harbor Light Workshop',
  thumbnail: null,
  duration: 2538,
  upload_date: '2026-03-14',
  chapters: 9,
  subtitles: ['en', 'es'],
  entries: [],
  media: MEDIA,
  details: null,
}

const PLAYLIST: Found = {
  ...VIDEO,
  kind: 'playlist',
  duration: null,
  chapters: null,
  subtitles: [],
  upload_date: null,
  entries: [
    { index: 1, title: 'One', channel: null, duration: 100, url: 'a', available: true },
    { index: 2, title: 'Two', channel: null, duration: 300, url: 'b', available: true },
    { index: 3, title: '[Private video]', channel: null, duration: null, url: 'c', available: false },
  ],
}

describe('cleanLink', () => {
  it('accepts web links and adds https:// when it is missing', () => {
    expect(cleanLink('  https://youtu.be/abc ')).toBe('https://youtu.be/abc')
    expect(cleanLink('youtube.com/watch?v=abc')).toBe('https://youtube.com/watch?v=abc')
  })

  it('refuses anything that is not a web link', () => {
    for (const text of ['', 'cool video about boats', 'ftp://example.com/x', 'https://localhost', 'javascript:alert(1)']) {
      expect(cleanLink(text)).toBeNull()
    }
  })
})

describe('wording', () => {
  it('sizes', () => {
    expect(formatSize(3_100_000_000)).toBe('3.1 GB')
    expect(formatSize(820_400_000)).toBe('820 MB')
    expect(formatSize(433_081)).toBe('433 KB')
    expect(aboutSize(null)).toBe('Size not known')
    expect(aboutSize(410_000_000)).toBe('About 410 MB')
  })

  it('lengths and dates', () => {
    expect(formatLength(2538)).toBe('42 min 18 s')
    expect(formatLength(4920)).toBe('1 h 22 min')
    expect(formatLength(19)).toBe('19 s')
    expect(formatLength(3600)).toBe('1 h')
    expect(formatClock(2468)).toBe('41:08')
    expect(formatClock(3723)).toBe('1:02:03')
    expect(formatDate('2026-03-14')).toBe('14 Mar 2026')
  })

  it('facts for a video', () => {
    expect(facts(VIDEO)).toEqual(['42 min 18 s', 'Uploaded 14 Mar 2026', '9 chapters', 'Subtitles: English, Spanish'])
    expect(facts({ ...VIDEO, chapters: 0, subtitles: [] })).toContain('No chapters')
    expect(facts({ ...VIDEO, chapters: 1 })).toContain('1 chapter')
  })

  it('facts for a playlist', () => {
    expect(facts(PLAYLIST)).toEqual(['3 videos', '6 min 40 s in total'])
  })

  it('quality cards', () => {
    expect(qualityWords(MEDIA.qualities[0])).toEqual({ title: 'Best available', sub: '4K · 2160p · 60 fps' })
    expect(qualityWords({ id: 'best', height: 1080, fps: 30, bytes: 1 })).toEqual({
      title: 'Best available',
      sub: 'Full HD · 1080p',
    })
    expect(qualityWords(MEDIA.qualities[1])).toEqual({ title: 'HD', sub: '720p · good on phones' })
    expect(qualityWords({ id: '480', height: 360, fps: null, bytes: 1 }).sub).toBe('360p · saves space')
    expect(qualityWords({ id: 'best', height: null, fps: null, bytes: null }).sub).toBe('The best the site offers')
  })

  it('names the original sound', () => {
    expect(soundNote(MEDIA.audio!)).toBe('The original sound is Opus, 160 kbps. Any other choice here is converted from it.')
    const vorbis = { ...MEDIA.audio!, codec: 'Vorbis', kbps: null, choices: MEDIA.audio!.choices.map((c) => ({ ...c, original: false })) }
    expect(soundNote(vorbis)).toBe('The original sound is Vorbis. Every choice here is converted from it.')
    expect(soundNote({ ...vorbis, codec: null })).toMatch(/does not say/)
  })
})

describe('sizeScale', () => {
  it('is 1 for a single video', () => {
    expect(sizeScale(VIDEO, [])).toBe(1)
  })

  it('follows the picked videos of a playlist, by length', () => {
    expect(sizeScale(PLAYLIST, [true, true, true])).toBe(4) // 400 s picked, sizes read from 100 s
    expect(sizeScale(PLAYLIST, [true, false, false])).toBe(1)
    expect(sizeScale(PLAYLIST, [false, false, false])).toBe(0)
  })

  it('counts videos when lengths are not known', () => {
    const unknown = { ...PLAYLIST, entries: PLAYLIST.entries.map((e) => ({ ...e, duration: null })) }
    expect(sizeScale(unknown, [true, true, false])).toBe(2)
  })
})

describe('fitChoice', () => {
  it('keeps choices the new link offers and clears the exact format', () => {
    const next = fitChoice({ ...DEFAULT_CHOICE, quality: '720', exact: '137' }, MEDIA)
    expect(next).toEqual({ ...DEFAULT_CHOICE, quality: '720', exact: null })
  })

  it('falls back where the new link does not offer a choice', () => {
    expect(fitChoice({ ...DEFAULT_CHOICE, quality: '1080' }, MEDIA).quality).toBe('best')
    expect(fitChoice(DEFAULT_CHOICE, { ...MEDIA, qualities: [] }).kind).toBe('audio')
    expect(fitChoice({ ...DEFAULT_CHOICE, kind: 'audio' }, { ...MEDIA, audio: null }).kind).toBe('video')
  })
})

describe('languageName', () => {
  it('names languages, including codes with a site-specific ending', async () => {
    const { languageName } = await import('./words.ts')
    expect(languageName('en')).toBe('English')
    expect(languageName('nl-3qLcwtbWM-Y')).toBe('Dutch')
    expect(languageName('xx-nonsense!')).toBe('xx-nonsense!')
  })
})

describe('download progress words', () => {
  it('names finishing steps as yt-dlp reports them', async () => {
    const { stepWords, timeLeft } = await import('./progress.ts')
    expect(stepWords('ExtractAudio')).toBe('Converting the sound')
    expect(stepWords('FFmpegExtractAudio')).toBe('Converting the sound')
    expect(stepWords('FixupM3u8')).toBe('Tidying the file')
    expect(stepWords('SomethingNew')).toBe('Finishing')
    expect(timeLeft(20)).toBe('20 s left')
    expect(timeLeft(65)).toBe('1 min left')
    expect(timeLeft(3900)).toBe('1 h 5 min left')
  })
})

describe('split download words', () => {
  it("names FrostByte's own steps and counts split files", async () => {
    const { jobLine, stepWords } = await import('./progress.ts')
    expect(stepWords('Split 3/8')).toBe('Splitting into chapters: 3 of 8')
    expect(stepWords('Tags')).toBe('Writing the tags')
    const job = {
      id: 'a', title: 'Harbor Lights', what: 'Audio · MP3', state: 'done' as const, percent: 100, speed: null, eta: null,
      step: null, file: 'C:\\Music\\Mara\\Harbor Lights\\01 - Low Tide.mp3', files: 8, problem: null, retry_at: null, retries: 0, held: false,
    }
    expect(jobLine(job)).toBe('Audio · MP3 · 8 files in C:\\Music\\Mara\\Harbor Lights')
  })
})
