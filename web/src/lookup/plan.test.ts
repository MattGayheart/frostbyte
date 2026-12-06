import { describe, expect, it } from 'vitest'
import { DEFAULT_LAYOUT, SPLIT_LAYOUT, type Layout } from '../naming/naming.ts'
import { MANY_TO_READ, slowReading } from './plan.ts'

const VIDEOS = { one: 'video', many: 'videos' }

describe('reading many videos', () => {
  it('says nothing when the names need nothing more than the list, however many there are', () => {
    expect(slowReading(DEFAULT_LAYOUT, 1218, VIDEOS)).toBeNull()
  })

  it('says nothing for a few videos', () => {
    expect(slowReading({ ...DEFAULT_LAYOUT, folders: [['year']] }, MANY_TO_READ, VIDEOS)).toBeNull()
  })

  it('says why it takes a while, and how to skip it', () => {
    expect(slowReading({ ...DEFAULT_LAYOUT, folders: [['year']] }, 1218, VIDEOS)).toBe(
      "Your names use each video's year, which the playlist's list leaves out, so FrostByte looks up all 1218 videos " +
        'on the site first, 3 at a time. That takes a while, and so many lookups in a row can make the site ask ' +
        'FrostByte to prove it is not a robot. To download straight away, take the year out of the names in step 3.',
    )
  })

  it('names everything the names need', () => {
    const layout: Layout = { ...DEFAULT_LAYOUT, split: true, ...SPLIT_LAYOUT, folders: [['date'], ['movie']] }
    const words = slowReading(layout, 51, { one: 'track', many: 'tracks' }) ?? ''
    expect(words).toContain("Your names use each track's chapters, year and upload date,")
    expect(words).toContain('looks up all 51 tracks')
    expect(words).toContain('pick "One file per track" and take the year and the date out of the names in step 3.')
  })
})
