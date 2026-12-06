import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { SESSION_MEDIA_CHANNEL, buildSessionMediaFrame } from '@shared/session-media-frame'
import { loadMediaRuntime } from '@/packages/session-resources/media-cache'
import { sessionMediaExecution } from '@/packages/session-resources/media-execution'

export default function MediaExecutionHost() {
  const job = useSyncExternalStore(
    sessionMediaExecution.subscribe,
    sessionMediaExecution.snapshot,
    sessionMediaExecution.snapshot
  )
  const frame = useRef<HTMLIFrameElement>(null)
  const token = useMemo(() => (job ? crypto.randomUUID() : undefined), [job])
  const html = useMemo(() => (job && token ? buildSessionMediaFrame(job.id, token) : ''), [job, token])
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const listener = App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) sessionMediaExecution.cancel()
    })
    return () => {
      void listener.then((item) => item.remove())
    }
  }, [])
  useLayoutEffect(() => {
    if (!job || !token) return
    let active = true,
      sent = false
    const receive = (event: MessageEvent) => {
      const data = event.data
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== 'null' ||
        data?.channel !== SESSION_MEDIA_CHANNEL ||
        data.token !== token ||
        data.id !== job.id
      )
        return
      if (data.ready && !sent) {
        sent = true
        void loadMediaRuntime(job.engine)
          .then((assets) => {
            if (!active || sessionMediaExecution.snapshot()?.id !== job.id) return
            const { id, sessionId: _sessionId, ...payload } = job
            frame.current?.contentWindow?.postMessage({ id, token, request: { ...payload, assets } }, '*', [
              assets.script.buffer,
              ...(assets.wasm ? [assets.wasm.buffer] : []),
              ...job.sources.map((source) => source.bytes.buffer),
              ...(job.soundtrack ? [job.soundtrack.bytes.buffer] : []),
            ])
          })
          .catch((error) => sessionMediaExecution.fail(job.id, error))
      } else if (sent && data.result) sessionMediaExecution.receive(job.id, data.result)
    }
    window.addEventListener('message', receive)
    return () => {
      active = false
      window.removeEventListener('message', receive)
    }
  }, [job, token])
  if (!job || !html) return null
  return (
    <iframe
      ref={frame}
      key={job.id}
      title="Local media processing"
      aria-hidden
      tabIndex={-1}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={html}
      onError={() => sessionMediaExecution.fail(job.id, Error('Local media worker could not start'))}
      style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', border: 0 }}
    />
  )
}
