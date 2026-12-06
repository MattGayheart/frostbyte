import { useCallback, useEffect, useRef, useState } from 'react'
import { clearFinished, getDownloads, removeDownload, retryDownload, type Job } from './api.ts'

export interface DownloadsState {
  /** Oldest first, as the server keeps them. Null until the server has answered. */
  downloads: Job[] | null
  refresh: () => void
  retry: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  clearFinished: () => Promise<void>
}

const POLL_MS = 1500

/**
 * Keeps the Downloads list up to date. Progress arrives live from the server
 * over Server-Sent Events. Where the browser cannot keep that connection, the
 * list is asked for every so often instead.
 */
export function useDownloads(enabled: boolean): DownloadsState {
  const [downloads, setDownloads] = useState<Job[] | null>(null)
  const alive = useRef(true)

  const refresh = useCallback(() => {
    getDownloads()
      .then((answer) => {
        if (alive.current) setDownloads(answer.downloads)
      })
      .catch(() => {
        // The live connection or the next poll brings the list once the server answers.
      })
  }, [])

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
        const body = JSON.parse(message.data) as { downloads: Job[] }
        if (alive.current) setDownloads(body.downloads)
      } catch {
        // A garbled message is skipped; the next one replaces it.
      }
    }
    // EventSource reconnects by itself when FrostByte comes back.
    return () => events.close()
  }, [enabled, refresh])

  const retry = useCallback(async (id: string) => {
    const answer = await retryDownload(id)
    if (alive.current) setDownloads(answer.downloads)
  }, [])

  const remove = useCallback(async (id: string) => {
    const answer = await removeDownload(id)
    if (alive.current) setDownloads(answer.downloads)
  }, [])

  const clear = useCallback(async () => {
    const answer = await clearFinished()
    if (alive.current) setDownloads(answer.downloads)
  }, [])

  return { downloads, refresh, retry, remove, clearFinished: clear }
}
