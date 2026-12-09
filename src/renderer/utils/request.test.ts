import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  platform: { type: 'desktop', getVersion: vi.fn(async () => '1.0.0') },
  capacitorPlatform: 'web',
  desktopDirectRequest: vi.fn(),
  mobileRequest: vi.fn(),
}))

vi.mock('@/platform', () => ({ default: mocks.platform }))
vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>()
  return { ...core, Capacitor: { ...core.Capacitor, getPlatform: () => mocks.capacitorPlatform } }
})
vi.mock('./desktop-direct-request', () => ({ desktopDirectRequestFromWindow: mocks.desktopDirectRequest }))
vi.mock('./mobile-request', () => ({ handleMobileRequest: mocks.mobileRequest }))

import { apiRequest } from './request'

describe('provider API request routing', () => {
  afterEach(() => {
    mocks.platform.type = 'desktop'
    mocks.capacitorPlatform = 'web'
    mocks.platform.getVersion.mockClear()
    mocks.desktopDirectRequest.mockReset()
    mocks.mobileRequest.mockReset()
    vi.unstubAllGlobals()
  })

  it('uses the main-process direct transport for remote desktop targets when compatibility is enabled', async () => {
    const response = new Response('ok')
    mocks.desktopDirectRequest.mockResolvedValue(response)
    const rendererFetch = vi.fn()
    vi.stubGlobal('fetch', rendererFetch)

    await expect(
      apiRequest.post('https://provider.example/v1/chat', { authorization: 'Bearer secret' }, '{"stream":true}', {
        useProxy: true,
        retry: 0,
      })
    ).resolves.toBe(response)

    expect(mocks.desktopDirectRequest).toHaveBeenCalledWith(
      'https://provider.example/v1/chat',
      'POST',
      expect.any(Headers),
      '{"stream":true}',
      undefined
    )
    const headers = mocks.desktopDirectRequest.mock.calls[0][2] as Headers
    expect(headers.get('CHATBOX-TARGET-URI')).toBeNull()
    expect(rendererFetch).not.toHaveBeenCalled()
  })

  it('lets fetch supply multipart boundaries for transcription uploads without enabling a relay', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetch)
    const file = new FormData(); file.set('file', new Blob(['audio']), 'sample.wav')
    await apiRequest.post('https://api.venice.ai/api/v1/audio/transcriptions', { Authorization: 'Bearer secret', 'Content-Type': 'application/json' }, file, { useProxy: false, retry: 0 })
    expect(fetch).toHaveBeenCalledTimes(1)
    const request = fetch.mock.calls[0][1]
    expect(request.body).toBe(file); expect(request.headers.has('Content-Type')).toBe(false)
    expect(request.headers.has('CHATBOX-TARGET-URI')).toBe(false); expect(mocks.desktopDirectRequest).not.toHaveBeenCalled()
  })

  it('keeps local desktop targets in the renderer', async () => {
    const response = new Response('ok')
    const rendererFetch = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', rendererFetch)

    await expect(apiRequest.get('http://127.0.0.1:11434/api/tags', {}, { useProxy: true, retry: 0 })).resolves.toBe(
      response
    )

    expect(rendererFetch).toHaveBeenCalledWith(
      'http://127.0.0.1:11434/api/tags',
      expect.objectContaining({ method: 'GET' })
    )
    expect(mocks.desktopDirectRequest).not.toHaveBeenCalled()
  })

  it.each(['localhost', '127.0.0.1', '[::1]', '192.168.10.2', '10.0.0.2', '172.31.0.2'])(
    'uses the native Android connection for %s with compatibility disabled',
    async (host) => {
      mocks.platform.type = 'mobile'
      mocks.capacitorPlatform = 'android'
      const url = `http://${host}:11434/v1/models`
      mocks.mobileRequest.mockResolvedValue(new Response('{}'))
      const fetch = vi.fn()
      vi.stubGlobal('fetch', fetch)
      await apiRequest.get(url, { Authorization: 'Bearer fixture' })
      expect(mocks.mobileRequest).toHaveBeenCalledWith(url, 'GET', expect.any(Headers), undefined, undefined)
      expect((mocks.mobileRequest.mock.calls[0][2] as Headers).get('CHATBOX-TARGET-URI')).toBeNull()
      expect(fetch).not.toHaveBeenCalled()
    }
  )

  it.each(['203.0.113.42', '172.32.0.1', '192.168.10.2.example.com', 'localhost.example.com', 'localhost@203.0.113.42'])(
    'rejects HTTP for %s before invoking any transport',
    async (host) => {
      mocks.platform.type = 'mobile'
      mocks.capacitorPlatform = 'android'
      const fetch = vi.fn()
      vi.stubGlobal('fetch', fetch)
      await expect(apiRequest.get(`http://${host}/v1/models`, {}, { useProxy: true })).rejects.toThrow('Use HTTPS')
      expect(mocks.mobileRequest).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    }
  )

  it('preserves the ApiError contract for failed desktop direct responses', async () => {
    mocks.desktopDirectRequest.mockResolvedValue(
      new Response('upstream unavailable', { status: 503, headers: { 'Retry-After': '10' } })
    )

    const request = apiRequest.get('https://provider.example/v1/models', {}, { useProxy: true, retry: 0 })

    await expect(request).rejects.toMatchObject({
      message: 'API Error: Status Code 503',
      responseBody: 'upstream unavailable',
      statusCode: 503,
      retryAfter: '10',
    })
  })

  it('preserves AbortError without retrying a cancelled desktop direct request', async () => {
    const abortError = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
    mocks.desktopDirectRequest.mockRejectedValue(abortError)

    const request = apiRequest.get('https://provider.example/v1/models', {}, { useProxy: true, retry: 3 })

    await expect(request).rejects.toBe(abortError)
    expect(mocks.desktopDirectRequest).toHaveBeenCalledTimes(1)
  })

  it('keeps the relay behavior for remote web targets', async () => {
    mocks.platform.type = 'web'
    const response = new Response('ok')
    const rendererFetch = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', rendererFetch)

    await apiRequest.get('https://provider.example/v1/models', {}, { useProxy: true, retry: 0 })

    expect(rendererFetch).toHaveBeenCalledWith(
      'https://cors-proxy.chatboxai.app/proxy-api/completions',
      expect.objectContaining({ method: 'GET' })
    )
    const headers = rendererFetch.mock.calls[0][1].headers as Headers
    expect(headers.get('CHATBOX-TARGET-URI')).toBe('https://provider.example/v1/models')
    expect(mocks.desktopDirectRequest).not.toHaveBeenCalled()
  })
})
