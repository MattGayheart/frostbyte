import { useEffect } from 'react'
import { getNotifications } from './api.ts'

/** How often the page asks for new notifications. */
const EVERY_MS = 10_000

/** Whether this browser can show notifications at all. */
export function canNotify(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

/**
 * Shows FrostByte's notifications as browser notifications, on the computer
 * running FrostByte, when there is no icon next to the clock to show them
 * (running from the source code) and this browser allows them. Only ones sent
 * after the page opened are shown.
 */
export function useBrowserNotifications(here: boolean) {
  useEffect(() => {
    if (!here || !canNotify()) return
    let alive = true
    let seen: number | null = null

    async function look() {
      if (Notification.permission !== 'granted') return
      try {
        const answer = await getNotifications(seen ?? 0)
        if (!alive) return
        if (seen !== null && !answer.system) {
          for (const event of answer.events) {
            new Notification(event.title, { body: event.message, icon: '/icon-192.png', tag: `frostbyte-${event.id}` })
          }
        }
        seen = answer.latest
      } catch {
        // FrostByte is not answering. The page says so elsewhere.
      }
    }

    void look()
    const timer = setInterval(() => void look(), EVERY_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [here])
}
