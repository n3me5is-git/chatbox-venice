import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http'
import { request as httpsRequest, type RequestOptions } from 'node:https'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { veniceApiBase, veniceHttpBodyLimit, veniceHttpMaxBytes, veniceHttpMethods, veniceHttpPrefix, veniceHttpReadOnly, veniceInferencePath } from '../../shared/venice-http'

export type OpenVeniceRequest = (url: URL, options: RequestOptions, onResponse: (response: IncomingMessage) => void) => ClientRequest
export type VeniceHttpApproval = { method: string; path: string; query: string; contentType?: string; bytes: number }

class ProxyError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const requestHeaders = ['accept', 'content-type', 'content-encoding', 'range', 'if-match', 'if-none-match', 'if-modified-since', 'idempotency-key']
const resultHeaders = ['content-type', 'content-length', 'content-encoding', 'content-range', 'content-disposition', 'accept-ranges', 'retry-after', 'x-request-id', 'etag', 'last-modified']

export async function proxyVeniceHTTP(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  signal: AbortSignal,
  authorize: (metadata: VeniceHttpApproval) => Promise<string>,
  openRequest: OpenVeniceRequest = httpsRequest,
) {
  try {
    const method = incoming.method ?? ''
    if (!(veniceHttpMethods as readonly string[]).includes(method)) throw new ProxyError(405, 'Unsupported Venice HTTP method')
    const target = (incoming.url ?? '').slice(veniceHttpPrefix.length)
    const queryStart = target.indexOf('?')
    const path = queryStart < 0 ? target : target.slice(0, queryStart)
    const query = queryStart < 0 ? '' : target.slice(queryStart)
    if (!veniceInferencePath(method, path) || query.length > 16_000 || /[#\s]/.test(query)) throw new ProxyError(400, 'Use a v1-relative Venice inference path')

    if (incoming.headers['transfer-encoding']) throw new ProxyError(411, 'Send a Content-Length for uploads, for example with curl --data-binary @file or -F file=@file')
    const contentLength = incoming.headers['content-length']
    const bytes = contentLength === undefined ? 0 : Number(contentLength)
    const contentType = incoming.headers['content-type']
    if (!Number.isSafeInteger(bytes) || bytes < 0 || (bytes && veniceHttpReadOnly(method))) throw new ProxyError(400, 'Invalid body for this method')
    if (bytes > veniceHttpBodyLimit(path, contentType)) throw new ProxyError(413, 'Venice proxy request exceeds the local size limit')

    let key: string
    try { key = await authorize({ method, path, query, contentType, bytes }) }
    catch (error) { throw new ProxyError(403, String(error instanceof Error ? error.message : error).slice(0, 300)) }
    signal.throwIfAborted()
    if (typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)) throw new ProxyError(503, 'Venice credential is unavailable')

    const headers: Record<string, string> = { authorization: 'Bearer ' + key, 'accept-encoding': 'identity' }
    key = ''
    for (const name of requestHeaders) {
      const value = incoming.headers[name]
      if (typeof value === 'string') headers[name] = value
    }
    if (contentLength !== undefined) headers['content-length'] = String(bytes)
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const upstream = openRequest(new URL(veniceApiBase + path + query), { method, headers, signal }, resolve)
      upstream.once('error', reject)
      if (bytes) incoming.pipe(upstream)
      else upstream.end()
    })

    const status = response.statusCode ?? 502
    const hasBody = method !== 'HEAD' && status !== 204 && status !== 304
    if (hasBody && Number(response.headers['content-length'] ?? 0) > veniceHttpMaxBytes) {
      response.destroy()
      throw new ProxyError(502, 'Venice response exceeds the 50 MiB proxy limit')
    }
    for (const name of resultHeaders) {
      const value = response.headers[name]
      if (value !== undefined) outgoing.setHeader(name, value)
    }
    // Preserve HTTPS delivery URLs without following them or forwarding credentials.
    const location = response.headers.location
    if (status >= 300 && status < 400 && location) {
      try {
        const url = new URL(location, veniceApiBase)
        if (url.protocol === 'https:' && !url.username && !url.password) outgoing.setHeader('location', url.href)
      } catch { /* Ignore malformed redirects. */ }
    }
    outgoing.statusCode = status
    if (!hasBody) { response.resume(); outgoing.end(); return }
    let streamed = 0
    const bound = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        streamed += chunk.length
        if (streamed > veniceHttpMaxBytes) callback(new Error('Venice response exceeds the 50 MiB proxy limit'))
        else callback(null, chunk)
      },
    })
    await pipeline(response, bound, outgoing, { signal })
  } catch (error) {
    incoming.resume()
    if (outgoing.destroyed) return
    if (outgoing.headersSent) { outgoing.destroy(); return }
    // The remote body and response headers may have been set shortly before a failed transfer.
    for (const name of resultHeaders) outgoing.removeHeader(name)
    outgoing.removeHeader('location')
    const status = error instanceof ProxyError ? error.status : signal.aborted ? 504 : 502
    const message = error instanceof ProxyError ? error.message : signal.aborted ? 'Venice request cancelled or timed out' : 'Venice upstream request failed'
    outgoing.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: message }))
  }
}
