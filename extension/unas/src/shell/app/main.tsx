import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { bootstrapApiClient } from 'unas-src/platform/workspace/api/bootstrap'
import App from 'unas-src/shell/app/App'
import { AppLoadBoundary } from 'unas-src/shell/windows/AppLoadBoundary'
import 'unas-src/shared/styles/globals.css'
import 'unas-src/shared/styles/runtime.css'
import 'unas-src/shared/styles/accessibility.css'

bootstrapApiClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppLoadBoundary resetKey="desktop">
      <App />
    </AppLoadBoundary>
  </StrictMode>,
)
