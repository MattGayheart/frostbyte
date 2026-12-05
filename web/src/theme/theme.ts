export type Theme = 'color' | 'mono'

export const THEMES: { id: Theme; title: string; sub: string }[] = [
  { id: 'color', title: 'Color', sub: 'The standard look' },
  { id: 'mono', title: 'Monochrome', sub: 'No color at all, to match a phone set to grayscale' },
]

// The theme is kept on the computer running FrostByte (see useMemory), so the
// phone and the PC share it. This browser keeps a copy too, so the page opens
// in the right theme before the server has answered.
const STORAGE_KEY = 'frostbyte.theme'

export function loadTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'mono' ? 'mono' : 'color'
  } catch {
    return 'color'
  }
}

export function rememberTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Private browsing can block storage. The theme still changes for this visit.
  }
}

/** Switch the whole page to a theme. The variables are in themes.css. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}
