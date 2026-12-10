let ready = true
let lockVersion = 0
const listeners = new Set<() => void>()

export function setGenerationInteractionReady(value: boolean) {
  if (value === ready) return
  ready = value
  if (!value) lockVersion++
  for (const listener of listeners) listener()
}

function waitForView(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  if (ready) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      listeners.delete(changed)
      signal?.removeEventListener('abort', abort)
    }
    const abort = () => {
      cleanup()
      reject(signal?.reason)
    }
    const changed = () => {
      if (!ready) return
      cleanup()
      resolve()
    }
    listeners.add(changed)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/** Reopen a dismissed question after unlock. Only the dialog is retried, never the tool. */
export async function awaitGenerationInteraction<T>(show: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (;;) {
    await waitForView(signal)
    signal?.throwIfAborted()
    if (!ready) continue
    const version = lockVersion
    const result = await show()
    signal?.throwIfAborted()
    if (version === lockVersion) return result
  }
}
