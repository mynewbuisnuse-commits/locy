// LOCY — this app was made by Abalayla (Ammar)
import './index.css'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { FirstRun } from '@/components/FirstRun'
import { Shell } from '@/components/Shell'
import { BootScreen, UpdateNotice } from '@/components/ui'
import { bondVisit } from '@/lib/bond'
import { startReminders } from '@/lib/reminders'
import { installHaptics, installMotion } from '@/lib/utils'
import { AppProvider, DownloadsProvider, GenerationProvider, HardwareProvider, RuntimeProvider, ToastProvider } from '@/state'

function App() {
  return (
    <ToastProvider>
      <UpdateNotice />
      <AppProvider>
        <HardwareProvider>
          <RuntimeProvider>
            <DownloadsProvider>
              <GenerationProvider>
                <Shell />
                <FirstRun />
                <BootScreen />
              </GenerationProvider>
            </DownloadsProvider>
          </RuntimeProvider>
        </HardwareProvider>
      </AppProvider>
    </ToastProvider>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Locy could not find its root element.')

if (window.LocyNative) {
  document.documentElement.setAttribute('data-platform', 'android')
  document.addEventListener('contextmenu', (event) => {
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
  })
  window.__locyBack = () => {
    const event = new CustomEvent('locy:native-back', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
}

installMotion()
installHaptics()
bondVisit()
startReminders()

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
