import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-ext-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-ext-500.css'
import '@fontsource/jetbrains-mono/latin-600.css'
import '@fontsource/jetbrains-mono/latin-ext-600.css'
import '@fontsource/jetbrains-mono/latin-700.css'
import '@fontsource/jetbrains-mono/latin-ext-700.css'
import './index.css'
import App from './App.tsx'
import { captureLeadAttribution, initAnalytics } from '@/utils/analytics'
import { startWebVitalsTracking } from '@/utils/performance'
import { installBrowserMonitoring } from '@/utils/browserMonitoring'
import { scheduleOverlayFontsLoad } from '@/utils/loadOverlayFonts'

void initAnalytics({ page_type: 'app', page_group: 'product' });
installBrowserMonitoring();
void captureLeadAttribution();
void startWebVitalsTracking();
scheduleOverlayFontsLoad();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
