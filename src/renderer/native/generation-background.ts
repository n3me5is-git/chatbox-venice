import { App } from '@capacitor/app'
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { forkT } from '@/i18n/fork'
import { hasGenerationWork, subscribeGenerationWork } from '@/packages/generation-work'

type GenerationBackgroundBridge = {
  start(options: { title: string; text: string }): Promise<{ active: boolean }>
  stop(): Promise<void>
  addListener(event: 'stopped', listener: () => void): Promise<PluginListenerHandle>
}

const listeners = new Set<() => void>()
let active = false

function publish(value: boolean) {
  if (value === active) return
  active = value
  for (const listener of listeners) listener()
}

/** Request Android's foreground service at the start of user-initiated work. */
export function installGenerationBackground() {
  if (Capacitor.getPlatform() !== 'android') return
  const native = registerPlugin<GenerationBackgroundBridge>('GenerationBackground')
  let pending = false
  let desired = false
  const sync = async (retry = false): Promise<void> => {
    const wanted = hasGenerationWork()
    if (pending || (!retry && wanted === desired)) return
    desired = wanted
    pending = true
    try {
      if (wanted) {
        publish(true)
        const status = await native.start({
          title: forkT('Chat generation in progress'),
          text: forkT('Open Chatbox to view progress.'),
        })
        publish(status.active)
      } else {
        await native.stop()
        publish(false)
      }
    } catch (error) {
      publish(false)
      console.warn('Unable to update Android background generation', error)
    } finally {
      pending = false
      if (hasGenerationWork() !== desired) void sync()
    }
  }
  subscribeGenerationWork(() => void sync())
  void native.addListener('stopped', () => publish(false)).catch(() => undefined)
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive && hasGenerationWork() && !active) void sync(true)
  }).catch(() => undefined)
  void sync()
}

/** Preserve local execution when Android is keeping a chat workflow active. */
export function subscribeMobileExecutionAvailability(update: (available: boolean) => void): (() => void) | undefined {
  if (!Capacitor.isNativePlatform()) return
  let foreground = true
  let disposed = false
  let receivedState = false
  const onChange = () => update(foreground || active)
  listeners.add(onChange)
  const subscription = App.addListener('appStateChange', ({ isActive }) => {
    if (disposed) return
    receivedState = true
    foreground = isActive
    onChange()
  })
  void subscription.then(() => App.getState()).then(({ isActive }) => {
    if (disposed || receivedState) return
    foreground = isActive
    onChange()
  }).catch(() => undefined)
  return () => {
    disposed = true
    listeners.delete(onChange)
    void subscription.then((handle) => handle.remove()).catch(() => undefined)
  }
}
