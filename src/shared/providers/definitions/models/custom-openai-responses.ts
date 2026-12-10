import { createOpenAI } from '@ai-sdk/openai'
import { extractReasoningMiddleware, wrapLanguageModel } from 'ai'
import AbstractAISDKModel from '../../../models/abstract-ai-sdk'
import { fetchRemoteModels } from '../../../models/openai-compatible'
import type { CallChatCompletionOptions } from '../../../models/types'
import { compatibleReasoningEfforts, selectedCompatibleReasoningEffort } from '../../../models/utils/compatible-reasoning'
import { createFetchWithProxy } from '../../../models/utils/fetch-proxy'
import type { ProviderModelInfo } from '../../../types'
import type { ModelDependencies } from '../../../types/adapters'
import { normalizeOpenAIResponsesHostAndPath } from '../../../utils/llm_utils'
import { normalizeOpenAIReasoningOptions } from '../../../utils/reasoning-control'
import {
  compatibleImageApiHeaders,
  createOpenAICompatibleImageModel,
  getCompatibleImagePrompt,
  getOpenAIImageGenerationOptions,
} from './openai-compatible-image'

interface Options {
  apiKey: string
  apiHost: string
  apiPath: string
  model: ProviderModelInfo
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  stream?: boolean
  useProxy?: boolean
}

type FetchFunction = typeof globalThis.fetch

export default class CustomOpenAIResponses extends AbstractAISDKModel {
  public name = 'Custom OpenAI Responses'

  constructor(
    public options: Options,
    dependencies: ModelDependencies
  ) {
    super(options, dependencies)
    const { apiHost, apiPath } = normalizeOpenAIResponsesHostAndPath(options)
    this.options = { ...options, apiHost, apiPath }
  }

  protected getCallSettings(options: CallChatCompletionOptions) {
    const model = this.options.model
    const reasoning = normalizeOpenAIReasoningOptions(model.modelId, options.providerOptions?.openai)
    const { reasoningEffort, ...otherOptions } = reasoning ?? {}
    return {
      temperature: this.options.temperature,
      topP: this.options.topP,
      maxOutputTokens: this.options.maxOutputTokens,
      stream: this.options.stream,
      // Chatbox always sends the full context itself and never relies on the Responses API's
      // server-side state (previous_response_id / item_reference), which additionally cannot be
      // resolved across relay/gateway providers. Force store=false so the SDK inlines the full
      // history and avoids tool-call / item id mismatches (see issue #3728).
      providerOptions: {
        openai: {
          ...otherOptions,
          ...(!compatibleReasoningEfforts(model) && reasoningEffort !== undefined ? { reasoningEffort } : {}),
          store: false,
        },
      },
    }
  }

  static isSupportTextEmbedding() {
    return true
  }

  protected getProvider(_options: CallChatCompletionOptions, fetchFunction?: FetchFunction) {
    return createOpenAI({
      apiKey: this.options.apiKey,
      baseURL: this.options.apiHost,
      fetch: fetchFunction,
      headers: this.options.apiHost.includes('openrouter.ai')
        ? {
            'HTTP-Referer': 'https://chatboxai.app',
            'X-Title': 'Chatbox AI',
          }
        : this.options.apiHost.includes('aihubmix.com')
          ? {
              'APP-Code': 'VAFU9221',
            }
          : undefined,
    })
  }

  protected getChatModel(options: CallChatCompletionOptions) {
    const { apiHost, apiPath } = this.options
    const efforts = compatibleReasoningEfforts(this.options.model)
    const effort = efforts && selectedCompatibleReasoningEffort(efforts, options.providerOptions)
    const fetch = createFetchWithProxy(this.options.useProxy, this.dependencies)
    const provider = this.getProvider(options, (_input, init) => {
      if (!effort || typeof init?.body !== 'string') return fetch(`${apiHost}${apiPath}`, init)
      // The SDK validates official OpenAI's enums. Custom servers can declare other names.
      const body = JSON.parse(init.body)
      body.reasoning = { ...body.reasoning, effort }
      return fetch(`${apiHost}${apiPath}`, { ...init, body: JSON.stringify(body) })
    })
    return wrapLanguageModel({
      model: provider.responses(this.options.model.modelId),
      middleware: extractReasoningMiddleware({ tagName: 'think' }),
    })
  }

  public listModels() {
    return fetchRemoteModels(
      {
        apiHost: this.options.apiHost,
        apiKey: this.options.apiKey,
        useProxy: this.options.useProxy,
        compatibleCatalog: true,
      },
      this.dependencies
    )
  }

  protected getImageModel() {
    const modelId = this.options.model.modelId
    if (!modelId) return null
    return createOpenAICompatibleImageModel({
      apiKey: this.options.apiKey,
      apiHost: this.options.apiHost,
      modelId,
      fetch: createFetchWithProxy(this.options.useProxy, this.dependencies),
      headers: compatibleImageApiHeaders(this.options.apiHost),
    })
  }

  protected override getImageGenerationOptions(aspectRatio?: string) {
    return getOpenAIImageGenerationOptions(this.options.model.modelId, aspectRatio, this.options.model)
  }

  protected override getImageGenerationPrompt(params: Parameters<typeof getCompatibleImagePrompt>[1]) {
    return getCompatibleImagePrompt(this.options.model, params)
  }

  protected override getMaxImagesPerGenerationRequest() {
    return 1
  }
}
