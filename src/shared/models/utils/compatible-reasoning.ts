import type { ProviderModelInfo, ProviderOptions } from '../../types'
import { compatibleImageSettings } from './compatible-image-catalog'

/** Custom OpenAI-compatible servers may enumerate what they accept in /models. */
export function parseReasoningEfforts(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined
  const efforts = [...new Set(input.filter((value): value is string =>
    typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/i.test(value)
  ))].slice(0, 32)
  return efforts.length || !input.length ? efforts : undefined
}

export function detectedCompatibleReasoningEfforts(model?: ProviderModelInfo | null) {
  return parseReasoningEfforts(model?.vendorMetadata?.compatibleReasoningEfforts)
}

export function compatibleReasoningEfforts(model?: ProviderModelInfo | null) {
  if (model?.reasoningEffortOverride) return model.reasoningEffortOverride.filter(effort => effort !== 'default')
  const detected = detectedCompatibleReasoningEfforts(model)?.filter(effort => effort !== 'default')
  return detected?.length ? detected : undefined
}

export function selectedCompatibleReasoningEffort(efforts: string[], options?: ProviderOptions) {
  const effort = options?.openaiCompatible?.reasoningEffort ?? options?.openai?.reasoningEffort
  return effort && efforts.includes(effort) ? effort : undefined
}

/** Refresh catalog data while retaining the user's model name, options and override. */
export function mergeCompatibleModelMetadata(saved: ProviderModelInfo, remote: ProviderModelInfo): ProviderModelInfo {
  const detected = detectedCompatibleReasoningEfforts(remote)
  const existing = detectedCompatibleReasoningEfforts(saved)
  const vendorMetadata = { ...saved.vendorMetadata }
  if (detected) vendorMetadata.compatibleReasoningEfforts = detected
  else delete vendorMetadata.compatibleReasoningEfforts
  const added = remote.capabilities?.filter(capability => (capability === 'reasoning' || capability === 'tool_use') &&
    !saved.capabilities?.includes(capability)) ?? []
  const type = remote.vendorMetadata?.compatibleModelType === true ? remote.type : saved.type
  if (remote.vendorMetadata?.compatibleModelType === true) vendorMetadata.compatibleModelType = true
  const image = compatibleImageSettings(remote)
  let imageChanged = false
  if (remote.vendorMetadata?.compatibleModelType === true) {
    imageChanged = JSON.stringify(image) !== JSON.stringify(vendorMetadata.compatibleImage)
    if (image) vendorMetadata.compatibleImage = image
    else delete vendorMetadata.compatibleImage
  }
  const updated = detected === undefined || existing === undefined
    ? detected !== existing
    : detected.length !== existing.length || detected.some((effort, index) => effort !== existing[index])
  if (!updated && !added.length && type === saved.type && !imageChanged) return saved
  return {
    ...saved, type, vendorMetadata: Object.keys(vendorMetadata).length ? vendorMetadata : undefined,
    capabilities: added.length ? [...(saved.capabilities ?? []), ...added] : saved.capabilities,
  }
}
