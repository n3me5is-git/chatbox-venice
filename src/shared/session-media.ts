import { z } from 'zod'
import { MAX_RESOURCE_FILE_BYTES } from './session-resources'

import { mediaEngines, type MediaEngine } from './media-runtime-assets'
export { mediaAssets, mediaEngines, type MediaEngine } from './media-runtime-assets'

export const mediaOutputTypes = { mp4: 'video/mp4', webm: 'video/webm', wav: 'audio/wav', mp3: 'audio/mpeg' } as const
export const MEDIA_MAX_INPUT_BYTES = 24 * 1024 * 1024
export const MEDIA_MAX_OUTPUT_BYTES = MAX_RESOURCE_FILE_BYTES
export const MEDIA_MAX_SECONDS = 45
export const MEDIA_TIMEOUT_MS = 120_000
export const sessionMediaRequest = z
  .object({
    operation: z.enum(['assemble', 'convert', 'trim', 'extract_audio']),
    engine: z.enum(['auto', ...mediaEngines]).default('auto'),
    inputs: z.array(z.string().min(1).max(240)).min(1).max(4),
    soundtrack: z.string().min(1).max(240).optional(),
    output: z.string().min(1).max(240),
    start: z.number().min(0).max(3600).optional(),
    end: z.number().positive().max(3645).optional(),
    deliverable: z.boolean().default(false),
  })
  .strict()
export type SessionMediaRequest = z.infer<typeof sessionMediaRequest>
export type MediaSource = { type: 'video' | 'audio'; bytes: Uint8Array<ArrayBuffer> }
export type MediaFormat = keyof typeof mediaOutputTypes
export type MediaRuntimePayload = {
  sources: MediaSource[]
  soundtrack?: MediaSource
  operation: SessionMediaRequest['operation']
  format: MediaFormat
  start?: number
  end?: number
  engine: MediaEngine
  maxOutput: number
  maxSeconds: number
  assets: { script: Uint8Array<ArrayBuffer>; wasm?: Uint8Array<ArrayBuffer> }
}
