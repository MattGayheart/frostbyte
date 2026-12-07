// Plain words for a download's progress in the Downloads list.

import type { Job } from '../api.ts'
import { formatSize } from './words.ts'

/**
 * yt-dlp's finishing steps, by the names it reports them with. It drops the
 * "FFmpeg" from the front of its own names ("FFmpegExtractAudio" is reported as
 * "ExtractAudio"), so that is dropped here too before looking a name up.
 */
const STEPS: Record<string, string> = {
  Merger: 'Joining picture and sound',
  ExtractAudio: 'Converting the sound',
  VideoRemuxer: 'Changing the file type',
  VideoConvertor: 'Changing the file type',
  Metadata: 'Adding the details',
  EmbedThumbnail: 'Adding the cover picture',
  ThumbnailsConvertor: 'Preparing the cover picture',
  EmbedSubtitle: 'Adding subtitles',
  SubtitlesConvertor: 'Preparing subtitles',
  SponsorBlock: 'Finding sponsor segments',
  ModifyChapters: 'Cutting out segments',
  MoveFiles: 'Moving it into place',
}

export function stepWords(step: string | null): string {
  if (!step) return 'Finishing'
  // FrostByte's own steps, after yt-dlp is done.
  const split = /^Split (\d+)\/(\d+)$/.exec(step)
  if (split) return `Splitting into chapters: ${split[1]} of ${split[2]}`
  if (step === 'OneStep') return 'Adding the extras'
  if (step === 'WaitToFinish') return 'Waiting for another download to finish'
  const name = step.replace(/^FFmpeg/, '')
  if (STEPS[name]) return STEPS[name]
  return /^Fixup|^CopyStream/.test(name) ? 'Tidying the file' : 'Finishing'
}

/** "1 min left", "20 s left", "1 h 5 min left". */
export function timeLeft(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s left`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min left`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min left` : `${h} h left`
}

/** The short status beside a download's title. */
export function jobStatus(job: Job): string {
  switch (job.state) {
    case 'waiting':
      return job.held || job.retry_at !== null ? 'Paused' : 'Waiting'
    case 'downloading': {
      const parts = [`${Math.floor(job.percent)}%`]
      if (job.eta !== null) parts.push(timeLeft(job.eta))
      return parts.join(' · ')
    }
    case 'finishing': {
      if (job.step_percent === null) return 'Finishing'
      const parts = [`Converting ${Math.floor(job.step_percent)}%`]
      if (job.step_eta !== null) parts.push(timeLeft(job.step_eta))
      return parts.join(' · ')
    }
    case 'done':
      return 'Saved'
    case 'failed':
      return 'Failed'
  }
}

/** "350 MB" once yt-dlp has said, "about 350 MB" before. Null when nothing knew. */
export function sizeWords(job: Job): string | null {
  if (job.size === null) return null
  return job.size_exact ? formatSize(job.size) : `about ${formatSize(job.size)}`
}

/** The line under the title: what it is, its size, and how it is going. */
export function jobLine(job: Job): string {
  const size = sizeWords(job)
  const what = size && job.state !== 'downloading' && job.state !== 'failed' ? `${job.what} · ${size}` : job.what
  if (job.state === 'done' && job.file && job.files > 1) {
    const folder = job.file.replace(/[\\/][^\\/]*$/, '')
    return `${what} · ${job.files} files in ${folder}`
  }
  if (job.state === 'done' && job.file) return `${what} · ${job.file}`
  if (job.state === 'finishing') return `${what} · ${stepWords(job.step)}`
  if (job.state === 'downloading') {
    const parts = [job.what]
    const got = job.size !== null ? (job.size * jobPercent(job)) / 100 : 0
    if (size) parts.push(got > 0 ? `${formatSize(got)} of ${size}` : size)
    if (job.speed) parts.push(`${formatSize(job.speed)}/s`)
    return parts.join(' · ')
  }
  return what
}

/** The whole list at once: what it comes to, how far along it is, and about how long is left. */
export interface ListTotals {
  /** Downloads counted: all but the failed ones. */
  count: number
  saved: number
  /** Bytes of those with a size, or null when none has one. */
  size: number | null
  /** Every size counted is the real one, and none is missing. */
  exact: boolean
  /** How many have no size yet. */
  unknown: number
  /** 0 to 100, by size: a big video counts for more than a short one. */
  percent: number
  /** Seconds, at the speed downloads are going now. Null while nothing is downloading. */
  secondsLeft: number | null
  /** Seconds until the sound being converted is done, the longest of them. Null while none is. */
  convertingLeft: number | null
}

/**
 * Totals for the Downloads list. One with no size yet counts as the average of
 * the others, so the percentage and time left still move sensibly. Finishing
 * steps such as joining picture and sound take a little longer than this says.
 */
export function listTotals(downloads: Job[]): ListTotals {
  const counted = downloads.filter((job) => job.state !== 'failed')
  const sized = counted.filter((job) => job.size !== null)
  const size = sized.length ? sized.reduce((sum, job) => sum + (job.size ?? 0), 0) : null
  const average = size !== null ? size / sized.length : null
  const along = (job: Job) => (job.state === 'done' || job.state === 'finishing' ? 1 : jobPercent(job) / 100)
  const weight = (job: Job) => job.size ?? average ?? 1
  const all = counted.reduce((sum, job) => sum + weight(job), 0)
  const done = counted.reduce((sum, job) => sum + weight(job) * along(job), 0)
  const speed = counted.reduce((sum, job) => sum + (job.state === 'downloading' && job.speed ? job.speed : 0), 0)
  const remaining = average !== null ? all - done : null
  return {
    count: counted.length,
    saved: counted.filter((job) => job.state === 'done').length,
    size,
    exact: sized.length === counted.length && sized.every((job) => job.size_exact),
    unknown: counted.length - sized.length,
    percent: all > 0 ? (done / all) * 100 : 0,
    secondsLeft: remaining !== null && remaining > 0 && speed > 0 ? remaining / speed : null,
    convertingLeft: counted.reduce<number | null>(
      (most, job) => (job.state === 'finishing' && job.step_eta !== null ? Math.max(most ?? 0, job.step_eta) : most),
      null,
    ),
  }
}

/** A row's bar: how far the sound has been converted while it is, otherwise how far it has downloaded. */
export function barPercent(job: Job): number {
  return job.state === 'finishing' && job.step_percent !== null ? job.step_percent : jobPercent(job)
}

/** The bar's fill, 0 to 100. A failed download keeps how far it got. */
export function jobPercent(job: Job): number {
  if (job.state === 'done' || job.state === 'finishing') return 100
  return Math.max(0, Math.min(100, job.percent))
}

/** How many times a paused download tries again by itself. Mirrors RETRY_WAITS in server/frostbyte/jobs.py. */
export const AUTO_RETRIES = 3

/** "3:42 PM": when a paused download tries again, in this device's own clock. */
export function clockTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** Why a download is paused, and when it goes on. Null when it is not paused. */
export function pausedWords(job: Job): { what: string; todo: string } | null {
  if (job.state !== 'waiting' || job.retry_at === null) return null
  // A full drive: it looks again every minute, for as long as it takes.
  if (job.problem?.wait === 'space') {
    return { what: job.problem.what, todo: `${job.problem.todo} The downloads after it wait too.` }
  }
  const what =
    job.problem?.wait === 'slow'
      ? 'Paused: the site asked FrostByte to slow down'
      : job.problem?.wait === 'offline'
        ? 'Paused: the site could not be reached'
        : 'Paused'
  const tries = `try ${job.retries} of ${AUTO_RETRIES}`
  const todo = `FrostByte tries again by itself at ${clockTime(job.retry_at)} (${tries}). The downloads after it wait until then.`
  return { what, todo }
}

export function failedCount(downloads: Job[] | null): number {
  return downloads ? downloads.filter((d) => d.state === 'failed').length : 0
}
