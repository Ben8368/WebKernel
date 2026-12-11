import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import App from 'auto-oai-src/shell/app/App'
import { AppLoadBoundary } from 'auto-oai-src/shell/windows/AppLoadBoundary'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppLoadBoundary resetKey="desktop">
      <App />
    </AppLoadBoundary>
  </StrictMode>,
)
