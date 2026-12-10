import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import App from 'unas-src/shell/app/App'
import { AppLoadBoundary } from 'unas-src/shell/windows/AppLoadBoundary'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppLoadBoundary resetKey="desktop">
      <App />
    </AppLoadBoundary>
  </StrictMode>,
)
