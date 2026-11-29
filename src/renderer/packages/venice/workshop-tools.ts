import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import NiceModal from '@ebay/nice-modal-react'
import type { ImageGeneration } from '@shared/types'
import { privacyAllowed } from '@shared/providers/definitions/models/venice/privacy'
import { elevenVoiceId, publicVoicePreviewUrl, searchPublicVoices, supportsElevenLabsLibrary, voiceLibraryFilters } from '@shared/providers/definitions/models/venice/voice-library'
import { VeniceMediaApproval } from '@/components/venice/VeniceMediaApproval'
import { assertSharedTurn, isSharedChat, routeSharedDecision } from '@/packages/collaboration/bridge'
import { installedVaultFor } from '@/packages/vault/runtime'
import { validateVoiceDuration, voiceFileDuration } from '@/packages/voice-file'
import { forkT as ft } from '@/i18n/fork'
import platform from '@/platform'
import { getImageGenerationService } from '@/stores/imageGenerationActions'
import { syncSessionApprovalScope } from './approval-scope'
import { veniceChatSources } from './chat-source'
import { fetchImageToolCatalog, runVeniceImageTool } from './image-processing'
import { sessionApprovals, type ApprovalMode, type GenerationApproval } from './session-approvals'
import { veniceConfiguration, veniceMediaService } from './service'

const imageInputs = z.object({
  action: z.enum(['catalog', 'remove_background', 'upscale', 'status']),
  file_path: z.string().max(512).optional(),
  scale: z.union([z.literal(2), z.literal(4)]).optional(),
  creativity: z.number().min(0).max(0.02).optional(),
  id: z.string().max(256).optional(),
}).strict()

const voiceInputs = z.object({
  action: z.enum(['catalog', 'search', 'preview', 'list_clones', 'clone', 'remove_clone']),
  model: z.string().max(256).optional(),
  file_path: z.string().max(512).optional(),
  name: z.string().max(128).optional(),
  id: z.string().max(256).optional(),
  filters: voiceLibraryFilters.optional(),
  voiceId: elevenVoiceId.optional(),
  previewUrl: z.string().max(1024).optional(),
}).strict()

const active = new Map<string, Promise<unknown>>()
async function singleCall(key: string, run: () => Promise<unknown>) {
  const previous = active.get(key)
  if (previous) return previous
  const result = run()
  active.set(key, result)
  try { return await result } finally { active.delete(key) }
}

function imageResult(record: ImageGeneration) {
  return {
    id: record.id, model: record.model.modelId, status: record.status, error: record.error,
    files: record.generatedImages.map((_key, index) => ({ path: 'images/' + record.id + '/' + (index + 1) + '.png' })),
    ...(record.status === 'done' && record.generatedImages.length ? { artifact: { type: 'venice_image', recordId: record.id } } : {}),
  }
}

export function buildVeniceWorkshopTools(sessionId: string, turnId: string, requester: string, decisionSessionId: string, forceApproval = false): ToolSet {
  const shared = () => isSharedChat(decisionSessionId)
  const latestTurnId = turnId === 'external' ? undefined : turnId
  const assertAccess = async (signal?: AbortSignal) => {
    signal?.throwIfAborted()
    await installedVaultFor(platform)?.projects.assertSession(sessionId)
    assertSharedTurn(decisionSessionId, requester)
    const current = veniceConfiguration()
    if (!current.apiKey || current.options.enabled === false || current.options.chatToolsEnabled === false) {
      throw Error(ft('Venice chat media tools are disabled'))
    }
    return current
  }

  const approve = async (message: string, signal?: AbortSignal, descriptor?: GenerationApproval, sourceImage?: File) => {
    const before = await assertAccess(signal)
    const scope = syncSessionApprovalScope(sessionId)
    const revision = sessionApprovals.revision(sessionId)
    const automatic = !!descriptor && !forceApproval && !shared() && sessionApprovals.allows(sessionId, descriptor)
    const choice = automatic ? { approved: true, mode: sessionApprovals.mode(sessionId) } :
      await routeSharedDecision<{ approved: boolean; mode: ApprovalMode }>(decisionSessionId, requester,
        { kind: 'confirm', title: 'Venice tool approval', detail: message },
        modalSignal => NiceModal.show(VeniceMediaApproval, { message, sessionId, signal: modalSignal, generation: !!descriptor, sourceImage }),
        result => result.approved, value => ({ approved: value === true, mode: 'ask' }), signal)
    if (!choice.approved) return false
    const current = await assertAccess(signal)
    if (before.apiKey !== current.apiKey || before.apiHost !== current.apiHost || scope !== syncSessionApprovalScope(sessionId) ||
      revision !== sessionApprovals.revision(sessionId)) throw Error(ft('Venice settings changed. Review the request again.'))
    if (descriptor && !automatic && !forceApproval && !shared()) {
      if (choice.mode !== sessionApprovals.mode(sessionId)) sessionApprovals.setMode(sessionId, choice.mode)
      sessionApprovals.remember(sessionId, descriptor)
    }
    return true
  }

  const cancel = { cancelled: true, message: 'The user skipped this operation. Do not retry without a new user request.' }
  const visibleVoices = async (model?: string) => (await veniceMediaService.listVoices(model)).filter(voice =>
    !voice.mcpEndpointId && voice.expiresAt > Date.now())
  return {
    venice_image_tools: tool({
      description: 'Run the dedicated Venice Studio image utilities. Use catalog for operations, settings and live upscale pricing. Use remove_background to create a transparent PNG or upscale with scale 2 or 4 and optional creativity 0–0.02. Use file_path from session_file list for earlier images; otherwise uses the latest user attachment if unique. Requires this chat’s human approval policy. Results are saved to this chat. Use status with the returned id to inspect the existing result. Never retry a paid submission after an error without checking with the user.',
      inputSchema: imageInputs,
      execute: async (raw, { abortSignal, toolCallId }) => {
        const input = imageInputs.parse(raw)
        const config = await assertAccess(abortSignal)
        if (input.action === 'catalog') return {
          operations: [
            { action: 'remove_background', output: 'PNG with transparency' },
            { action: 'upscale', scale: [2, 4], creativity: { min: 0, max: 0.02 }, catalog: await fetchImageToolCatalog(config) },
          ],
          source: 'PNG, JPEG or WebP, up to 25 MB',
        }
        const getResult = async (id: string) => {
          const record = await getImageGenerationService().getRecord(id)
          if (!record || record.source?.sessionId !== sessionId) throw Error(ft('Image not found in this chat'))
          return imageResult(record)
        }
        if (input.action === 'status') {
          if (!input.id) throw Error(ft('Provide an image record ID'))
          return getResult(input.id)
        }
        const key = 'venice:image-utility:' + sessionId + ':' + toolCallId
        return singleCall(key, async () => {
          const prior = await platform.getStoreValue(key)
          if (typeof prior === 'string') return getResult(prior)
          const [file] = await veniceChatSources(sessionId, 'image', { paths: input.file_path ? [input.file_path] : undefined,
            latestTurnId, maximum: 1, maxBytes: 25 * 1024 * 1024 }, abortSignal)
          if (!file) throw Error(ft('Attach a source image or choose its path from this chat.'))
          const upscale = input.action === 'upscale'
          const operation = upscale ? 'upscale' : 'background-remove'
          const options = upscale ? { scale: input.scale ?? 2, creativity: input.creativity ?? 0.01 } : {}
          const title = upscale ? ft('Upscale image') : ft('Remove background')
          const message = title + '\n' + file.name + (upscale ? '\n' + ft('{{scale}}× upscale · Creativity {{creativity}}', options) : '') +
            '\n\n' + ft('Content is sent to Venice. Generation may incur a cost.')
          if (!await approve(message, abortSignal, { tool: 'venice_image_tools', kind: operation, model: 'venice-' + operation, options }, file)) return cancel
          const protection = await installedVaultFor(platform)?.projects.sessionScope(sessionId) || undefined
          await assertAccess(abortSignal)
          const record = await runVeniceImageTool({ ...options, file, operation, title, protection,
            source: { type: 'chatbox_cli', sessionId, toolCallId },
            onRecordCreated: async record => { await platform.setStoreValue(key, record.id) },
          }, abortSignal ?? new AbortController().signal)
          return imageResult(record)
        })
      },
    }),
    venice_voices: tool({
      description: 'Discover and use Venice Studio voice tools. catalog lists models, compatible voices and cloning specs. search and preview use the public ElevenLabs library with a compatible exact model ID; use a voice ID in venice_media extra_json.voice. list_clones shows non-expired local voices. clone requires a source audio attachment or exact file_path from session_file list and human approval. remove_clone removes a local handle; the remote voice can remain until its retention expires.',
      inputSchema: voiceInputs,
      execute: async (raw, { abortSignal, toolCallId }) => {
        const input = voiceInputs.parse(raw)
        const { options } = await assertAccess(abortSignal)
        if (input.action === 'list_clones' || input.action === 'remove_clone') {
          if (shared() || forceApproval) throw Error(ft('Manage saved voice clones in a private chat.'))
          const voices = await visibleVoices(input.model)
          if (input.action === 'list_clones') return voices.map(({ id, model, name, expiresAt }) => ({ id, model, name, expiresAt }))
          const voice = voices.find(voice => voice.id === input.id)
          if (!voice) throw Error(ft('Voice handle not found'))
          if (!await approve(ft('Remove {{name}} from this device?', { name: voice.name }), abortSignal)) return cancel
          await veniceMediaService.removeVoice(voice.id)
          return { removedLocally: true, remote: 'Expires according to Venice voice retention.' }
        }
        const models = (await veniceMediaService.catalog({ signal: abortSignal })).filter(model =>
          privacyAllowed(model.model_spec, options.privacyFilter) &&
          (options.showOtherModels || options.mediaModelIds === undefined || options.mediaModelIds.includes(model.id)))
        const selected = models.find(model => model.id === input.model)
        if (input.action === 'catalog') return models.filter(model =>
          (!input.model || model.id === input.model) && (model.type === 'tts' || model.model_spec?.voices?.length || model.model_spec?.voice_cloning))
          .map(model => ({ id: model.id, voices: model.model_spec?.voices, defaultVoice: model.model_spec?.default_voice,
            elevenLabsLibrary: supportsElevenLabsLibrary(model), voiceCloning: model.model_spec?.voice_cloning }))
        if (input.action === 'search' || input.action === 'preview') {
          if (!supportsElevenLabsLibrary(selected)) throw Error(ft('Choose an available ElevenLabs model that accepts custom voice IDs'))
          if (input.action === 'search') return searchPublicVoices(input.filters ?? {}, abortSignal)
          const previewUrl = input.voiceId && publicVoicePreviewUrl(input.previewUrl, input.voiceId)
          if (!previewUrl) throw Error(ft('Provide the exact public preview URL for this voice from search'))
          return { voiceId: input.voiceId, previewUrl }
        }
        const spec = selected?.model_spec?.voice_cloning
        if (!spec || !selected) throw Error(ft('Choose a voice cloning model'))
        if (!options.audioEnabled) throw Error(ft('This Venice media module is disabled'))
        if (shared() || forceApproval) throw Error(ft('Manage saved voice clones in a private chat.'))
        return singleCall('venice:chat-voice:' + sessionId + ':' + toolCallId, async () => {
          const [sample] = await veniceChatSources(sessionId, 'audio', { paths: input.file_path ? [input.file_path] : undefined,
            latestTurnId, maximum: 1, maxBytes: 25 * 1024 * 1024 }, abortSignal)
          if (!sample) throw Error(ft('Attach a recording or choose its path from this chat.'))
          validateVoiceDuration(await voiceFileDuration(sample, abortSignal), spec.min_sample_seconds || 5, spec.max_sample_seconds || 300)
          const message = ft('Clone a voice with {{model}}?', { model: selected.model_spec?.name || selected.id }) + '\n' + sample.name +
            '\n\n' + ft('The sample is sent to Venice. The cloned voice can remain there until it expires.')
          if (!await approve(message, abortSignal)) return cancel
          const { id, model, name, expiresAt } = await veniceMediaService.createVoice(selected.id, sample, input.name, abortSignal)
          return { id, model, name, expiresAt }
        })
      },
    }),
  }
}
