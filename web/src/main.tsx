import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// The fonts ship with the app, so it never has to reach a font website.
import '@fontsource-variable/inter/wght.css'
import '@fontsource/space-grotesk/700.css'

import './theme/themes.css'
import './styles.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
