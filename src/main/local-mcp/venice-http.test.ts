import { createHash } from 'node:crypto'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultLocalMCPPermissions, LocalMCPApplicationSchema, type LocalMCPGrant } from '../../shared/local-mcp'
import { veniceHttpMaxBytes, veniceHttpPrefix } from '../../shared/venice-http'
import { LocalMCPServer } from './server'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { await Promise.all(cleanup.splice(0).map(stop => stop())) })
const token = 'client-raw-test-token'

async function fixture(raw = true) {
  const fixtureServer = createServer(async (incoming, response) => {
    if (incoming.url?.includes('redirect')) {
      response.writeHead(302, { location: 'https://media.example/download', 'set-cookie': 'upstream-secret=hidden' }).end()
      return
    }
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of incoming) { bytes += chunk.length; hash.update(chunk) }
    if (incoming.url === '/api/v1/video/retrieve') {
      response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': veniceHttpMaxBytes })
      const chunk = Buffer.alloc(256 * 1024, 0x34)
      for (let offset = 0; offset < veniceHttpMaxBytes; offset += chunk.length) {
        if (!response.write(chunk)) await once(response, 'drain')
      }
      response.end()
    } else {
      response.writeHead(202, { 'content-type': 'application/json' }).end(JSON.stringify({ bytes,
        hash: hash.digest('hex'), query: incoming.url, authorized: incoming.headers.authorization === 'Bearer upstream-test-key',
        contentType: incoming.headers['content-type'], hasCookie: Boolean(incoming.headers.cookie) }))
    }
  })
  fixtureServer.listen(0, '127.0.0.1')
  await once(fixtureServer, 'listening')
  cleanup.push(async () => { const closed = once(fixtureServer, 'close'); fixtureServer.close(); fixtureServer.closeAllConnections(); await closed })
  const port = (fixtureServer.address() as { port: number }).port
  const authorize = vi.fn(async () => 'upstream-test-key')
  const open = vi.fn<NonNullable<ConstructorParameters<typeof LocalMCPServer>[1]>>((url, options, receive) =>
    request(new URL(url.pathname + url.search, 'http://127.0.0.1:' + port), options, receive))
  const server = new LocalMCPServer({
    authorizeVeniceHTTP: authorize, listTools: async () => [], listResources: async () => [], readResource: async () => null, callTool: async () => null,
  }, open)
  cleanup.push(() => server.stop())
  const g = await server.start({ sessionId: 'application', endpointId: crypto.randomUUID(), port: 0,
    application: LocalMCPApplicationSchema.parse({ name: 'Raw test', mode: 'router', veniceRaw: raw }),
    permissions: { ...defaultLocalMCPPermissions, venice: true },
  }, token) as LocalMCPGrant
  const base = new URL(veniceHttpPrefix, g.url).href
  return { base, authorize, open, server }
}

it('passes an upload and a 50 MiB video as bytes over HTTP, preserving status and URL parameters', async () => {
  const { base, authorize, open } = await fixture()
  const headers = { Authorization: 'Bearer ' + token }
  const body = new Uint8Array(8 * 1024 * 1024).fill(0x28)
  const accepted = await fetch(base + '/video/queue?mode=raw&mode=repeat', { method: 'POST', headers: {
    ...headers, 'Content-Type': 'application/json', Cookie: 'never-forward=1',
  }, body })
  expect(accepted.status).toBe(202)
  expect(await accepted.json()).toEqual({ bytes: body.length, hash: createHash('sha256').update(body).digest('hex'),
    query: '/api/v1/video/queue?mode=raw&mode=repeat', authorized: true, contentType: 'application/json', hasCookie: false })
  expect(authorize).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ method: 'POST', path: '/video/queue', bytes: body.length }), expect.any(AbortSignal))
  expect(open.mock.calls[0][0].origin).toBe('https://api.venice.ai')

  const video = await fetch(base + '/video/retrieve', { method: 'POST', headers })
  expect(video.headers.get('content-type')).toBe('video/mp4')
  const hash = createHash('sha256')
  let bytes = 0
  const reader = video.body!.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      hash.update(value)
    }
  } finally { reader.releaseLock() }
  const expected = createHash('sha256')
  const repeated = new Uint8Array(1024 * 1024).fill(0x34)
  for (let i = 0; i < 50; i++) expected.update(repeated)
  expect(bytes).toBe(veniceHttpMaxBytes)
  expect(hash.digest('hex')).toBe(expected.digest('hex'))
}, 15_000)

it('blocks oversized requests and credential routes before admission and does not follow upstream redirects', async () => {
  const { base, authorize, open } = await fixture()
  const headers = { Authorization: 'Bearer ' + token }
  expect((await fetch(base + '/models')).status).toBe(401)
  expect((await fetch(base + '/models', { headers: { ...headers, Origin: 'https://example.com' } })).status).toBe(403)
  expect((await fetch(base + '/api_keys', { headers })).status).toBe(400)
  const uploadStatus = await new Promise<number | undefined>((resolve, reject) => {
    const upload = request(base + '/audio/voices', { method: 'POST', headers: { ...headers, 'Content-Length': veniceHttpMaxBytes + 1 } },
      response => { response.resume(); resolve(response.statusCode) })
    upload.on('error', reject); upload.end()
  })
  expect(uploadStatus).toBe(413)
  expect(authorize).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  const redirect = await fetch(base + '/redirect', { headers, redirect: 'manual' })
  expect(redirect.status).toBe(302)
  expect(redirect.headers.get('location')).toBe('https://media.example/download')
  expect(redirect.headers.get('set-cookie')).toBeNull()
  expect(open).toHaveBeenCalledOnce()
})

it('requires an explicit raw grant independently of Studio access', async () => {
  const { base, authorize, open } = await fixture(false)
  expect((await fetch(base + '/models', { headers: { Authorization: 'Bearer ' + token } })).status).toBe(403)
  expect(authorize).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})
