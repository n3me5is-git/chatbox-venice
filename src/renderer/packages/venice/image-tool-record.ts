import type { ImageGeneration } from '@shared/types'
import type { ImageOperation } from '@shared/providers/definitions/models/venice/image-processing'

export const LOCKED_IMAGE_TOOL_MODEL = 'venice-image-tool'

export function isImageToolRecord(record: ImageGeneration): boolean {
  return !!imageToolOperation(record) || record.model.provider === 'venice' && record.model.modelId === LOCKED_IMAGE_TOOL_MODEL
}

export function imageToolOperation(record: ImageGeneration): ImageOperation | undefined {
  if (record.model.provider !== 'venice') return
  if (record.model.modelId === 'venice-background-remove') return 'background-remove'
  if (record.model.modelId === 'venice-upscale') return 'upscale'
}
