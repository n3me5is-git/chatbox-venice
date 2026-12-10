type Activity = { active(): boolean; subscribe(listener: () => void): () => void }

const sources = new Set<Activity>()
const listeners = new Set<() => void>()
let detachedWork = 0

function changed() {
  for (const listener of listeners) listener()
}

export function registerGenerationWork(source: Activity): () => void {
  sources.add(source)
  const unsubscribe = source.subscribe(changed)
  changed()
  return () => {
    unsubscribe()
    sources.delete(source)
    changed()
  }
}

export function trackGenerationWork<T>(work: Promise<T>): Promise<T> {
  detachedWork++
  changed()
  return work.finally(() => {
    detachedWork--
    changed()
  })
}

export function hasGenerationWork(): boolean {
  return detachedWork > 0 || [...sources].some((source) => source.active())
}

export function subscribeGenerationWork(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function installDesktopGenerationBackground() {
  let active = false
  const sync = () => {
    const next = hasGenerationWork()
    if (active === next) return
    active = next
    void window.electronAPI?.invoke('generation:set-background-active', next).catch(() => undefined)
  }
  subscribeGenerationWork(sync)
  sync()
}
