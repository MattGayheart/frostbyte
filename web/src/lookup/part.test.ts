import { describe, expect, it } from 'vitest'
import { clock, parseTime, partLength, partRange } from './part.ts'

describe('part of a video', () => {
  it('reads times the way people write them', () => {
    expect(parseTime('')).toBeNull()
    expect(parseTime('  90 ')).toBe(90)
    expect(parseTime('1:30')).toBe(90)
    expect(parseTime('1:02:03')).toBe(3723)
    expect(parseTime('0:05.5')).toBe(5.5)
    for (const bad of ['1:75', 'one', '1:2:3:4', '-5', '1.2.3']) expect(parseTime(bad)).toBeNaN()
  })

  it('writes times back the same way', () => {
    expect(clock(90)).toBe('1:30')
    expect(clock(3723)).toBe('1:02:03')
    expect(clock(5.5)).toBe('0:05.5')
    expect(clock(2538)).toBe('42:18')
  })

  it('says what is wrong with the times, and treats an end past the video as the end', () => {
    expect(partRange({ from: '1:30', to: '4:05' }, 2538)).toEqual({ range: { start: 90, end: 245 }, problem: null })
    expect(partRange({ from: '', to: '4:05' }, 2538).range).toEqual({ start: 0, end: 245 })
    expect(partRange({ from: '40:00', to: '50:00' }, 2538).range).toEqual({ start: 2400, end: null })
    expect(partRange({ from: '1:30', to: '' }, null).range).toEqual({ start: 90, end: null })
    expect(partRange({ from: '', to: '' }, 2538).problem).toBe('Type where the part starts or ends, or switch "Only part of it" off.')
    expect(partRange({ from: 'soon', to: '' }, 2538).problem).toBe('Type the start as a time, such as 1:30 or 1:02:03.')
    expect(partRange({ from: '', to: '9:99' }, 2538).problem).toBe('Type the end as a time, such as 1:30 or 1:02:03.')
    expect(partRange({ from: '5:00', to: '4:00' }, 2538).problem).toBe('The part has to end after it starts.')
    expect(partRange({ from: '50:00', to: '' }, 2538).problem).toBe('It is only 42:18 long. Start the part before that.')
  })

  it('knows how long the part is when it can', () => {
    expect(partLength({ start: 90, end: 245 }, null)).toBe(155)
    expect(partLength({ start: 90, end: null }, 2538)).toBe(2448)
    expect(partLength({ start: 90, end: null }, null)).toBeNull()
  })
})
