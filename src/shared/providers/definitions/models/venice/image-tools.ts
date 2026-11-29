import type { ToolSet } from 'ai'
import { validatedToolSchema } from '../../../../validated-tool-schema'
import type { VeniceOptions } from './options'
import { parseExtraBody } from '../../../../models/utils/extra-body'
import { assertImageToolOptions } from './call-options'
export interface ImageChoice { modelId: string; prompt: string; count: number; aspectRatio: string; referenceImages: string[]; extraBody?: Record<string, unknown> }
export interface ImageRequest { modelId?: string; prompt: string; count: number; aspectRatio?: string; extraBody?: Record<string, unknown>; operation?: 'edit'; referencePaths?: string[]; useLatestAttachments?: boolean }
export interface VeniceImageToolHost {
  models(): Promise<{ modelId: string; name: string; capabilities?: unknown; metadata?: unknown }[]>;
  choose(request: ImageRequest, signal?: AbortSignal): Promise<ImageChoice | null>;
  generate(choice: ImageChoice, callId: string): Promise<unknown>;
  status(id: string): Promise<unknown>;
  previous(callId: string): Promise<unknown | null>;
}
export function buildVeniceImageTools(host: VeniceImageToolHost, settings: () => VeniceOptions): ToolSet {
  return { venice_image: {
    description: 'Generate or edit images through Venice. Use models to inspect the live catalog. Use edit for changing an existing image: it preloads the latest user attachment unless reference_paths specify earlier images from session_file list. Use generate for new images or style references. Use venice_image_tools for dedicated background removal and upscaling. Provide the requested catalog ID or name; compatible edit variants are offered for review. Do not repeat a paid call to poll: use status with the returned record ID.',
    inputSchema: validatedToolSchema({ type: 'object', properties: { action: { type: 'string', enum: ['models', 'generate', 'edit', 'status'] }, model: { type: 'string' }, prompt: { type: 'string' }, count: { type: 'integer', minimum: 1, maximum: 4 }, aspect_ratio: {type:'string',description:'An aspect ratio accepted by the selected model, or auto.'}, reference_paths: {type:'array',maxItems:16,uniqueItems:true,items:{type:'string',maxLength:512},description:'Exact image paths from session_file list. Use for earlier attachments or generated images.'}, use_latest_attachments: {type:'boolean',description:'Preselect the latest user images. True by default for edits, ignored when reference_paths is set.'}, extra_json:{type:'string',description:'JSON object of model-compatible advanced options, for example negative_prompt, resolution, quality, seed, hide_watermark or transparent_background. Read the exact model metadata using action models. Identity, prompt, image references and quantity must use dedicated controls. All options are included in human approval.'}, id: { type: 'string' } }, required: ['action'], additionalProperties: false }),
    execute: async (raw, context) => {
      const input = raw as { action: string; model?: string; prompt?: string; count?: number; id?: string; extra_json?: string; aspect_ratio?: string; reference_paths?: string[]; use_latest_attachments?: boolean }
      const allowed = () => { context.abortSignal?.throwIfAborted(); if (settings().enabled === false || settings().chatToolsEnabled === false) throw new Error('Venice tools are disabled') }
      allowed()
      if (input.action === 'models') return host.models()
      if (input.action === 'status') { if (!input.id) throw new Error("Provide an image record ID"); return host.status(input.id) }
      if (!['generate','edit'].includes(input.action) || !input.prompt?.trim() || (input.count !== undefined && (!Number.isInteger(input.count) || input.count < 1 || input.count > 4))) throw new Error("Provide a prompt and a quantity from 1 to 4")
      const prior = await host.previous(context.toolCallId); if (prior) return prior
      const extraBody=parseExtraBody(input.extra_json||'')
      assertImageToolOptions(extraBody)
      const choice = await host.choose({ modelId: input.model, prompt: input.prompt, count: input.count || 1,
        ...(input.action === 'edit' ? { operation: 'edit' } : {}), ...(input.reference_paths ? { referencePaths: input.reference_paths } : {}),
        ...(input.use_latest_attachments !== undefined ? { useLatestAttachments: input.use_latest_attachments } : {}),
        ...(extraBody?{extraBody}:{}), ...(input.aspect_ratio?{aspectRatio:input.aspect_ratio}:{}) }, context.abortSignal)
      if (!choice) return { cancelled: true, message: 'The user skipped or cancelled this generation. Do not retry or reopen approval without a new user request.' }
      allowed()
      if (!(await host.models()).some(model => model.modelId === choice.modelId)) throw new Error("The selected model is no longer available")
      return host.generate(choice, context.toolCallId)
    },
  } }
}
