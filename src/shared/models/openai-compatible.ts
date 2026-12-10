import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import type { ProviderModelInfo, ToolUseScope } from '../types'
import type { ModelDependencies } from '../types/adapters'
import AbstractAISDKModel from './abstract-ai-sdk'
import { ApiError } from './errors'
import type { CallChatCompletionOptions, ModelInterface } from './types'
import { readCompatibleImageCatalog } from './utils/compatible-image-catalog'
import { isDeepSeekWeakToolUse } from './utils/deepseek'
import { compatibleReasoningEfforts, parseReasoningEfforts, selectedCompatibleReasoningEffort } from './utils/compatible-reasoning'
import { createFetchWithProxy } from './utils/fetch-proxy'
import { createOpenAIChatCompletionSseFetch } from './utils/openai-chat-sse-termination'

export interface OpenAICompatibleSettings {
  apiKey: string
  apiHost: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  useProxy?: boolean
  maxOutputTokens?: number
  stream?: boolean
  customFetch?: typeof globalThis.fetch
  listModelsFallback?: ProviderModelInfo[]
}

export default abstract class OpenAICompatible extends AbstractAISDKModel implements ModelInterface {
  public name = 'OpenAI Compatible'

  constructor(
    public options: OpenAICompatibleSettings,
    dependencies: ModelDependencies
  ) {
    super(options, dependencies)
  }

  protected getCallSettings(options: CallChatCompletionOptions) {
    const original = options.providerOptions?.openaiCompatible
    const model = this.options.model
    const efforts = ['Ollama', 'LM Studio', 'Venice'].includes(this.name) ? compatibleReasoningEfforts(model) : undefined
    const openAICompatibleOptions = efforts
      ? { reasoningEffort: selectedCompatibleReasoningEffort(efforts, options.providerOptions) }
      : original
    const providerOptions = openAICompatibleOptions
      ? {
          openaiCompatible: openAICompatibleOptions,
          [getOpenAICompatibleProviderOptionsKey(this.name)]: openAICompatibleOptions,
        }
      : undefined

    return {
      temperature: this.options.temperature,
      topP: this.options.topP,
      maxOutputTokens: this.options.maxOutputTokens,
      providerOptions,
    }
  }

  static isSupportTextEmbedding() {
    return true
  }
  isSupportToolUse(scope?: ToolUseScope) {
    if (isDeepSeekWeakToolUse(this.options.model.modelId, scope)) return false
    return super.isSupportToolUse()
  }

  protected getRequestFetch(_options?: CallChatCompletionOptions): typeof globalThis.fetch {
    return this.options.customFetch || createFetchWithProxy(this.options.useProxy, this.dependencies)
  }
  protected getProvider(options?: CallChatCompletionOptions) {
    const fetch = this.getRequestFetch(options)
    return createOpenAICompatible({
      name: this.name,
      apiKey: this.options.apiKey,
      baseURL: this.options.apiHost,
      fetch: createOpenAIChatCompletionSseFetch(fetch),
    })
  }

  protected getChatModel(options?: CallChatCompletionOptions) {
    const provider = this.getProvider(options)
    return wrapLanguageModel({
      model: provider.languageModel(this.options.model.modelId),
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    })
  }

  public async listModels(): Promise<ProviderModelInfo[]> {
    return await fetchRemoteModels(
      {
        apiHost: this.options.apiHost,
        apiKey: this.options.apiKey,
        useProxy: this.options.useProxy,
        customFetch: this.options.customFetch,
        compatibleCatalog: this.name === 'Ollama' || this.name === 'LM Studio',
      },
      this.dependencies
    ).catch((err) => {
      console.error(err)
      if (this.options.listModelsFallback) {
        return this.options.listModelsFallback
      }
      return []
    })
  }
}

export function getOpenAICompatibleProviderOptionsKey(name: string) {
  return name.split('.')[0].trim()
}

interface ListModelsResponse {
  object: 'list'
  data: {
    id: string
    object: 'model'
    created: number
    owned_by?: string
    // OpenRouter specific fields
    name?: string
    context_length?: number
    architecture?: {
      input_modalities?: string[]
      output_modalities?: string[]
      tokenizer?: string
    }
    pricing?: {
      prompt?: string
      completion?: string
      image?: string
      request?: string
      web_search?: string
      internal_reasoning?: string
    }
    top_provider?: {
      is_moderated?: boolean
    }
    canonical_slug?: string
    hugging_face_id?: string
    per_request_limits?: Record<string, unknown>
    supported_parameters?: string[]
    reasoning_efforts?: unknown
    supported_reasoning_efforts?: unknown
    capabilities?: string[]
    type?: string
    kind?: string
    endpoints?: unknown
    image_generation?: unknown
  }[]
}

export async function fetchRemoteModels(
  params: {
    apiHost: string
    apiKey: string
    useProxy?: boolean
    extraHeaders?: Record<string, string>
    customFetch?: typeof globalThis.fetch
    compatibleCatalog?: boolean
  },
  dependencies: ModelDependencies
) {
  const headers = {
    Authorization: `Bearer ${params.apiKey}`,
    ...(params.extraHeaders || {}),
  }
  const response = params.customFetch
    ? await params.customFetch(`${params.apiHost}/models`, {
        method: 'GET',
        headers,
      })
    : await dependencies.request.apiRequest({
        url: `${params.apiHost}/models`,
        method: 'GET',
        headers,
        useProxy: params.useProxy,
      })
  const json: ListModelsResponse = await response.json()
  if (!json.data) {
    throw new ApiError(JSON.stringify(json))
  }
  return json.data.map((item) => {
    const outputs = item.architecture?.output_modalities
    const declaredCapabilities = Array.isArray(item.capabilities) ? item.capabilities : []
    const supportedParameters = Array.isArray(item.supported_parameters) ? item.supported_parameters : []
    const declaredType = !params.compatibleCatalog ? undefined
      : item.type === 'image' || item.kind === 'image' || outputs?.includes('image') && !outputs.includes('text')
      ? 'image'
      : item.type === 'embedding' || item.kind === 'embedding' || item.kind === 'embeddings' || outputs?.includes('embedding')
        ? 'embedding'
        : item.type === 'chat' ? 'chat' : undefined
    const modelInfo: ProviderModelInfo = {
      modelId: item.id,
      type: declaredType ?? 'chat',
    }

    // Add nickname from OpenRouter name field
    if (item.name) {
      modelInfo.nickname = item.name
    }

    // Add context window if available
    if (item.context_length) {
      modelInfo.contextWindow = item.context_length
    }

    const capabilities: NonNullable<ProviderModelInfo['capabilities']> = []
    const efforts = params.compatibleCatalog
      ? parseReasoningEfforts(item.reasoning_efforts) ?? parseReasoningEfforts(item.supported_reasoning_efforts) : undefined
    const compatibleImage = declaredType === 'image' ? readCompatibleImageCatalog(item.image_generation, item.endpoints) : undefined
    if (efforts || declaredType || compatibleImage) {
      modelInfo.vendorMetadata = {
        ...(efforts ? { compatibleReasoningEfforts: efforts } : {}),
        ...(declaredType ? { compatibleModelType: true } : {}),
        ...(compatibleImage ? { compatibleImage } : {}),
      }
    }

    if (item.architecture?.input_modalities?.includes('image') || params.compatibleCatalog && declaredCapabilities.includes('vision')) capabilities.push('vision')
    if (params.compatibleCatalog && (declaredCapabilities.includes('tool_use') || supportedParameters.includes('tools'))) capabilities.push('tool_use')

    // Check for web search capability (OpenRouter specific).
    if (item.architecture && item.pricing?.web_search && item.pricing.web_search !== '0') capabilities.push('web_search')

    if (modelInfo.type === 'chat' && (item.architecture || params.compatibleCatalog)) {
      if (
        efforts?.length ||
        (params.compatibleCatalog && declaredCapabilities.includes('reasoning')) ||
        (item.pricing?.internal_reasoning && item.pricing.internal_reasoning !== '0') ||
        supportedParameters.includes('reasoning') ||
        supportedParameters.includes('include_reasoning') ||
        supportedParameters.includes('reasoning_effort')
      ) {
        capabilities.push('reasoning')
      }
    }
    if (capabilities.length > 0) modelInfo.capabilities = capabilities
    return modelInfo
  })
}
