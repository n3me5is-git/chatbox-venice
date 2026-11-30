import { throwIfAborted } from '@chatbox/core/utils/abort'
import { veniceSessionTextPrivacy } from '@chatbox/core/domain/settings/venice-privacy'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import {ocrTransportIssue} from '@shared/ocr-transport'
import {runOcrWithFallback,activeOcrFallback,validateOcrFallback,VIRTUAL_OCR_INSTRUCTION} from '@shared/virtual-ocr'
import {LOCAL_OCR_PROVIDER} from '@shared/local-ocr'
import {PADDLE_OCR_PROVIDER} from '@shared/paddle-ocr'
import {paddleOcrModel} from '@/packages/paddle-ocr/model'
import {localOcrModel} from '@/packages/local-ocr/model'
import { getModel } from '@shared/models'
import { ChatboxAIAPIError, OCRError } from '@shared/models/errors'
import type { ModelInterface } from '@shared/models/types'
import { extractStreamErrorMessage } from '@shared/models/utils/stream-error-message'
import type { Message, SessionSettings, Settings } from '@shared/types'
import { ModelProviderEnum } from '@shared/types'
import type { ModelDependencies } from '@shared/types/adapters'
import { getModelSettings } from '@shared/utils/model_settings'
import type { ModelMessage } from 'ai'
import pMap from 'p-map'
import { createModelDependencies } from '@/adapters'
import { forkT as ft } from '@/i18n/fork'

type OcrImage = Extract<Message['contentParts'][number], { type: 'image' }>
type OcrCache = {
  recipe: string
  save: (messageId: string, image: OcrImage) => Promise<void>
}

export function chatOcrRecipe(settings: Settings): string {
  const primary = settings.ocrModel?.provider && settings.ocrModel?.model
    ? settings.ocrModel
    : { provider: ModelProviderEnum.ChatboxAI, model: 'chatbox-ocr-1' }
  const fallback = activeOcrFallback(primary.provider, settings.ocrVisionFallback)
  const configuration = ({ provider, model }: { provider: string; model: string }) => {
    const config = settings.providers?.[provider]
    return [
      provider, model, config?.apiHost, config?.apiPath, config?.endpoint, config?.deploymentName,
      config?.apiVersion, config?.models?.find((entry) => entry.modelId === model),
    ]
  }
  return bytesToHex(sha256(JSON.stringify([
    'chat-attachment-ocr-v1',
    VIRTUAL_OCR_INSTRUCTION,
    configuration(primary),
    fallback && [fallback.mode, configuration(fallback)],
  ])))
}

export async function prepareChatAttachmentOcr({
  messages, model, settings, globalSettings, configs, dependencies, sessionId, signal,
}: {
  messages: Message[]
  model: ModelInterface
  settings: SessionSettings
  globalSettings: Settings
  configs: { uuid: string }
  dependencies: ModelDependencies
  sessionId: string
  signal?: AbortSignal
}): Promise<boolean> {
  if (model.isSupportVision()) return false
  const parts = messages.flatMap((message) => message.contentParts.filter((part) => part.type === 'image'))
  if (parts.length === 0) return false
  if (veniceSessionTextPrivacy(settings, globalSettings) === 'e2ee') {
    if (parts.some((part) => !part.ocrResult || part.ocrFingerprint)) {
      throw new Error(ft('E2EE does not support image, audio, video or file attachments'))
    }
    return false
  }
  const ocr = getOCRModel(globalSettings, configs, dependencies)
  if (!ocr) {
    if (parts.some((part) => !part.ocrResult || part.ocrFingerprint)) {
      throw ChatboxAIAPIError.fromCodeName('model_not_support_image_2', 'model_not_support_image_2')
    }
    return false
  }
  try {
    await ocrImagesInMessages(messages, ocr.model, sessionId, signal, {
      recipe: chatOcrRecipe(globalSettings),
      save: async (messageId, image) => {
        try {
          const { rendererApplication } = await import('@/app/renderer-application')
          await rendererApplication.sessions.updateMessage(sessionId, messageId, (current) => {
            throwIfAborted(signal)
            if (!current || current.role !== 'user') throw new Error('OCR source message is unavailable')
            return {
              ...current,
              contentParts: current.contentParts.map((part) =>
                part.type === 'image' && part.storageKey === image.storageKey
                  ? { ...part, ocrResult: image.ocrResult, ocrFingerprint: image.ocrFingerprint }
                  : part
              ),
            }
          })
        } catch {
          // Cache persistence is optional for this turn.
          throwIfAborted(signal)
        }
      },
    })
  } catch (error) {
    throwIfAborted(signal)
    throw new OCRError(ocr.providerName, error instanceof Error ? error : new Error(extractStreamErrorMessage(error)))
  }
  return true
}

/**
 * Resolve the OCR model based on user settings and license key.
 * User-configured OCR model takes priority; Chatbox AI is the fallback.
 * Returns null if no OCR model is available (caller decides how to handle).
 */
export function getOCRModel(
  globalSettings: Settings,
  configs: { uuid: string },
  dependencies: ModelDependencies
): { model: ModelInterface; providerName: string } | null {
  const hasUserOcrModel = !!(globalSettings.ocrModel?.provider && globalSettings.ocrModel?.model)
  const hasLicenseKey = !!globalSettings.licenseKey

  if (!hasUserOcrModel && !hasLicenseKey) {
    return null
  }

  if (hasUserOcrModel) {
    // User has explicitly configured an OCR model — always respect their choice
    const ocrModelSetting = globalSettings.ocrModel!
    const vision=(provider:string,modelId:string)=>{
      const issue=ocrTransportIssue(provider,modelId,globalSettings.providers?.[provider]);if(issue)throw Error(issue)
      const selected=getModelSettings(globalSettings,provider,modelId)
      const model=getModel({...selected,temperature:0,maxTokens:4096,subscriptionWebSearch:false,veniceProfile:{webSearch:'off',webSearchEnabled:false,xSearch:false,webScraping:false}},globalSettings,configs,dependencies)
      if(!model.isSupportVision())throw Error('Choose a vision model for OCR')
      return model
    }
    const primary=ocrModelSetting.provider===PADDLE_OCR_PROVIDER?paddleOcrModel(ocrModelSetting.model):ocrModelSetting.provider===LOCAL_OCR_PROVIDER?localOcrModel(ocrModelSetting.model):vision(ocrModelSetting.provider,ocrModelSetting.model)
    const fallback=activeOcrFallback(ocrModelSetting.provider,globalSettings.ocrVisionFallback)
    validateOcrFallback(ocrModelSetting.provider,fallback)
    const model:ModelInterface=fallback?{...primary,chat:(messages,options)=>runOcrWithFallback(()=>primary.chat(messages,options),()=>vision(fallback.provider,fallback.model).chat(messages,{...options,maxSteps:1,tools:{}}),{provider:ocrModelSetting.provider,fallback,signal:options.signal,text:result=>result.contentParts.filter(p=>p.type==='text').map(p=>p.text).join('')})}:primary
    return {model,providerName:primary.name||ocrModelSetting.provider}
  }

  // Fallback to Chatbox AI built-in OCR model
  const modelSettings = getModelSettings(globalSettings, ModelProviderEnum.ChatboxAI, 'chatbox-ocr-1')
  return {
    model: getModel(modelSettings, globalSettings, configs, dependencies),
    providerName: 'Chatbox AI',
  }
}

/**
 * Reuse OCR from the owning message when its image and extraction settings still match.
 * Mutates message contentParts in place (sets `ocrResult` on image parts).
 * Uses p-map with concurrency: 3 for parallel OCR processing.
 */
export async function ocrImagesInMessages(
  messages: Message[],
  ocrModel: ModelInterface,
  sessionId: string,
  signal?: AbortSignal,
  cache?: OcrCache
): Promise<void> {
  throwIfAborted(signal)
  const imageParts: Array<{ message: Message; part: OcrImage }> = []
  for (const msg of messages) {
    for (const part of msg.contentParts) {
      if (part.type === 'image' && (!part.ocrResult || cache)) {
        imageParts.push({ message: msg, part })
      }
    }
  }

  if (imageParts.length === 0) return

  const dependencies = await createModelDependencies()

  await pMap(
    imageParts,
    async ({ message, part }) => {
      throwIfAborted(signal)
      const imageData = await dependencies.storage.getImage(part.storageKey)
      throwIfAborted(signal)
      const fingerprint = cache && imageData
        ? bytesToHex(sha256.create().update(cache.recipe).update(imageData).digest())
        : undefined
      if (fingerprint && part.ocrFingerprint === fingerprint && part.ocrResult) return
      delete part.ocrResult
      delete part.ocrFingerprint
      if (!imageData) return

      const ocrMsg: ModelMessage = {
        role: 'user',
        content: [
          {
            type: 'text',
            text: VIRTUAL_OCR_INSTRUCTION,
          },
          { type: 'image' as const, image: imageData },
        ],
      }
      const chatResult = await ocrModel.chat([ocrMsg], { sessionId, maxSteps:1, tools:{},...(signal?{signal}:{}) })
      throwIfAborted(signal)
      const text = chatResult.contentParts
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('')

      part.ocrResult = text
      if (cache && fingerprint && text.trim() && message.role === 'user') {
        part.ocrFingerprint = fingerprint
        await cache.save(message.id, { ...part })
        throwIfAborted(signal)
      }
    },
    { concurrency: ocrModel.name==='MiniCPM-OCR · Local'?1:3,...(signal?{signal}:{}) }
  )
}
