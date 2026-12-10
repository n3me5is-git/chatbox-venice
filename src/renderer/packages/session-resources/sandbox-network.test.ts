import { expect, it, vi } from 'vitest'
import { fetchSandboxNetwork } from './sandbox-network'

const request = { url: 'https://example.test/data', method: 'POST', headers: '{"Cookie":"app-cookie","Content-Type":"text/plain"}', body: 'test' }
const signal = () => new AbortController().signal

it('makes a scoped HTTP request without app credentials and returns the raw response bytes', async () => {
  const fetcher = vi.fn(async (_url: URL | RequestInfo, _init?: RequestInit) => new Response('dati', { status: 201 }))
  const authorize = vi.fn(async () => {})
  const response = await fetchSandboxNetwork(request, signal(), authorize, fetcher)
  expect(response).toMatchObject({ status: 201, body_base64: 'ZGF0aQ==' })
  expect(authorize).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenCalledWith(new URL(request.url), expect.objectContaining({ credentials: 'omit', redirect: 'error', body: 'test' }))
  expect(fetcher.mock.calls[0][1]?.headers).toEqual(new Headers({ 'Content-Type': 'text/plain' }))
})

it('rejects denied, revoked, oversized and non-HTTP requests', async () => {
  const fetcher = vi.fn(async () => new Response('fixture'))
  await expect(fetchSandboxNetwork(request, signal(), async () => { throw Error('Disabled') }, fetcher)).rejects.toThrow('Disabled')
  await expect(fetchSandboxNetwork({ ...request, url: 'file:///local' }, signal(), async () => {}, fetcher)).rejects.toThrow('HTTP')
  expect(fetcher).not.toHaveBeenCalled()
  await expect(fetchSandboxNetwork(request, signal(), vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Revoked')), fetcher)).rejects.toThrow('Revoked')
  const large = vi.fn(async () => new Response(new Uint8Array(4 * 1024 * 1024 + 1)))
  await expect(fetchSandboxNetwork(request, signal(), async () => {}, large)).rejects.toThrow('exceeds 4 MB')
})
