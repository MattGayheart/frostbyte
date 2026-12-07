import { useCallback, useEffect, useRef, useState } from 'react'
import {
  cancelAll,
  clearFinished,
  getDownloads,
  holdDownload,
  moveDownload,
  pauseQueue,
  removeDownload,
  retryDownload,
  type Job,
  type MoveTo,
} from './api.ts'

export interface DownloadsState {
  /** Oldest first, as the server keeps them. Null until the server has answered. */
  downloads: Job[] | null
  /** "Pause all" is on: nothing starts until "Resume all". */
  paused: boolean
  refresh: () => void
  retry: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  clearFinished: () => Promise<void>
  pauseAll: (paused: boolean) => Promise<void>
  /** Take every download that has not finished off the list. */
  cancelAll: () => Promise<void>
  hold: (id: string, held: boolean) => Promise<void>
  move: (id: string, where: MoveTo) => Promise<void>
}

const POLL_MS = 1500

/** What the server says about the list. `paused` is left out by the answers that do not change it. */
interface Answer {
  downloads: Job[]
  paused?: boolean
}

/**
 * Keeps the Downloads list up to date. Progress arrives live from the server
 * over Server-Sent Events. Where the browser cannot keep that connection, the
 * list is asked for every so often instead.
 */
export function useDownloads(enabled: boolean): DownloadsState {
  const [downloads, setDownloads] = useState<Job[] | null>(null)
  const [paused, setPaused] = useState(false)
  const alive = useRef(true)

  const take = useCallback((answer: Answer) => {
    if (!alive.current) return
    setDownloads(answer.downloads)
    if (typeof answer.paused === 'boolean') setPaused(answer.paused)
  }, [])

  const refresh = useCallback(() => {
    getDownloads()
      .then(take)
      .catch(() => {
        // The live connection or the next poll brings the list once the server answers.
      })
  }, [take])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    refresh()
    if (typeof EventSource === 'undefined') {
      const timer = setInterval(refresh, POLL_MS)
      return () => clearInterval(timer)
    }
    const events = new EventSource('/api/downloads/events')
    events.onmessage = (message: MessageEvent<string>) => {
      try {
        take(JSON.parse(message.data) as Answer)
      } catch {
        // A garbled message is skipped; the next one replaces it.
      }
    }
    // EventSource reconnects by itself when FrostByte comes back.
    return () => events.close()
  }, [enabled, refresh, take])

  const retry = useCallback(async (id: string) => take(await retryDownload(id)), [take])
  const remove = useCallback(async (id: string) => take(await removeDownload(id)), [take])
  const clear = useCallback(async () => take(await clearFinished()), [take])
  const pauseAll = useCallback(async (on: boolean) => take(await pauseQueue(on)), [take])
  const cancel = useCallback(async () => take(await cancelAll()), [take])
  const hold = useCallback(async (id: string, held: boolean) => take(await holdDownload(id, held)), [take])
  const move = useCallback(async (id: string, where: MoveTo) => take(await moveDownload(id, where)), [take])

  return { downloads, paused, refresh, retry, remove, clearFinished: clear, pauseAll, cancelAll: cancel, hold, move }
}
