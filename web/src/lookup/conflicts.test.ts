import { describe, expect, it } from 'vitest'
import type { DownloadPlan, FileCheck } from '../api.ts'
import { applyChoices, checkKey, choiceFor, planFileCount, unresolved } from './conflicts.ts'

const chapter = (name: string, start: number) => ({ start, end: start + 30, folders: ['Mara', 'Harbor Lights'], name, tags: null })

const PLAN: DownloadPlan = {
  kind: 'audio',
  quality: 'best',
  container: 'mp4',
  sound: 'mp3',
  exact: null,
  extras: { details: true, cover: true, subtitles: false, subtitle_languages: [], chapters: false, sponsors: false, sponsor_segments: [] },
  place: null,
  items: [
    { url: 'https://example.com/a', title: 'Song', folders: [], name: 'Song', tags: null, chapters: [] },
    {
      url: 'https://example.com/album',
      title: 'Album',
      folders: [],
      name: 'Album',
      tags: null,
      chapters: [chapter('01 - Low Tide', 0), chapter('02 - Who Knows', 30)],
    },
  ],
}

const there = (item: number, chapterIndex: number | null, name: string): FileCheck => ({
  item,
  chapter: chapterIndex,
  title: name,
  file: `${name}.mp3`,
  there: true,
  free_name: `${name} (2)`,
  earlier: [],
})

describe('choices for files already there', () => {
  const song = there(0, null, 'Song')
  const low = there(1, 0, '01 - Low Tide')
  const who = there(1, 1, '02 - Who Knows')
  const before: FileCheck = { ...there(0, null, 'Song'), there: false, free_name: null }

  it('needs a choice for every file in the way, but not for a link saved before', () => {
    expect(unresolved([song, low, before], {})).toBe(2)
    expect(choiceFor(before, {})).toBe('again')
    expect(unresolved([song, low], { [checkKey(song)]: 'skip', [checkKey(low)]: 'both' })).toBe(0)
  })

  it('applies Replace, Keep both and Skip to whole videos and to chapters', () => {
    const plan = applyChoices(PLAN, [song, low, who], {
      [checkKey(song)]: 'replace',
      [checkKey(low)]: 'skip',
      [checkKey(who)]: 'both',
    })
    expect(plan.items[0]).toMatchObject({ name: 'Song', replace: true })
    expect(plan.items[1].chapters.map((c) => c.name)).toEqual(['02 - Who Knows (2)'])
    expect(planFileCount(plan)).toBe(2)
    expect(PLAN.items[1].chapters).toHaveLength(2) // the original plan is left alone
  })

  it('drops a split video whose chapters are all skipped, and a skipped video', () => {
    const plan = applyChoices(PLAN, [song, low, who], {
      [checkKey(song)]: 'skip',
      [checkKey(low)]: 'skip',
      [checkKey(who)]: 'skip',
    })
    expect(plan.items).toEqual([])
  })

  it('forgets a choice once the file it was made for is renamed', () => {
    const renamed = { ...song, file: 'Song, live.mp3' }
    expect(choiceFor(renamed, { [checkKey(song)]: 'replace' })).toBeNull()
  })
})
