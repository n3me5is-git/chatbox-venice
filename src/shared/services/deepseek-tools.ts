import { throwIfAborted } from '@chatbox/core/utils/abort'
import { ApiError } from '../models/errors'
import type { ApiRequestOptions } from '../types/adapters'

export const DEEPSEEK_TOOL_ORIGIN = 'https://api.deepseek.com/v1'
export const DEEPSEEK_ASR_MODEL = 'deepseek-asr'
export const DEEPSEEK_ASR_SECONDS = 120
const MAX_ASR_BYTES = 8 * 1024 * 1024
const MAX_OCR_BYTES = 100 * 1024 * 1024

export type DeepSeekToolTransport = (options: ApiRequestOptions) => Promise<Response>
type Payload = Record<string, unknown>

export class DeepSeekToolError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = 'DeepSeekToolError'
  }
}

function object(value: unknown): Payload | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Payload : undefined
}

function webUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 8192) return
  try {
    const url = new URL(value.trim())
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url
  } catch {
    return
  }
}

export function isDeepSeekOcrFile(name: string): boolean {
  return /\.(pdf|docx?|pptx?|png|jpe?g|webp|gif|bmp|tiff?)$/i.test(name)
}

export class DeepSeekTools {
  constructor(private readonly apiKey: string, private readonly transport: DeepSeekToolTransport) {}

  private async request(tool: 'search' | 'fetch' | 'ocr' | 'asr', body: FormData | string, signal?: AbortSignal) {
    throwIfAborted(signal)
    const apiKey = this.apiKey.trim()
    if (!apiKey) throw new DeepSeekToolError('Configure the DeepSeek API key in provider settings.')
    const response = await this.transport({
      url: `${DEEPSEEK_TOOL_ORIGIN}/tools/${tool}`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      signal,
      retry: 0,
    }).catch(error => {
      if (error instanceof ApiError && error.statusCode !== undefined) {
        throw new DeepSeekToolError('DeepSeek request failed (HTTP {{status}}).', error.statusCode)
      }
      throw error
    })
    throwIfAborted(signal)
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new DeepSeekToolError('DeepSeek request failed (HTTP {{status}}).', response.status)
    }
    const payload = object(await response.json().catch(() => undefined))
    throwIfAborted(signal)
    if (!payload || payload.error) throw new DeepSeekToolError('DeepSeek returned an unusable result.')
    return payload
  }

  async search(query: string, signal?: AbortSignal) {
    const normalized = Array.from(query.trim()).slice(0, 128).join('')
    if (!normalized) throw new DeepSeekToolError('Enter a search query.')
    const result = await this.request('search', JSON.stringify({ query: normalized, count: 8 }), signal)
    if (!Array.isArray(result.results)) throw new DeepSeekToolError('DeepSeek returned an unusable result.')
    return result.results.slice(0, 8).flatMap((record: unknown) => {
      const item = object(record)
      const url = webUrl(item?.url)
      if (!url || typeof item?.title !== 'string' || !item.title.trim()) return []
      const snippet = item.summary ?? item.snippet
      return [{ title: item.title, link: url.href, snippet: typeof snippet === 'string' ? snippet : '' }]
    })
  }

  async readPage(target: string, signal?: AbortSignal) {
    const url = webUrl(target)
    if (!url) throw new DeepSeekToolError('Choose a valid HTTP or HTTPS link.')
    const result = await this.request('fetch', JSON.stringify({ url: url.href }), signal)
    if (typeof result.content !== 'string' || !result.content.trim()) {
      throw new DeepSeekToolError('DeepSeek returned an unusable result.')
    }
    return {
      url: url.href,
      title: typeof result.title === 'string' && result.title.trim() ? result.title : url.hostname,
      content: result.content,
    }
  }

  async extract(file: File, signal?: AbortSignal) {
    if (!file.size || file.size > MAX_OCR_BYTES || !isDeepSeekOcrFile(file.name)) {
      throw new DeepSeekToolError('DeepSeek OCR requires a supported document or image up to 100 MiB.')
    }
    const form = new FormData()
    form.set('purpose', 'text_recognition')
    form.set('file', file)
    const result = await this.request('ocr', form, signal)
    if (!Array.isArray(result.pages)) throw new DeepSeekToolError('DeepSeek returned an unusable result.')
    const pages = result.pages.map(object)
    if (pages.some(page => page?.finish_reason === 'length')) {
      throw new DeepSeekToolError('DeepSeek cut off one or more pages. Split the document and try again.')
    }
    const text = pages
      .flatMap(page => typeof page?.index === 'number' && typeof page.text === 'string'
        ? [{ index: page.index, text: page.text }]
        : [])
      .sort((a, b) => a.index - b.index)
      .map(page => page.text.replace(/<｜box｜>[\s\S]*?<｜\/box｜>/g, '')
        .replace(/<｜ref｜>([\s\S]*?)<｜\/ref｜>/g, '$1').trim())
      .filter(Boolean)
      .join('\n\n')
    if (!text) throw new DeepSeekToolError('DeepSeek returned an unusable result.')
    return text
  }

  async transcribe(file: File, signal?: AbortSignal) {
    if (!file.size || file.size > MAX_ASR_BYTES || !/\.(wav|ogg)$/i.test(file.name)) {
      throw new DeepSeekToolError('DeepSeek accepts PCM WAV or Ogg Opus up to 8 MiB and 2 minutes.')
    }
    const form = new FormData()
    form.set('file', file)
    const result = await this.request('asr', form, signal)
    if (typeof result.text !== 'string' || result.text.length > 128_000) {
      throw new DeepSeekToolError('DeepSeek returned an unusable result.')
    }
    return result.text
  }
}
