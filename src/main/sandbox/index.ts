import { app, type BrowserWindow } from 'electron'
import { cleanupStaleCommandOutputCaptures, configureCommandOutputCaptureRoot } from '../command-output-capture'
import { registerSandboxIPCHandlers } from './ipc-handlers'
import { registerSessionFileIPC } from './session-files-ipc'
import { cleanupStaleSandboxDirs, resetAllSessions } from './manager'
import { stopSandboxHtmlPreviewServer } from './preview-server'

export function registerSandboxHandlers(window: () => BrowserWindow | null) {
  configureCommandOutputCaptureRoot(app.getPath('userData'))
  registerSandboxIPCHandlers()
  registerSessionFileIPC(window)
  // Clean up stale sandbox temp directories (older than 7 days) on app startup
  cleanupStaleSandboxDirs()
  cleanupStaleCommandOutputCaptures()
  // Kill running sandbox processes and clean up sessions on app quit
  app.on('before-quit', cleanupSandboxResources)
}

export function cleanupSandboxResources(): void {
  stopSandboxHtmlPreviewServer()
  resetAllSessions()
}
