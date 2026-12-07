import { describe, expect, it } from 'vitest'
import {
  agoWords,
  checkWords,
  everyProblem,
  everySeconds,
  everyWords,
  filterText,
  filterWords,
  foundWords,
  nextAt,
  timeOfDay,
  untilWords,
  watchFilters,
  watchLink,
} from './watching.ts'

describe('how often a watch checks', () => {
  it('reads plainly', () => {
    expect(everyWords({ count: 1, unit: 'days' })).toBe('every day')
    expect(everyWords({ count: 6, unit: 'hours' })).toBe('every 6 hours')
    expect(everyWords({ count: 1, unit: 'months' })).toBe('every month')
  })

  it('counts months as 30 days and years as 365, as the server does', () => {
    expect(everySeconds({ count: 1, unit: 'months' })).toBe(30 * 86400)
    expect(everySeconds({ count: 2, unit: 'years' })).toBe(2 * 365 * 86400)
  })

  it('is every 15 minutes at the most often, and a whole number', () => {
    expect(everyProblem('14', 'minutes')).toContain('15 minutes')
    expect(everyProblem('15', 'minutes')).toBeNull()
    expect(everyProblem('1', 'hours')).toBeNull()
    expect(everyProblem('', 'hours')).toContain('whole number')
    expect(everyProblem('1.5', 'hours')).toContain('whole number')
    expect(everyProblem('0', 'days')).toContain('whole number')
    expect(everyProblem('11', 'years')).toContain('10 years')
  })

  it('says how long ago and how long until', () => {
    expect(agoWords(30)).toBe('just now')
    expect(agoWords(10 * 60)).toBe('10 minutes ago')
    expect(agoWords(3600)).toBe('1 hour ago')
    expect(untilWords(5 * 3600 + 100)).toBe('in 5 hours')
    expect(untilWords(-20)).toBe('any moment now')
    expect(untilWords(8 * 86400)).toBe('in 1 week')
  })
})

describe('watchLink', () => {
  it('watches a YouTube channel through its Videos tab', () => {
    expect(watchLink('https://www.youtube.com/@Wanderer')).toBe('https://www.youtube.com/@Wanderer/videos')
    expect(watchLink('https://youtube.com/@wanderer/')).toBe('https://youtube.com/@wanderer/videos')
    expect(watchLink('https://m.youtube.com/channel/UC123')).toBe('https://m.youtube.com/channel/UC123/videos')
  })

  it('leaves tabs, playlists and other sites alone', () => {
    for (const url of [
      'https://www.youtube.com/@wanderer/streams',
      'https://www.youtube.com/@wanderer/videos',
      'https://www.youtube.com/playlist?list=PLabc',
      'https://example.com/@wanderer',
    ]) {
      expect(watchLink(url)).toBe(url)
    }
  })
})

describe('a set time to check', () => {
  it('is the next time the clock says it', () => {
    const morning = new Date(2026, 5, 1, 9, 0).getTime()
    expect(nextAt('18:30', morning)).toBe(new Date(2026, 5, 1, 18, 30).getTime() / 1000)
    expect(nextAt('08:00', morning)).toBe(new Date(2026, 5, 2, 8, 0).getTime() / 1000)
    expect(nextAt('09:00', morning)).toBe(new Date(2026, 5, 2, 9, 0).getTime() / 1000)
    expect(timeOfDay(new Date(2026, 5, 1, 7, 5).getTime() / 1000)).toBe('07:05')
  })

  it('is said with how often', () => {
    const six = new Date(2026, 5, 1, 18, 0).getTime() / 1000
    expect(checkWords({ count: 1, unit: 'days' }, null)).toBe('every day')
    expect(checkWords({ count: 1, unit: 'days' }, six)).toMatch(/^every day at 6:00\s?PM$/i)
    expect(checkWords({ count: 2, unit: 'hours' }, six)).toMatch(/^every 2 hours from 6:00\s?PM$/i)
  })
})

describe('only some new videos', () => {
  it('reads the words and minutes typed', () => {
    expect(watchFilters(null)).toEqual({ filters: null, problem: null })
    expect(watchFilters({ words: ' Trip, road trip ,, trip', longer: '' }).filters).toEqual({ words: ['Trip', 'road trip'], longer_than: null })
    expect(watchFilters({ words: '', longer: ' 10 ' }).filters).toEqual({ words: [], longer_than: 10 })
    expect(watchFilters({ words: ' , ', longer: '' }).problem).toBe('Type some words or a length, or switch "Only some new videos" off.')
    for (const bad of ['0', '1.5', 'ten', '-3']) expect(watchFilters({ words: 'a', longer: bad }).problem).toBe('Type the minutes as a whole number, such as 10.')
    expect(watchFilters({ words: '', longer: '1441' }).problem).toBe('Type 1440 minutes (a day) at the most.')
    expect(watchFilters({ words: 'x'.repeat(101), longer: '' }).problem).toBe('Keep each word or phrase to 100 letters.')
    expect(watchFilters({ words: Array.from({ length: 21 }, (_, i) => `w${i}`).join(','), longer: '' }).problem).toBe(
      'Type 20 words or phrases at the most.',
    )
  })

  it('puts filters already set back in the boxes', () => {
    expect(filterText(null)).toBeNull()
    expect(filterText({ words: ['a', 'b c'], longer_than: null })).toEqual({ words: 'a, b c', longer: '' })
    expect(filterText({ words: [], longer_than: 5 })).toEqual({ words: '', longer: '5' })
  })

  it('says what a watch keeps, and what it left out', () => {
    expect(filterWords({ words: ['live'], longer_than: null })).toBe('Only titles with “live”')
    expect(filterWords({ words: ['a', 'b', 'c'], longer_than: 1 })).toBe('Only titles with “a”, “b” or “c”, longer than 1 minute')
    expect(filterWords({ words: [], longer_than: 20 })).toBe('Only videos longer than 20 minutes')
    expect(foundWords({ count: 2 }, 'just now')).toBe('Found 2 new just now')
    expect(foundWords({ count: 3, left_out: 1 }, 'just now')).toBe('Found 3 new just now, 1 left out by the filters')
    expect(foundWords({ count: 2, left_out: 2 }, 'just now')).toBe('Found 2 new just now, all left out by the filters')
  })
})
