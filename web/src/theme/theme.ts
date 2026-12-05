import { useCallback, useState } from 'react'

export type Theme = 'color' | 'mono'

export const THEMES: { id: Theme; title: string; sub: string }[] = [
  { id: 'color', title: 'Color', sub: 'The standard look' },
  { id: 'mono', title: 'Monochrome', sub: 'No color at all, to match a phone set to grayscale' },
]

// For now the choice is remembered by this browser. Stage 5 of the plan moves
// it to the server, so the phone and the PC share it.
const STORAGE_KEY = 'frostbyte.theme'

export function loadTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'mono' ? 'mono' : 'color'
  } catch {
    return 'color'
  }
}

/** Switch the whole page to a theme. The variables are in themes.css. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = loadTheme()
    applyTheme(saved)
    return saved
  })

  const setTheme = useCallback((next: Theme) => {
    applyTheme(next)
    setThemeState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Private browsing can block storage. The theme still changes for this visit.
    }
  }, [])

  return [theme, setTheme]
}
