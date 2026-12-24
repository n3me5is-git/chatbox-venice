import { CapacitorHttp } from '@capacitor/core'
import { backgroundStreamFetch, isBackgroundStreamRequest } from '@shared/utils/background-stream'
import { LOCAL_PROVIDER_TIMEOUT_MS } from '@shared/utils/network_utils'
import {
  backgroundStreamBridge,
  backgroundStreamPrototypeEnabled,
  subscribeBackgroundStreamResume,
} from '@/native/background-stream'
import { createNativeResponse } from '@/native/stream-http'
import { bytesToBase64 } from '@/platform/binary-chunks'
import { ApiError } from '../../shared/models/errors'
import { androidProviderHttpAddressError, androidProviderHttpRedirectError, getAndroidProviderHttp } from './android-provider-http'

export function handleMobileRequest(
  url: string,
  method: string,
  headers: Headers,
  body?: RequestInit['body'],
  signal?: AbortSignal
): Promise<Response> {
  const androidHttp = getAndroidProviderHttp(url)
  if (androidHttp === 'blocked') return Promise.reject(new Error(androidProviderHttpAddressError()))
  if (androidHttp !== 'local' && backgroundStreamPrototypeEnabled && isBackgroundStreamRequest(url, body, headers)) {
    return backgroundStreamFetch(
      backgroundStreamBridge,
      url,
      { method, headers, body, signal },
      subscribeBackgroundStreamResume,
      () => handleDefaultMobileRequest(url, method, headers, body, signal)
    )
  }
  return handleDefaultMobileRequest(url, method, headers, body, signal, androidHttp === 'local')
}

async function handleDefaultMobileRequest(
  url: string,
  method: string,
  headers: Headers,
  body?: RequestInit['body'],
  signal?: AbortSignal,
  localHttp = false
): Promise<Response> {
  signal?.throwIfAborted()
  // Let the browser serialize multipart bodies before sending them through Capacitor.
  const nativeRequest = localHttp && body != null && typeof body !== 'string'
    ? new Request(url, { method, headers, body })
    : undefined
  const requestHeaders = nativeRequest?.headers || headers
  const headerObj: Record<string, string> = {}
  requestHeaders.forEach((value, key) => {
    headerObj[key] = value
  })
  let isStreaming = false
  if (typeof body === 'string') {
    try { isStreaming = JSON.parse(body)?.stream === true } catch { /* OAuth form bodies are not JSON. */ }
  }

  if (isStreaming) {
    const response = await createNativeResponse(
      {
        url, method, headers: { ...headerObj, Accept: 'text/event-stream' }, body: body as string,
        ...(localHttp ? { redirect: 'error' as const } : {}),
      },
      { signal, ...(localHttp ? { responseTimeoutMs: LOCAL_PROVIDER_TIMEOUT_MS } : {}) }
    ).catch((error: unknown) => {
      if (localHttp && error instanceof Error && error.message.startsWith('HTTP redirect rejected')) {
        throw new Error(androidProviderHttpRedirectError())
      }
      throw error
    })
    if (!response.ok) {
      const errorBody = await readErrorBody(response)
      if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
      throw new ApiError(
        `Status Code ${response.status}`,
        errorBody,
        response.status,
        response.headers.get('x-request-id') || response.headers.get('x-venice-request-id') || undefined,
        response.headers.get('retry-after') ?? undefined
      )
    }
    return response
  }

  const encodeBinary = nativeRequest && !(body instanceof URLSearchParams)
  const data = nativeRequest
    ? encodeBinary
      ? bytesToBase64(new Uint8Array(await nativeRequest.arrayBuffer()))
      : await nativeRequest.text()
    : body
  signal?.throwIfAborted()
  const response = await CapacitorHttp.request({
    url,
    method,
    headers: headerObj,
    data,
    responseType: localHttp ? 'arraybuffer' : 'text',
    ...(encodeBinary ? { dataType: 'file' } : {}),
    ...(localHttp ? { disableRedirects: true, connectTimeout: 15_000, readTimeout: LOCAL_PROVIDER_TIMEOUT_MS } : {}),
  })
  signal?.throwIfAborted()

  const responseHeaders = new Headers(response.headers)
  if (localHttp && [301, 302, 303, 307, 308].includes(response.status)) {
    throw new Error(androidProviderHttpRedirectError())
  }
  const rawData = typeof response.data === 'string' ? response.data : JSON.stringify(response.data)
  // Treat status 0 or < 200 as errors, in addition to >= 400
  if (response.status === 0 || response.status < 200 || response.status >= 400) {
    throw new ApiError(
      `Status Code ${response.status}`,
      rawData,
      response.status,
      responseHeaders.get('x-request-id') || responseHeaders.get('x-venice-request-id') || undefined,
      responseHeaders.get('retry-after') ?? undefined
    )
  }
  const noBody = method === 'HEAD' || [204, 205, 304].includes(response.status)
  // Capacitor parses application/json regardless of responseType. All other
  // successful responses requested as arraybuffer arrive as base64 on Android.
  const responseData = noBody ? null : !localHttp ? rawData :
    responseHeaders.get('Content-Type')?.includes('application/json') ? JSON.stringify(response.data) :
    Uint8Array.from(atob(rawData), (char) => char.charCodeAt(0))

  return new Response(responseData, {
    status: response.status,
    headers: responseHeaders,
  })
}

async function readErrorBody(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let remaining = 64 * 1024
  let text = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), 5_000)
  })
  try {
    while (remaining > 0) {
      const result = await Promise.race([reader.read(), timeout])
      if (!result || result.done) break
      const chunk = result.value.subarray(0, remaining)
      text += decoder.decode(chunk, { stream: true })
      remaining -= chunk.byteLength
    }
  } catch {
    // The HTTP status remains useful when the error response body is interrupted.
  } finally {
    clearTimeout(timer)
    void reader.cancel().catch(() => undefined)
  }
  return text + decoder.decode()
}
