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
  if (step === 'Tags') return 'Writing the tags'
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
    case 'finishing':
      return 'Finishing'
    case 'done':
      return 'Saved'
    case 'failed':
      return 'Failed'
  }
}

/** The line under the title: what it is, and how it is going. */
export function jobLine(job: Job): string {
  if (job.state === 'done' && job.file && job.files > 1) {
    const folder = job.file.replace(/[\\/][^\\/]*$/, '')
    return `${job.what} · ${job.files} files in ${folder}`
  }
  if (job.state === 'done' && job.file) return `${job.what} · ${job.file}`
  if (job.state === 'finishing') return `${job.what} · ${stepWords(job.step)}`
  if (job.state === 'downloading' && job.speed) return `${job.what} · ${formatSize(job.speed)}/s`
  return job.what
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
