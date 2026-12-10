import { subscribeMobileExecutionAvailability } from '@/native/generation-background'
import { buildExecutionHtml, EXECUTION_MESSAGE_CHANNEL } from '@shared/mobile-work/execution-html'
import { workerSource } from '@shared/mobile-work/generated/worker-source'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { receiveExecutionMessage } from './execution-message'
import { capacitorExecution } from './execution-service'
import { createSandboxNetworkBridge } from '@/packages/session-resources/sandbox-network'

export default function MobileExecutionHost() {
  const job = useSyncExternalStore(
    capacitorExecution.subscribe,
    capacitorExecution.getSnapshot,
    capacitorExecution.getSnapshot
  )
  const frame = useRef<HTMLIFrameElement>(null)
  const page = useMemo(() => {
    if (!job) return null
    const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')
    return { token, html: buildExecutionHtml(job, workerSource, { type: 'parent', token }) }
  }, [job])

  useEffect(() => {
    const unsubscribe = subscribeMobileExecutionAvailability((available) => capacitorExecution.setForeground(available))
    if (!unsubscribe) return
    return () => {
      unsubscribe()
      capacitorExecution.setForeground(false)
    }
  }, [])

  useEffect(() => {
    if (!job || !page) return
    const network = createSandboxNetworkBridge(job.context?.networkSessionId, networkReply =>
      frame.current?.contentWindow?.postMessage({ id: job.id, token: page.token, networkReply }, '*'))
    const receive = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && event.origin === 'null' && event.data?.networkRequest &&
          event.data.channel === EXECUTION_MESSAGE_CHANNEL && event.data.token === page.token && event.data.id === job.id) {
        network.receive(event.data.networkRequest)
        return
      }
      receiveExecutionMessage(event, frame.current?.contentWindow ?? null, job.id, page.token, capacitorExecution)
    }
    window.addEventListener('message', receive)
    return () => {
      network.close()
      window.removeEventListener('message', receive)
    }
  }, [job, page])

  if (!job || !page) return null
  return (
    <iframe
      ref={frame}
      key={job.id}
      title="Local code execution"
      aria-hidden="true"
      tabIndex={-1}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={page.html}
      style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', border: 0 }}
      onError={() => capacitorExecution.fail(job.id, new Error('Execution host failed'))}
    />
  )
}
