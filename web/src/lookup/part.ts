// "Only part of it": saving one piece of a video, from one time to another.

/** The From and To boxes, as typed. Empty From is the start, empty To the end. */
export interface PartText {
  from: string
  to: string
}

/** What is sent to the server: seconds, and no end for "to the end". */
export interface PartRange {
  start: number
  end: number | null
}

const TIME = /^(\d+)(?::(\d{1,2}))?(?::(\d{1,2}))?(\.\d+)?$/

/** Seconds from "90", "1:30", "1:02:03" or "1:30.5"; null when empty; NaN when it is not a time. */
export function parseTime(text: string): number | null {
  const typed = text.trim()
  if (!typed) return null
  const match = TIME.exec(typed)
  if (!match) return Number.NaN
  const numbers = [match[1], match[2], match[3]].filter((n) => n !== undefined).map(Number)
  // After a colon, minutes and seconds go up to 59.
  if (numbers.slice(1).some((n) => n > 59)) return Number.NaN
  const whole = numbers.reduce((total, n) => total * 60 + n, 0)
  return whole + (match[4] ? Number(match[4]) : 0)
}

/** "1:30", "1:02:03" or "0:05.5": a time in a video, as people write it. */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds)
  const tenths = Math.round((seconds - whole) * 10)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor(whole / 60) % 60
  const secs = String(whole % 60).padStart(2, '0')
  const text = hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`
  return tenths ? `${text}.${tenths}` : text
}

/**
 * The part to save, or why the times do not work. length is how long the video
 * is, when known. A To at or past the end means "to the end".
 */
export function partRange(part: PartText, length: number | null): { range: PartRange | null; problem: string | null } {
  const start = parseTime(part.from)
  const end = parseTime(part.to)
  const bad = (which: string) => ({ range: null, problem: `Type the ${which} as a time, such as 1:30 or 1:02:03.` })
  if (Number.isNaN(start)) return bad('start')
  if (Number.isNaN(end)) return bad('end')
  if (start === null && end === null) {
    return { range: null, problem: 'Type where the part starts or ends, or switch "Only part of it" off.' }
  }
  const from = start ?? 0
  if (length !== null && from >= length) return { range: null, problem: `It is only ${clock(length)} long. Start the part before that.` }
  if (end !== null && end <= from) return { range: null, problem: 'The part has to end after it starts.' }
  return { range: { start: from, end: end !== null && (length === null || end < length) ? end : null }, problem: null }
}

/** How long the part is, in seconds, when that can be told. */
export function partLength(range: PartRange, length: number | null): number | null {
  const end = range.end ?? length
  return end === null ? null : end - range.start
}

/** "1:30 to 4:05 (2 min 35 s)", or "From 1:30 to the end". */
export function partWords(range: PartRange, length: number | null, formatLength: (seconds: number) => string): string {
  const span = partLength(range, length)
  const words = range.end !== null ? `${clock(range.start)} to ${clock(range.end)}` : `From ${clock(range.start)} to the end`
  return span !== null ? `${words} (${formatLength(span)})` : words
}
