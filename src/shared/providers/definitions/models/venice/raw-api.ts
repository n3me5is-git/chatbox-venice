import { z } from 'zod'
import { readMediaBytes } from './media'

const base = 'https://api.venice.ai/api/v1'
const credentialManagement = /^\/(?:api[_-]?keys|keys|x402|accounts?|users?|auth|admin)(?:\/|$)/i
const keyInformation = new Set(['/api_keys/rate_limits', '/api_keys/rate_limit_logs'])
const field = z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/)
const file = z.object({
  field, name: z.string().regex(/^[\w .()\-]{1,160}$/),
  mimeType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(100),
  base64: z.string().max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict()
export const veniceRawInput = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z.string().max(300).describe('Path relative to Venice API v1, such as /models. Supply query values separately.'),
  query: z.record(field, z.string().max(2000)).optional(),
  body: z.unknown().optional().describe('Use JSON or multipart, one at a time.'),
  multipart: z.object({ fields: z.record(field, z.string().max(64_000)).optional(), files: z.array(file).max(4).optional() }).strict().optional(),
  request_id: z.string().min(1).max(128).optional().describe('Stable ID required for writes through an app-wide MCP endpoint.'),
}).strict()
export type VeniceRawInput = z.infer<typeof veniceRawInput>
export const veniceRawDescription = 'Make a direct authenticated request to the official Venice inference API. Use the Venice OpenAPI specification at https://docs.venice.ai/swagger.yaml for paths and payloads. Returns HTTP status, MIME type and JSON, text, or base64 binary. Requests may incur charges. This tool does not implement client-side E2EE, streaming, local file access or account credential management.'

export function veniceRawUrl(input: VeniceRawInput) {
  if (!/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(input.path) ||
    (credentialManagement.test(input.path) && !(input.method === 'GET' && keyInformation.has(input.path)))) {
    throw Error('Use an inference API path relative to Venice v1')
  }
  const url = new URL(base + input.path)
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

export async function callVeniceRaw(input: VeniceRawInput, apiKey: string, signal?: AbortSignal, request = fetch) {
  const url = veniceRawUrl(input)
  if (input.body !== undefined && input.multipart || input.method === 'GET' && (input.body !== undefined || input.multipart)) {
    throw Error('GET has no body. Select JSON or multipart for a write.')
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
    if (!body || new TextEncoder().encode(body).length > 6 * 1024 * 1024) throw Error('Venice raw request exceeds the size limit')
  }
  const timeout = AbortSignal.timeout(90_000)
  const response = await request(url, { method: input.method, headers, body, redirect: 'error', credentials: 'omit',
    referrerPolicy: 'no-referrer', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  const mimeType = (response.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim().toLowerCase()
  const result = { status: response.status, ok: response.ok, mimeType }
  if (!response.body) return result
  const bytes = await readMediaBytes(response, 6 * 1024 * 1024)
  try {
    if (mimeType.endsWith('/json') || mimeType.endsWith('+json')) {
      const text = new TextDecoder().decode(bytes)
      try { return { ...result, json: JSON.parse(text) as unknown } } catch { return { ...result, text } }
    }
    if (mimeType.startsWith('text/')) return { ...result, text: new TextDecoder().decode(bytes) }
    let raw = ''
    for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return { ...result, base64: btoa(raw) }
  } finally { bytes.fill(0) }
}
