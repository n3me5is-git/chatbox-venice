
import type { ProviderModelInfo } from '../../types'
import type { ModelDependencies } from '../../types/adapters'

export type ExtraBody = Record<string, unknown>

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function mergeExtraBody(body: Record<string, unknown>, extra: ExtraBody): Record<string, unknown> {
  const result = { ...body }
  for (const [key, value] of Object.entries(extra)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error(`Invalid JSON parameter: ${key}`)
    // The stream parser is selected before dispatch and must match the request.
    if (key === 'stream') throw new Error('Set streaming in Chatbox settings instead of the extra JSON')
    result[key] = isObject(value) && isObject(result[key]) ? mergeExtraBody(result[key], value) : value
  }
  return result
}

export function parseExtraBody(text: string): ExtraBody | undefined {
  if (!text.trim()) return undefined
  const value: unknown = JSON.parse(text)
  if (!isObject(value)) throw new Error('Enter a JSON object, for example {"moderation":"low"}')
  mergeExtraBody({}, value)
  return value
}

const searchKeys = ['enable_web_search', 'enable_search', 'web_search', 'web_search_options', 'search_parameters']
const isNativeSearchTool = (tool: unknown): boolean => isObject(tool) && (
  (typeof tool.type === 'string' && /^(?:web_search|web_search_preview)(?:_\d{4}(?:_?\d{2}){2})?$/.test(tool.type)) ||
  'googleSearch' in tool || 'google_search' in tool || 'googleSearchRetrieval' in tool || 'google_search_retrieval' in tool
)

function disableLegacySearch(extra: ExtraBody): ExtraBody {
  const clean = { ...extra }
  for (const key of searchKeys) {
    if (typeof clean[key] === 'boolean') clean[key] = false
    else delete clean[key]
  }
  if (isObject(clean.venice_parameters) && 'enable_web_search' in clean.venice_parameters) {
    clean.venice_parameters = { ...clean.venice_parameters, enable_web_search: 'off' }
  }
  if (Array.isArray(clean.tools)) {
    const tools = clean.tools.filter(tool => !isNativeSearchTool(tool))
    if (tools.length) clean.tools = tools
    else delete clean.tools
  }
  if (isNativeSearchTool(clean.tool_choice)) delete clean.tool_choice
  return clean
}

function enablesSearch(value: unknown): boolean {
  return value != null && value !== false && value !== 'off' && value !== 'none'
}

export function canToggleCustomWebSearch(model?: ProviderModelInfo): boolean {
  if (!model?.nativeWebSearch) return false
  if (Object.keys(model.nativeWebSearchBody ?? {}).length || Object.keys(model.nativeWebSearchOffBody ?? {}).length) return true
  const extra = model.extraBody ?? {}
  return searchKeys.some(key => enablesSearch(extra[key])) ||
    (isObject(extra.venice_parameters) && enablesSearch(extra.venice_parameters.enable_web_search)) ||
    (Array.isArray(extra.tools) && extra.tools.some(isNativeSearchTool))
}

export function resolveCustomChatExtraBody(model: ProviderModelInfo, enabled?: boolean): ExtraBody | undefined {
  if (!model.nativeWebSearch) return model.extraBody
  const extra = model.extraBody ?? {}
  const override = enabled === false ? model.nativeWebSearchOffBody : model.nativeWebSearchBody
  const base = enabled === false ? disableLegacySearch(extra) : extra
  const merged = mergeExtraBody(base, override ?? {})
  if (Array.isArray(base.tools) && Array.isArray(override?.tools)) {
    merged.tools = [...base.tools, ...override.tools]
  }
  return merged
}

export function withExtraBody(dependencies: ModelDependencies, extra?: ExtraBody, preserveChatTools = false): ModelDependencies {
  if (!extra || Object.keys(extra).length === 0) return dependencies
  return {
    ...dependencies,
    request: {
      ...dependencies.request,
      apiRequest: (options) => {
        if (options.method?.toUpperCase() !== 'POST') return dependencies.request.apiRequest(options)
        if (typeof options.body === 'string') {
          let body: unknown
          try { body = JSON.parse(options.body) } catch { return dependencies.request.apiRequest(options) }
          if (isObject(body)) {
            const merged = mergeExtraBody(body, extra)
            if (preserveChatTools && Array.isArray(body.tools) && Array.isArray(extra.tools)) {
              merged.tools = [...body.tools, ...extra.tools]
            }
            return dependencies.request.apiRequest({ ...options, body: JSON.stringify(merged) })
          }
        }
        if (typeof FormData !== 'undefined' && options.body instanceof FormData) {
          const body = new FormData()
          options.body.forEach((value, key) => body.append(key, value))
          for (const [key, value] of Object.entries(mergeExtraBody({}, extra))) {
            body.set(key, typeof value === 'string' ? value : JSON.stringify(value))
          }
          return dependencies.request.apiRequest({ ...options, body })
        }
        return dependencies.request.apiRequest(options)
      },
    },
  }
}
