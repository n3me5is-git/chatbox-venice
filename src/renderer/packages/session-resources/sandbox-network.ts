import { z } from 'zod'

const requestSchema = z.object({
  url: z.string().max(4096),
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']),
  body: z.string().max(1024 * 1024),
  headers: z.string().max(8192),
}).strict()
const headerSchema = z.record(z.string(), z.string())
const maxBytes = 4 * 1024 * 1024

export async function fetchSandboxNetwork(input: unknown, signal: AbortSignal, authorize: () => Promise<void>, fetcher: typeof fetch = fetch) {
  signal.throwIfAborted()
  await authorize()
  const { url, method, body, headers } = requestSchema.parse(input)
  const target = new URL(url)
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Use an HTTP(S) URL without embedded credentials')
  }
  if (body && (method === 'GET' || method === 'HEAD')) throw new Error('GET and HEAD requests take no body')
  const requestHeaders = new Headers(headerSchema.parse(JSON.parse(headers)))
  requestHeaders.delete('cookie')
  requestHeaders.delete('cookie2')
  requestHeaders.delete('proxy-authorization')
  signal.throwIfAborted()
  const response = await fetcher(target, {
    method, headers: requestHeaders, body: body || undefined, credentials: 'omit',
    referrerPolicy: 'no-referrer', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  })

  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  if (reader) {
    try {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        length += chunk.value.length
        if (length > maxBytes) throw new Error('Sandbox HTTP response exceeds 4 MB')
        chunks.push(chunk.value)
      }
    } finally {
      await reader.cancel().catch(() => undefined)
      reader.releaseLock()
    }
  }
  signal.throwIfAborted()
  await authorize()
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  let binary = ''
  for (let at = 0; at < bytes.length; at += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 16_384))
  }
  return { status: response.status, content_type: response.headers.get('content-type'), body_base64: btoa(binary) }
}

export async function sandboxNetworkContext(sessionId: string): Promise<{ networkSessionId: string } | undefined> {
  const { sessionFiles } = await import('./files')
  const index = await sessionFiles.index(sessionId, true)
  return index.sandboxNetwork === true && index.toolsEnabled !== false ? { networkSessionId: sessionId } : undefined
}

export function createSandboxNetworkBridge(
  sessionId: string | undefined,
  reply: (message: { id: number; result?: Awaited<ReturnType<typeof fetchSandboxNetwork>>; error?: string }) => void,
  requiresPython = false
) {
  const controller = new AbortController()
  const requests = new Set<number>()
  let closed = false
  const authorize = async () => {
    if (!sessionId) throw new Error('Sandbox network access is disabled')
    const { sessionFiles } = await import('./files')
    const index = await sessionFiles.index(sessionId, true)
    if (index.sandboxNetwork !== true || index.toolsEnabled === false || requiresPython && index.pythonEnabled !== true) {
      throw new Error('Sandbox network access is disabled')
    }
  }
  const checkPermission = (event: Event) => {
    if ((event as CustomEvent).detail === sessionId) {
      void authorize().catch(error => controller.abort(error))
    }
  }
  if (sessionId) window.addEventListener('session-resources:changed', checkPermission)
  return {
    receive(value: unknown) {
      if (closed || !value || typeof value !== 'object') return
      const { id, ...request } = value as Record<string, unknown>
      if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 8 || requests.has(id)) return
      requests.add(id)
      void fetchSandboxNetwork(request, controller.signal, authorize).then(
        result => { if (!closed) reply({ id, result }) },
        error => { if (!closed) reply({ id, error: String(error instanceof Error ? error.message : error).slice(0, 500) }) }
      )
    },
    close() {
      closed = true
      controller.abort()
      window.removeEventListener('session-resources:changed', checkPermission)
    },
  }
}
