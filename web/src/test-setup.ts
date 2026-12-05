import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Start every test from a clean page: nothing rendered, no saved theme.
afterEach(() => {
  cleanup()
  localStorage.clear()
  delete document.documentElement.dataset.theme
})
