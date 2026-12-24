import { isBackgroundStreamRequest } from '@shared/utils/background-stream'
import platform from '@/platform'
import { backgroundStreamPrototypeEnabled } from '@/native/background-stream'
import { ApiError, BaseError, NetworkError } from '../../shared/models/errors'
import { isLocalHost } from '../../shared/utils/network_utils'
import { androidProviderHttpAddressError, getAndroidProviderHttp } from './android-provider-http'
import { desktopDirectRequestFromWindow } from './desktop-direct-request'
import { handleMobileRequest } from './mobile-request'

interface RequestOptions {
  method: string
  headers?: RequestInit['headers']
  body?: RequestInit['body']
  signal?: AbortSignal
  retry?: number
  useProxy?: boolean
}

function getRequestOrigin(url: string): string {
  try {
    return new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost').origin
  } catch {
    return 'unknown'
  }
}

async function retryRequest<T>(fn: () => Promise<T>, retry: number, url: string): Promise<T> {
  let requestError: BaseError | null = null

  for (let i = 0; i <= retry; i++) {
    try {
      return await fn()
    } catch (e) {
      // ApiError represents an upstream response and AbortError is an explicit
      // caller cancellation; neither belongs in the network retry path.
      if (e instanceof ApiError || (e instanceof Error && e.name === 'AbortError')) {
        throw e
      }
      requestError = e instanceof BaseError ? e : new NetworkError((e as Error).message, getRequestOrigin(url))

      if (i < retry) {
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
  }

  throw requestError || new Error('Unknown error')
}

function buildHeaders(options: RequestOptions, url: string): Headers {
  const headers = new Headers(options.headers)
  if (typeof FormData !== 'undefined' && options.body instanceof FormData) headers.delete('Content-Type')
  else if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  if (options.useProxy && !isLocalHost(url) && platform.type !== 'mobile' && platform.type !== 'desktop') {
    headers.set('CHATBOX-TARGET-URI', url)
    headers.set('CHATBOX-PLATFORM', platform.type)
  }

  return headers
}

async function doRequest(url: string, options: RequestOptions): Promise<Response> {
  const { signal, retry = 3, useProxy = false, body, method } = options
  const androidHttp = platform.type === 'mobile' ? getAndroidProviderHttp(url) : undefined
  if (androidHttp === 'blocked') {
    throw new NetworkError(androidProviderHttpAddressError(), getRequestOrigin(url))
  }
  const localAndroidHttp = androidHttp === 'local'
  let requestUrl = url
  const headers = buildHeaders(options, url)
  const nativeBackgroundStream =
    platform.type === 'mobile' && !localAndroidHttp && backgroundStreamPrototypeEnabled && isBackgroundStreamRequest(url, body, headers)

  if (useProxy && !isLocalHost(url) && platform.type !== 'mobile' && platform.type !== 'desktop') {
    const version = await platform.getVersion()
    headers.set('CHATBOX-VERSION', version || 'unknown')
    requestUrl = 'https://cors-proxy.chatboxai.app/proxy-api/completions'
  }

  const makeRequest = async () => {
    let res: Response
    if (localAndroidHttp || (platform.type === 'mobile' && (useProxy || nativeBackgroundStream))) {
      res = await handleMobileRequest(requestUrl, method, headers, body, signal)
    } else if (platform.type === 'desktop' && useProxy && !isLocalHost(url)) {
      res = await desktopDirectRequestFromWindow(requestUrl, method, headers, body, signal)
    } else {
      res = await fetch(requestUrl, { method, headers, body, signal })
    }

    if (!res.ok) {
      const err = await res.text().catch(() => null)
      throw new ApiError(
        `Status Code ${res.status}`,
        err ?? undefined,
        res.status,
        res.headers.get('x-request-id') || res.headers.get('x-venice-request-id') || undefined,
        res.headers.get('retry-after') ?? undefined
      )
    }
    return res
  }

  return retryRequest(makeRequest, nativeBackgroundStream || localAndroidHttp ? 0 : retry, requestUrl)
}

export const apiRequest = {
  async post(
    url: string,
    headers: Record<string, string>,
    body: RequestInit['body'],
    options?: Partial<RequestOptions>
  ) {
    return doRequest(url, { ...options, method: 'POST', headers, body })
  },

  async get(url: string, headers: Record<string, string>, options?: Partial<RequestOptions>) {
    return doRequest(url, { ...options, method: 'GET', headers })
  },
}

export async function fetchWithProxy(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return doRequest(input.toString(), {
    method: init?.method || 'GET',
    headers: init?.headers,
    body: init?.body,
    signal: init?.signal || undefined,
    useProxy: true,
  })
}
