import { useEffect, useState } from 'react'

/** Phone width: below this, the preview moves into a bar pinned to the bottom of the screen. */
export const NARROW_QUERY = '(max-width: 640px)'

function matches(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches
}

/** True while the screen is phone-sized. Follows the screen as it turns or the window is resized. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(NARROW_QUERY)
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}
