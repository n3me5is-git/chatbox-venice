// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { GenerationRuntimeStore } from '@chatbox/core'
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { registerGenerationWork } from '@/packages/generation-work'
import { setGenerationInteractionReady } from '@/packages/generation-interaction'
import { VaultKeys, type KeySettings } from '@/packages/vault/keys'
import { AppGate, AppLockButton } from './AppGate'

const state = vi.hoisted(() => ({ vault: null as unknown, platform: { type: 'desktop' } }))
vi.mock('@/packages/vault/runtime', () => ({ vaultRuntimeFor: () => state.vault }))
vi.mock('@/platform', () => ({ default: state.platform }))
vi.mock('@/components/layout/AppTitleBar', () => ({ AppTitleBar: () => null }))
vi.mock('@/packages/knowledge-collections/background', () => ({ indexingMayPreventLock: async () => false }))
vi.mock('@/packages/collaboration/background', () => ({ sharingMayPreventLock: async () => false }))
vi.mock('@/packages/local-ocr/client', () => ({ localOcrDesktop: () => false, localOcrControl: vi.fn() }))
vi.mock('@/packages/paddle-ocr/client', () => ({ paddleOcrAvailable: () => false, paddleOcrControl: vi.fn() }))
vi.mock('@/app/renderer-application', () => ({
  rendererApplication: { queryClient: { cancelQueries: vi.fn(), clear: vi.fn() } },
}))
vi.mock('@/app/renderer-backup', () => ({ rendererBackupService: { cancelAndWait: vi.fn() } }))
vi.mock('@/stores/uiStore', () => ({
  uiStore: { getState: () => ({ setPictureShow: vi.fn(), setOpenSearchDialog: vi.fn() }) },
}))
vi.mock('@/i18n/fork', () => ({ forkT: (key: string) => key }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({}) }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setGenerationInteractionReady(true)
})

it.each(['desktop', 'mobile'])('hides the %s chat behind authentication while its reply finishes', async platform => {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  state.platform.type = platform
  const records = new Map<string, unknown>([['app-lock-enabled', true], ['lock-on-background', false]])
  const db: KeySettings = {
    getSetting: async <T,>(name: string) => (records.get(name) ?? null) as T | null,
    setSetting: async (name, value) => { records.set(name, value) },
  }
  const keys = new VaultKeys(db, {
    capabilities: async () => ({ encryption: true, biometric: true, name: 'fixture' }),
    protect: async value => value,
    unprotect: async envelope => envelope,
  })
  state.vault = { keys, db }
  await keys.configure('app', { biometric: true })
  const runtime = new GenerationRuntimeStore()
  const removeWork = registerGenerationWork({
    active: () => runtime.hasActiveWork(),
    subscribe: listener => runtime.subscribe(listener),
  })
  const run = runtime.start('session', 'reply')
  let text = 'Reply in progress'
  function View() {
    return <MantineProvider><AppGate><AppLockButton /><p>{text}</p></AppGate></MantineProvider>
  }
  try {
    const view = render(<View />)
    fireEvent.click(await screen.findByRole('button', { name: 'Lock app' }))
    await screen.findByRole('button', { name: 'Use device unlock' })
    expect(screen.queryByText('Reply in progress')).toBeNull()
    expect(screen.getByText('Generation is continuing in the background. Unlock to answer any requests that need you.')).toBeTruthy()
    expect(run.abortController.signal.aborted).toBe(false)
    await act(async () => {
      text = 'Completed reply'
      runtime.clear('session', 'reply', run)
    })
    view.rerender(<View />)
    expect(screen.queryByText('Completed reply')).toBeNull()
    expect(keys.isUnlocked('app')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Use device unlock' }))
    expect(await screen.findByText('Completed reply')).toBeTruthy()
    expect(run.abortController.signal.aborted).toBe(false)
  } finally {
    removeWork()
  }
})
