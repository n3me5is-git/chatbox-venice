import { z } from 'zod'
import type { ImageModelCapabilities, ProviderModelInfo } from '../../types'

const dimensions = z.custom<`${number}x${number}`>(
  value => typeof value === 'string' && /^[1-9]\d{0,4}x[1-9]\d{0,4}$/.test(value)
)
const ratioPattern = /^[1-9]\d*:[1-9]\d*$/
const compatibleImageSchema = z.object({
  maxInputs: z.number().int().positive().optional(),
  ratios: z.array(z.string()).optional(),
  sizes: z.record(z.string(), dimensions).optional(),
})

export function readCompatibleImageCatalog(value: unknown, endpoints: unknown) {
  const parsed = z.object({
    edit_modes: z.array(z.string()).optional(),
    max_reference_images: z.number().int().nonnegative().optional(),
    aspect_ratios: z.array(z.string()).optional(),
    sizes_by_aspect_ratio: z.record(z.string(), z.unknown()).optional(),
  }).safeParse(value ?? {})
  if (!parsed.success) return undefined

  const spec = parsed.data
  const hasEditEndpoint = Array.isArray(endpoints) &&
    endpoints.some(endpoint => typeof endpoint === 'string' && /(?:^|\/)images\/edits\/?$/.test(endpoint))
  const supportsReferences = spec.edit_modes?.includes('reference') && (spec.max_reference_images ?? 0) > 0
  const supportsBaseImage = spec.edit_modes?.includes('img2img')
  const maxInputs = supportsReferences ? spec.max_reference_images
    : supportsBaseImage || hasEditEndpoint && !spec.edit_modes ? 1 : undefined
  const sizes: Record<string, `${number}x${number}`> = {}
  for (const [ratio, size] of Object.entries(spec.sizes_by_aspect_ratio ?? {})) {
    const result = dimensions.safeParse(size)
    if (ratioPattern.test(ratio) && result.success) sizes[ratio] = result.data
  }
  const ratios = Array.from(new Set([...(spec.aspect_ratios ?? []).filter(ratio => ratioPattern.test(ratio)), ...Object.keys(sizes)]))
  if (!maxInputs && !ratios.length) return undefined
  return {
    ...(maxInputs ? { maxInputs } : {}),
    ...(ratios.length ? { ratios } : {}),
    ...(Object.keys(sizes).length ? { sizes } : {}),
  }
}

export function compatibleImageSettings(model: Pick<ProviderModelInfo, 'vendorMetadata'>) {
  const parsed = compatibleImageSchema.safeParse(model.vendorMetadata?.compatibleImage)
  return parsed.success ? parsed.data : undefined
}

export function compatibleImageCapabilities(model: Pick<ProviderModelInfo, 'vendorMetadata'>): ImageModelCapabilities | undefined {
  const config = compatibleImageSettings(model)
  return config && {
    aspectRatio: config.ratios ? { values: config.ratios } : null,
    inputReferences: config.maxInputs ? { min: 0, max: config.maxInputs } : null,
  }
}
