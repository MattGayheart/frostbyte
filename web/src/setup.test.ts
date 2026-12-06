import { describe, expect, it } from 'vitest'
import { DEFAULT_SETUP, fromWire, toWire } from './setup.ts'

describe('setups', () => {
  it('go to the server and back unchanged', () => {
    const quick = toWire(DEFAULT_SETUP)
    const music = { ...quick, kind: 'audio' as const, split: true, folders: [['artist' as const], ['title' as const]], file: ['track' as const, 'song' as const] }
    const picky = { ...quick, extras: { ...quick.extras, subtitle_languages: ['en', 'es'] }, separator: '_' as const, place: 'music' }
    for (const wire of [quick, music, picky]) expect(toWire(fromWire(wire))).toEqual(wire)
  })
})
