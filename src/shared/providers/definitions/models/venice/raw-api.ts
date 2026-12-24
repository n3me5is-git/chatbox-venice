import { z } from 'zod'
import { readMediaBytes } from './media'
import { veniceHttpBodyLimit, veniceApiBase, veniceHttpMethods, veniceHttpReadOnly, veniceInferencePath } from '../../../../venice-http'
const field = z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/)
const file = z.object({
  field, name: z.string().regex(/^[\w .()\-]{1,160}$/),
  mimeType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(100),
  base64: z.string().max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict()
export const veniceRawInput = z.object({
  method: z.enum(veniceHttpMethods),
  path: z.string().max(300).describe('Path relative to Venice API v1, such as /models. Supply query values separately.'),
  query: z.record(field, z.string().max(2000)).optional(),
  body: z.unknown().optional().describe('Use JSON or multipart, one at a time.'),
  multipart: z.object({ fields: z.record(field, z.string().max(64_000)).optional(), files: z.array(file).max(4).optional() }).strict().optional(),
  request_id: z.string().min(1).max(128).optional().describe('Stable ID required for writes through an app-wide MCP endpoint.'),
}).strict()
export type VeniceRawInput = z.infer<typeof veniceRawInput>
export const veniceRawDescription = 'Make a direct authenticated request to the official Venice inference API. Use the Venice OpenAPI specification at https://docs.venice.ai/swagger.yaml for paths and payloads. Returns HTTP status, MIME type and JSON, text, or base64 binary up to 6 MiB. Requests may incur charges. This inline tool does not implement client-side E2EE, streaming, local file access or account credential management.'

export function veniceRawUrl(input: VeniceRawInput) {
  if (!veniceInferencePath(input.method, input.path)) {
    throw Error('Use an inference API path relative to Venice v1')
  }
  const url = new URL(veniceApiBase + input.path)
  for (const [name, value] of Object.entries(input.query ?? {})) url.searchParams.append(name, value)
  if (url.search.length > 16_000) throw Error('Venice raw query exceeds the size limit')
  return url
}

export function veniceRawReview(input: VeniceRawInput) {
  const url = veniceRawUrl(input)
  const visible = input.multipart
    ? { fields: input.multipart.fields, files: input.multipart.files?.map(({ field, name, mimeType, base64 }) => ({ field, name, mimeType, encodedLength: base64.length })) }
    : input.body
  const detail = JSON.stringify(visible) ?? ''
  return [input.method + ' ' + url.pathname + url.search, detail.slice(0, 4000)].filter(Boolean).join('\n')
}

function sanitizeProviderError(text: string, key: string) {
  return text.replaceAll(key, '[redacted]')
    .replace(/(?:Bearer\s+|VENICE_INFERENCE_KEY_)[a-zA-Z0-9._-]+/gi, '[redacted]')
    .replace(/data:[^\s,]*;base64,[a-zA-Z0-9+/=]+/gi, '[media]')
    .replace(/https?:\/\/[^\s?]+\?[^\s]+/gi, '[signed link]')
}

export async function callVeniceRaw(input: VeniceRawInput, apiKey: string, signal?: AbortSignal, request = fetch, workspaceFiles = false) {
  const url = veniceRawUrl(input)
  if (input.body !== undefined && input.multipart || veniceHttpReadOnly(input.method) && (input.body !== undefined || input.multipart)) {
    throw Error('GET and HEAD have no body. Select JSON or multipart for a write.')
  }
  const headers: Record<string, string> = { Authorization: 'Bearer ' + apiKey }
  let body: BodyInit | undefined
  if (input.multipart) {
    const form = new FormData()
    for (const [name, value] of Object.entries(input.multipart.fields ?? {})) form.append(name, value)
    const files = input.multipart.files ?? []
    if (files.reduce((sum, part) => sum + part.base64.length, 0) > 2_800_000) throw Error('Venice raw upload exceeds the size limit')
    for (const part of files) {
      const decoded = Uint8Array.from(atob(part.base64), value => value.charCodeAt(0))
      try { form.append(part.field, new Blob([decoded], { type: part.mimeType }), part.name) } finally { decoded.fill(0) }
    }
    body = form
  } else if (input.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(input.body)
    if (!body || new TextEncoder().encode(body).length > (workspaceFiles ? veniceHttpBodyLimit(input.path, 'application/json') : 6 * 1024 * 1024)) throw Error('Venice raw request exceeds the size limit')
  }
  const timeout = AbortSignal.timeout(90_000)
  const response = await request(url, { method: input.method, headers, body, redirect: 'error', credentials: 'omit',
    referrerPolicy: 'no-referrer', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  const mimeType = (response.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim().toLowerCase()
  const requestId = response.headers.get('x-request-id') || response.headers.get('x-venice-request-id')
  const result = { status: response.status, ok: response.ok, mimeType, ...(requestId && /^[a-zA-Z0-9_.:-]{1,128}$/.test(requestId) ? { requestId } : {}) }
  if (!response.body) return result
  const bytes = await readMediaBytes(response, 6 * 1024 * 1024)
  try {
    if (mimeType.endsWith('/json') || mimeType.endsWith('+json')) {
      const text = new TextDecoder().decode(bytes)
      try {
        const json: unknown = JSON.parse(text, response.ok ? undefined : (name, value) => {
          if (/^(?:authorization|api[_-]?key|token|prompt|input|body|request|base64|headers|cookie|secret|password)$/i.test(name)) return '[redacted]'
          return typeof value === 'string' ? sanitizeProviderError(value, apiKey) : value
        })
        return { ...result, json }
      } catch { return { ...result, text: response.ok ? text : sanitizeProviderError(text, apiKey) } }
    }
    if (mimeType.startsWith('text/') || !response.ok) {
      const text = new TextDecoder().decode(bytes)
      return { ...result, text: response.ok ? text : sanitizeProviderError(text, apiKey) }
    }
    let raw = ''
    for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return { ...result, base64: btoa(raw) }
  } finally { bytes.fill(0) }
}
