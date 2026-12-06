import { useCallback, useEffect, useRef, useState } from 'react'
import {
  addPlace as askAddPlace,
  getRemembered,
  removePlace as askRemovePlace,
  saveSettings,
  saveSetup,
  type Place,
  type Remembered,
} from './api.ts'
import { DEFAULT_SETUP, fromWire, toWire, type Setup } from './setup.ts'
import { applyTheme, loadTheme, rememberTheme, type Theme } from './theme/theme.ts'

/** How long the setup waits for changes to settle before it is saved. */
const SAVE_AFTER_MS = 400

export interface Memory {
  /** False until the server has answered, so nothing is shown that is about to change. */
  loaded: boolean
  setup: Setup
  places: Place[]
  theme: Theme
  updateSetup: (change: (setup: Setup) => Setup) => void
  /**
   * While true, this window keeps its own setup when it loads again: a link is
   * open, and a setup saved by another window must not change it halfway.
   * Save locations and the theme still follow the other window.
   */
  holdSetup: (hold: boolean) => void
  /** Loads again now, setup included, for a fresh link. Never rejects. */
  reload: () => Promise<void>
  /** Each of these rejects with a plain explanation when the server says no. */
  addPlace: (name: string, path: string) => Promise<void>
  removePlace: (id: string) => Promise<void>
  setTheme: (theme: Theme) => void
}

/**
 * What FrostByte remembers between visits, kept on the computer running it so
 * the PC and a phone share it: the setup in use, save locations and
 * the theme. The setup is saved shortly after each change, and straight away
 * when the page is closed or hidden. Another window's setup is picked up when
 * this one comes back into view, or with a new link, but never while a link is
 * open here (see holdSetup).
 */
export function useMemory(): Memory {
  const [loaded, setLoaded] = useState(false)
  const [setup, setSetup] = useState<Setup>(DEFAULT_SETUP)
  const [places, setPlaces] = useState<Place[]>([])
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = loadTheme()
    applyTheme(saved)
    return saved
  })
  // The setup waiting to be saved, if any.
  const unsaved = useRef<Setup | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holding = useRef(false)
  const alive = useRef(true)

  const adopt = useCallback((answer: Remembered, withSetup: boolean) => {
    if (withSetup) setSetup(fromWire(answer.setup))
    setPlaces(answer.places)
    setThemeState(answer.theme)
    applyTheme(answer.theme)
    rememberTheme(answer.theme)
  }, [])

  const flush = useCallback((closing = false) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const pending = unsaved.current
    if (!pending) return
    unsaved.current = null
    saveSetup(toWire(pending), closing).catch(() => {
      // Not saved: try again with the next change, unless a newer one is waiting.
      unsaved.current ??= pending
    })
  }, [])

  /** Loads what the computer remembers. A held setup is kept unless `fresh` asks for it. */
  const load = useCallback(
    async (fresh = false) => {
      if (unsaved.current) return
      try {
        const answer = await getRemembered()
        if (alive.current && !unsaved.current) adopt(answer, fresh || !holding.current)
      } catch {
        // The header's status explains an unreachable server. The defaults stay in place.
      } finally {
        if (alive.current) setLoaded(true)
      }
    },
    [adopt],
  )

  // Load, and load again when the page comes back into view (the other device may have changed things).
  useEffect(() => {
    alive.current = true
    void load()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush(true)
      else void load()
    }
    const onHide = () => flush(true)
    // A PC browser can show two windows at once without either being hidden,
    // so coming back to the window counts too.
    const onFocus = () => void load()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('focus', onFocus)
    return () => {
      alive.current = false
      // Save what is waiting now, rather than from a timer left behind.
      flush(true)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('focus', onFocus)
    }
  }, [load, flush])

  const holdSetup = useCallback((hold: boolean) => {
    holding.current = hold
  }, [])

  const reload = useCallback(() => load(true), [load])

  const updateSetup = useCallback(
    (change: (setup: Setup) => Setup) => {
      setSetup((current) => {
        const next = change(current)
        if (next !== current) {
          unsaved.current = next
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(() => flush(), SAVE_AFTER_MS)
        }
        return next
      })
    },
    [flush],
  )

  const addPlace = useCallback(
    async (name: string, path: string) => {
      const answer = await askAddPlace(name, path)
      setPlaces(answer.places)
      // A new place is the one to use: that is why it was added.
      updateSetup((current) => ({ ...current, place: answer.added }))
    },
    [updateSetup],
  )

  const removePlace = useCallback(
    async (id: string) => {
      const answer = await askRemovePlace(id)
      setPlaces(answer.places)
      updateSetup((current) => (current.place === id ? { ...current, place: answer.setup.place } : current))
    },
    [updateSetup],
  )

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next)
    applyTheme(next)
    rememberTheme(next)
    saveSettings({ theme: next }).catch(() => {
      // Not saved on the computer: this browser still remembers it.
    })
  }, [])

  return {
    loaded,
    setup,
    places,
    theme,
    updateSetup,
    holdSetup,
    reload,
    addPlace,
    removePlace,
    setTheme,
  }
}
