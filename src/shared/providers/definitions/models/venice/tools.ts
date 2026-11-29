import { mediaCategory, supportsMediaKind, validateMediaRequest } from './media-capabilities'
import type { ToolSet } from 'ai'
import { validatedToolSchema } from '../../../../validated-tool-schema'
import { parseExtraBody } from '../../../../models/utils/extra-body'
import type { VeniceMediaService, MediaKind, MediaRecord, MediaCatalogItem, MediaInput } from './media'
import { topazVideoControls } from './topaz-video'
import { privacyAllowed } from './privacy'
import type { VeniceOptions } from './options'
import { assertMediaToolOptions } from './call-options'
export interface MediaApprovalDecision { approved: boolean; prompt?: string; options?: Record<string, unknown> }
type Service = Pick<VeniceMediaService, 'catalog' | 'list' | 'quote' | 'start' | 'resume' | 'pause' | 'remove' | 'cleanup' | 'waitFor'>
export interface MediaApprovalContext { action: 'generate' | 'delete_local' | 'cleanup_remote'; kind?: MediaKind; model?: string; options?: Record<string, unknown>; prompt?:string; id?:string; signal?:AbortSignal; sources?: string[]; promptOptional?: boolean; hidePrompt?: boolean }
export const mediaReferenceFields = ['image_url', 'end_image_url', 'video_url', 'audio_url', 'reference_image_urls', 'reference_video_urls', 'reference_audio_urls'] as const
type ReferenceField = typeof mediaReferenceFields[number]
export type MediaSourceInput = { file_path?: string; references?: Partial<Record<ReferenceField, string | string[]>> }
type Input = MediaSourceInput & { action: 'catalog' | 'list' | 'quote' | 'validate' | 'generate' | 'status' | 'show' | 'wait' | 'resume' | 'pause' | 'delete_local' | 'cleanup_remote'; id?: string; kind?: MediaKind; model?: string; prompt?: string; extra_json?: string; timeout_seconds?: number }
type PreparedMediaInput = { file?: File; durationSeconds?: number; referenceOptions: Record<string, unknown>; names: string[] }
type PrepareMediaInput = (input: MediaSourceInput, request: MediaInput, model: MediaCatalogItem, action: 'quote' | 'validate' | 'generate') => Promise<PreparedMediaInput>
const summary = (r: MediaRecord) => ({ id: r.id, kind: r.kind, model: r.model, status: r.status, createdAt: r.createdAt, text: r.text, error: r.error, remoteCleaned: r.remoteCleaned, localAvailable: !!(r.blobKey || r.text), artifact: { type: 'venice_media', recordId: r.id } })
export function buildVeniceMediaTools(sessionId: string, service: Service, settings: () => VeniceOptions, confirm: (message: string, request?: MediaApprovalContext) => Promise<boolean | MediaApprovalDecision>, prepare?: PrepareMediaInput): ToolSet {
  if (settings().enabled === false || settings().chatToolsEnabled === false) return {}
  const visibleModels = async () => (await service.catalog()).filter(row =>
    ['tts', 'asr', 'video', 'music'].includes(row.type) && privacyAllowed(row.model_spec, settings().privacyFilter) &&
    (settings().showOtherModels || settings().mediaModelIds === undefined || settings().mediaModelIds?.includes(row.id)))
  return { venice_media: {
    description: 'Use Venice Studio from this chat for speech, video, music, sound-effects, voice-conversion and transcription. Discover exact IDs via catalog, then catalog with the model ID for supported inputs and parameters. Use validate before generation. Use file_path for a transcription or voice conversion source, and references for named video or queued audio inputs. All paths come from session_file list; the latest unambiguous user attachment is used by default on supported workflows. For a queued job use wait with its id (up to 60 seconds) or show to display the saved player. Never generate again to retrieve a result. Media goes to Venice and is separate from E2EE text.',
    inputSchema: validatedToolSchema({ type: 'object', properties: {
      action: { type: 'string', enum: ['catalog', 'list', 'quote', 'validate', 'generate', 'status', 'show', 'wait', 'resume', 'pause', 'delete_local', 'cleanup_remote'] },
      timeout_seconds: { type: 'integer', minimum: 0, maximum: 60, description: 'Bounded wait for an existing media record; default 30 seconds. Does not restart generation.' },
      id: { type: 'string' }, kind: { type: 'string', enum: ['speech', 'video', 'music', 'sound-effects', 'voice-conversion', 'transcription'] }, model: { type: 'string' }, prompt: { type: 'string', maxLength: 100000 }, extra_json: { type: 'string', description: 'Optional JSON object with vendor parameters; use references and file_path for local media' },
      file_path: { type: 'string', maxLength: 512, description: 'Exact session_file path to a source for transcription or voice conversion' },
      references: { type: 'object', additionalProperties: false, properties: Object.fromEntries(mediaReferenceFields.map(key => [key, key.endsWith('_urls')
        ? { type: 'array', minItems: 1, maxItems: 30, items: { type: 'string', maxLength: 512 } }
        : { type: 'string', maxLength: 512 }])) },
    }, required: ['action'], additionalProperties: false }),
    execute: async (raw, { abortSignal }) => {
      const input = raw as Input
      const allowed = () => { abortSignal?.throwIfAborted(); if (settings().enabled === false || settings().chatToolsEnabled === false) throw new Error('Venice chat media tools are disabled') }
      allowed()
      if (input.action === 'catalog') {
        const visible = (await visibleModels()).filter(row => (!input.kind || supportsMediaKind(row,input.kind)) && (!input.model || row.id === input.model))
        return input.model ? visible : visible.map(row => ({ id: row.id, type: row.type, kind: mediaCategory(row), name: row.model_spec?.name, privacy: row.model_spec?.privacy }))
      }
      if (input.action === 'list') return (await service.list()).filter(r => r.sessionId === sessionId).map(summary)
      if (input.action === 'generate' || input.action === 'quote' || input.action === 'validate') {
        if (!input.kind || !input.model) throw Error('Select kind and exact model ID from catalog')
        const request: MediaInput = { kind: input.kind, model: input.model, prompt: input.prompt || '', options: parseExtraBody(input.extra_json || ''), sessionId, signal: abortSignal }
        assertMediaToolOptions(input.kind,request.options)
        const model = prepare ? (await visibleModels()).find(row => row.id === input.model && supportsMediaKind(row, request.kind)) : undefined
        if (prepare && !model) throw Error('Media model is not available for this category')
        const hidePrompt = request.kind === 'transcription' || request.kind === 'voice-conversion'
        const topaz = topazVideoControls(model)
        const promptOptional = hidePrompt || !!topaz
        if (input.action !== 'quote' && !promptOptional && !request.prompt.trim()) throw Error('Provide a prompt.')
        if (topaz && !topaz.prompt && request.prompt.trim()) throw Error('This model does not accept a prompt.')
        const prepared = model && await prepare?.(input, request, model, input.action)
        const combinedOptions = () => ({ ...request.options, ...prepared?.referenceOptions })
        const validate = () => {
          if (model) validateMediaRequest(request.kind, { model: request.model,
            [request.kind === 'speech' && model.type !== 'music' ? 'input' : 'prompt']: request.prompt, ...combinedOptions() }, model)
        }
        allowed()
        if (input.action === 'quote') return service.quote({ ...request, options: combinedOptions() })
        validate()
        if (input.action === 'validate') return { valid: true, kind: request.kind, model: request.model, sources: prepared?.names ?? [] }
        const sources = prepared?.names.length ? '\nSource files: ' + prepared.names.join(', ') : ''
        const decision=await confirm(`Generate ${input.kind} with Venice (${input.model})?\nThis request may incur a cost and sends this content to Venice:${sources}\n\n${request.prompt}\n\nParameters: ${input.extra_json || '{}'}`, {
          action: 'generate', kind: input.kind, model: input.model, options: request.options, prompt: request.prompt, signal: abortSignal,
          sources: prepared?.names, promptOptional, hidePrompt: hidePrompt || !!topaz && !topaz.prompt,
        })
        if (!(typeof decision==='boolean'?decision:decision.approved)) return { cancelled: true, message: 'The user skipped or cancelled this generation. Do not retry or reopen approval without a new user request.' }
        if(typeof decision!=='boolean') {
          if(decision.options!==undefined)request.options=parseExtraBody(JSON.stringify(decision.options))
          if (decision.prompt !== undefined) {
            if ((!promptOptional && !decision.prompt.trim()) || decision.prompt.length > 100000) throw Error('Provide a bounded non-empty prompt')
            if (!hidePrompt && (!topaz || topaz.prompt)) request.prompt = decision.prompt
          }
          assertMediaToolOptions(input.kind,request.options)
        }
        allowed()
        if (model && mediaReferenceFields.some(key => key in (request.options || {}))) throw Error('Use the dedicated references control for local media.')
        validate()
        return summary(await service.start(prepared ? { ...request, options: combinedOptions(), file: prepared.file, durationSeconds: prepared.durationSeconds } : request))
      }
      const record = (await service.list()).find(r => r.id === input.id && r.sessionId === sessionId)
      if (!record) throw new Error('Media record not found in this chat')
      if (input.action === 'status' || input.action === 'show') return summary(record)
      if (input.action === 'wait') {
        const seconds = input.timeout_seconds ?? 30
        if (!Number.isInteger(seconds) || seconds < 0 || seconds > 60) throw new Error('Wait duration must be between 0 and 60 seconds')
        const waited = await service.waitFor(record.id, seconds * 1000, abortSignal)
        allowed()
        const latest = (await service.list()).find(row => row.id === record.id && row.sessionId === sessionId)
        if (!latest || latest.protectedRecord) throw new Error('Media record not found in this chat')
        return { ...summary(latest), waitTimedOut: waited.timedOut, message: waited.timedOut ? 'Still processing. Wait again for this same id; do not submit a new generation.' : latest.status === 'error' ? 'Generation failed. Explain the error to the user and ask before any new paid generation.' : latest.status === 'paused' ? 'Processing is paused. Resume this existing id explicitly; do not generate again.' : 'Generation is ready to open from its artifact card.' }
      }
      if (['delete_local', 'cleanup_remote'].includes(input.action)) {
        const decision=await confirm(input.action === 'delete_local' ? `Delete generation ${record.id} from this device? The remote copy will remain.` : `Delete generation ${record.id} on Venice?`, { action: input.action as 'delete_local' | 'cleanup_remote', id:record.id, signal:abortSignal })
        if (!(typeof decision==='boolean'?decision:decision.approved)) return { cancelled: true }
        allowed()
      }
      if (input.action === 'resume') await service.resume(record.id)
      else if (input.action === 'pause') await service.pause(record.id)
      else if (input.action === 'delete_local') await service.remove(record.id)
      else if (input.action === 'cleanup_remote') await service.cleanup(record.id)
      return { id: record.id, action: input.action, completed: true }
    },
  } }
}
