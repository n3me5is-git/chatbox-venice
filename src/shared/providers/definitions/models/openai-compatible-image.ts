import { createOpenAI } from '@ai-sdk/openai'
import type { ImageModel } from 'ai'
import { compatibleImageSettings } from '../../../models/utils/compatible-image-catalog'
import type { ProviderModelInfo } from '../../../types'
import { getOpenAIImageSizeForRatio } from '../image-models'

export function getOpenAIImageGenerationOptions(
  modelId: string,
  aspectRatio?: string,
  model?: ProviderModelInfo
): { size?: `${number}x${number}` } {
  if (!aspectRatio || aspectRatio === 'auto') return {}
  const config = model && compatibleImageSettings(model)
  const size = config?.ratios
    ? config.sizes?.[aspectRatio]
    : getOpenAIImageSizeForRatio(modelId, aspectRatio)
  return size ? { size } : {}
}

export function getCompatibleImagePrompt(
  model: ProviderModelInfo,
  { prompt, images }: { prompt: string; images?: { imageUrl: string }[] }
) {
  if (!images?.length) return prompt
  const maxInputs = compatibleImageSettings(model)?.maxInputs
  if (!maxInputs || images.length > maxInputs) {
    throw new Error('The model does not support this number of input images')
  }
  return { text: prompt, images: images.map(image => image.imageUrl) }
}

export function compatibleImageApiHeaders(apiHost: string): Record<string, string> | undefined {
  if (apiHost.includes('openrouter.ai')) {
    return {
      'HTTP-Referer': 'https://chatboxai.app',
      'X-Title': 'Chatbox AI',
    }
  }
  if (apiHost.includes('aihubmix.com')) {
    return {
      'APP-Code': 'VAFU9221',
    }
  }
  return undefined
}

export function createOpenAICompatibleImageModel(options: {
  apiKey: string
  apiHost: string
  modelId: string
  fetch?: typeof globalThis.fetch
  headers?: Record<string, string>
}): ImageModel {
  const provider = createOpenAI({
    apiKey: options.apiKey,
    baseURL: options.apiHost,
    fetch: options.fetch,
    headers: options.headers ?? compatibleImageApiHeaders(options.apiHost),
  })
  return provider.image(options.modelId)
}
