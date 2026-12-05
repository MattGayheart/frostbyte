import { describe, expect, it } from 'vitest'
import type { Place, Preset } from '../api.ts'
import { QUICK, STARTERS } from '../test-memory.ts'
import { DEFAULT_SETUP, describeSetup, fromWire, matchPreset, presetDescription, sameSetup, toWire } from './setup.ts'

const PLACES: Place[] = [
  { id: 'downloads', name: 'Downloads', path: 'C:\\Users\\me\\Downloads' },
  { id: 'music', name: 'Music', path: 'D:\\Music' },
]

describe('setups', () => {
  it('go to the server and back unchanged', () => {
    for (const preset of STARTERS) expect(toWire(fromWire(preset.setup))).toEqual(preset.setup)
  })

  it('are the same whatever order keys and picked languages come in', () => {
    const a = { ...QUICK, extras: { ...QUICK.extras, subtitle_languages: ['en', 'es'] } }
    const b = JSON.parse(JSON.stringify({ ...a, extras: { ...a.extras, subtitle_languages: ['es', 'en'] } }))
    const reordered = Object.fromEntries(Object.entries(b).reverse()) as unknown as typeof QUICK
    expect(sameSetup(a, reordered)).toBe(true)
    expect(sameSetup(a, { ...a, separator: '_' })).toBe(false)
    expect(sameSetup(a, { ...a, folders: [['title'], ['artist']] })).toBe(false)
  })

  it('match the first preset with exactly the same settings, or none for Custom', () => {
    expect(matchPreset(DEFAULT_SETUP, STARTERS)?.name).toBe('Quick video')
    expect(matchPreset({ ...DEFAULT_SETUP, place: 'music' }, STARTERS)).toBeUndefined()
    const flac = { ...DEFAULT_SETUP, choice: { ...DEFAULT_SETUP.choice, kind: 'audio' as const, sound: 'flac' as const } }
    expect(matchPreset(flac, STARTERS)).toBeUndefined()
  })
})

describe('what a preset contains', () => {
  it('reads as one plain line', () => {
    expect(describeSetup(QUICK, PLACES)).toBe('Video · Best · MP4 · Title · saves to Downloads')
    expect(describeSetup(STARTERS[0].setup, PLACES)).toBe('Audio · MP3 · Artist / Album / 01 - Song · saves to Downloads')
    expect(describeSetup({ ...QUICK, quality: '720', container: 'mkv', file: ['year', 'title'], separator: '_', place: 'music' }, PLACES)).toBe(
      'Video · 720p · MKV · Year_Title · saves to Music',
    )
    // A place that is gone is left out rather than guessed.
    expect(describeSetup({ ...QUICK, place: 'gone' }, PLACES)).toBe('Video · Best · MP4 · Title')
  })

  it('uses the description when there is one', () => {
    const preset: Preset = { id: 'x', name: 'X', description: '', setup: QUICK }
    expect(presetDescription(preset, PLACES)).toBe('Video · Best · MP4 · Title · saves to Downloads')
    expect(presetDescription({ ...preset, description: 'For talks' }, PLACES)).toBe('For talks')
  })
})
