import {
  MEDIA_MAX_OUTPUT_BYTES,
  MEDIA_TIMEOUT_MS,
  type MediaEngine,
  type MediaRuntimePayload,
} from '@shared/session-media'

type Job = Omit<MediaRuntimePayload, 'assets'> & { id: string; sessionId: string }
type Pending = { job: Job; succeed: (bytes: Uint8Array<ArrayBuffer>) => void; fail: (error: unknown) => void }
class SessionMediaExecution {
  private pending?: Pending
  private listeners = new Set<() => void>()
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.pending?.job
  private change() {
    for (const listener of this.listeners) listener()
  }
  cancel(sessionId?: string, engine?: MediaEngine) {
    const pending = this.pending
    if (pending && (!sessionId || pending.job.sessionId === sessionId) && (!engine || pending.job.engine === engine)) {
      pending.fail(new Error('Local media processing was cancelled'))
    }
  }
  fail(id: string, error: unknown) {
    if (this.pending?.job.id === id) this.pending.fail(error)
  }
  receive(id: string, result: unknown) {
    const pending = this.pending
    if (!pending || pending.job.id !== id) return
    if (
      result &&
      typeof result === 'object' &&
      'bytes' in result &&
      result.bytes instanceof Uint8Array &&
      result.bytes.buffer instanceof ArrayBuffer &&
      result.bytes.byteLength > 0 &&
      result.bytes.byteLength <= MEDIA_MAX_OUTPUT_BYTES
    ) {
      pending.succeed(result.bytes as Uint8Array<ArrayBuffer>)
      return
    }
    const error =
      result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error.slice(0, 2400)
        : 'Invalid local media result'
    pending.fail(Error(error))
  }
  execute(sessionId: string, payload: Omit<MediaRuntimePayload, 'assets'>, signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.pending) throw Error('Another local media job is already running')
    const job = { ...payload, sessionId, id: crypto.randomUUID() }
    return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      const abort = () => finish(() => reject(signal.reason))
      const timer = setTimeout(() => finish(() => reject(Error('Local media processing timed out'))), MEDIA_TIMEOUT_MS)
      const finish = (settle: () => void) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.pending = undefined
        this.change()
        settle()
      }
      this.pending = {
        job,
        succeed: (value) => finish(() => resolve(value)),
        fail: (error) => finish(() => reject(error)),
      }
      signal.addEventListener('abort', abort, { once: true })
      this.change()
    })
  }
}
export const sessionMediaExecution = new SessionMediaExecution()
