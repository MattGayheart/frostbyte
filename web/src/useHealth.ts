import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchTools, getHealth, isBusy, updateDownloader, type Health } from './api.ts'

const UNREACHABLE =
  'This page cannot reach FrostByte. Make sure it is still running on the computer, then try again.'

export interface HealthState {
  health: Health | null
  /** Set when the server could not be reached. */
  error: string | null
  /** True while the first answer, or a "Check again", is on its way. */
  checking: boolean
  /** True while helper tools are downloading. */
  fetching: boolean
  check: () => void
  /** Ask again without showing "checking", for small changes such as "Not now". */
  refresh: () => void
  getTools: () => void
  /** Fetch whichever helper tools have a newer copy out. Resolves to a reason when it cannot start, or null. */
  update: () => Promise<string | null>
}

/** How often the status is checked when nothing is downloading. */
const QUIET_CHECK_MS = 30_000

/** Keeps the server's status up to date, checking more often while tools download. */
export function useHealth(): HealthState {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const alive = useRef(true)
  const asking = useRef(false)

  const run = useCallback(async (ask: () => Promise<Health>, quiet = false) => {
    // A quiet (background) check is skipped while another answer is on its way.
    if (quiet && asking.current) return
    asking.current = true
    if (!quiet) setChecking(true)
    try {
      const answer = await ask()
      if (!alive.current) return
      setHealth(answer)
      setError(null)
    } catch {
      if (alive.current) setError(UNREACHABLE)
    } finally {
      asking.current = false
      if (alive.current && !quiet) setChecking(false)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void run(getHealth)
    return () => {
      alive.current = false
    }
  }, [run])

  const fetching =
    !!health && (health.fetching || Object.values(health.tools).some(isBusy))

  useEffect(() => {
    // Quickly while tools download, and now and then otherwise: FrostByte can start
    // updating them by itself, and a newer FrostByte can come out while the page is open.
    const timer = setInterval(() => void run(getHealth, true), fetching ? 700 : QUIET_CHECK_MS)
    return () => clearInterval(timer)
  }, [fetching, run])

  return {
    health,
    error,
    checking,
    fetching,
    check: useCallback(() => void run(getHealth), [run]),
    refresh: useCallback(() => void run(getHealth, true), [run]),
    getTools: useCallback(() => void run(fetchTools), [run]),
    update: useCallback(async () => {
      try {
        const answer = await updateDownloader()
        if (alive.current) setHealth(answer)
        return null
      } catch (error) {
        return error instanceof Error ? error.message : 'Could not update the helper tools. Try again.'
      }
    }, []),
  }
}
