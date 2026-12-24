import { mediaEnabled, type MediaCatalogItem, type MediaInput } from '@shared/providers/definitions/models/venice/media'
import { videoFileDuration } from '@/packages/video-file'
import { audioQueueCapabilities, museVideoMode, videoQuoteDurations, videoInputs, videoReferenceLimits } from '@shared/providers/definitions/models/venice/media-capabilities'
import { mediaReferenceFields, type MediaSourceInput } from '@shared/providers/definitions/models/venice/tools'
import { audioReferenceURLs, voiceFileDuration } from '@/packages/voice-file'
import { forkT as ft } from '@/i18n/fork'
import { readVeniceFileDataUrl, veniceChatSources } from './chat-source'
import { veniceConfiguration } from './service'

const MiB = 1024 * 1024

export async function prepareChatMediaInput(
  sessionId: string, turnId: string, input: MediaSourceInput, request: MediaInput, model: MediaCatalogItem,
  action: 'generate' | 'quote' | 'validate',
) {
  if (action === 'generate' && !mediaEnabled(request.kind, veniceConfiguration().options)) throw Error(ft('This Venice media module is disabled'))
  if (mediaReferenceFields.some(key => key in (request.options ?? {}))) throw Error(ft('Use the dedicated references control for local media.'))
  const latestTurnId = turnId === 'external' ? undefined : turnId
  const needsSource = request.kind === 'transcription' || request.kind === 'voice-conversion'
  if (input.file_path && !needsSource) throw Error(ft('This media type uses the reference inputs instead of a source file.'))
  const names: string[] = []
  const referenceOptions: Record<string, unknown> = {}
  if (needsSource && action !== 'quote') {
    const [file] = await veniceChatSources(sessionId, request.kind === 'transcription' ? 'transcription' : 'audio', {
      paths: input.file_path ? [input.file_path] : undefined, latestTurnId, maximum: 1, maxBytes: 25 * MiB,
    }, request.signal)
    if (!file) throw Error(ft('Attach a recording or choose its path from this chat.'))
    names.push(file.name)
    const durationSeconds = request.kind === 'voice-conversion' ? await voiceFileDuration(file, request.signal) : undefined
    return { file, durationSeconds, referenceOptions, names }
  }

  const audio = request.kind === 'music' || request.kind === 'sound-effects' || request.kind === 'speech' && model.type === 'music'
  const audioLimits = audio ? audioQueueCapabilities(model).references : undefined
  const references = input.references ?? {}
  if (audio && action === 'quote' && Object.keys(references).length) throw Error(ft('Attach audio references when validating or generating.'))
  if (Object.keys(references).some(key => !mediaReferenceFields.some(field => field === key))) throw Error(ft('Unknown media reference field.'))
  const inputs = videoInputs(model), limits = videoReferenceLimits(model)
  const supported = {
    image_url: inputs.start, end_image_url: inputs.end, video_url: inputs.video, audio_url: inputs.audioInput,
    reference_image_urls: inputs.references, reference_video_urls: inputs.referenceVideos, reference_audio_urls: inputs.referenceAudio,
  }
  const muse = request.kind === 'video' && museVideoMode(model.id)
  let sourceDuration: number | undefined
  const clips: number[] = []
  let total = 0
  for (const key of mediaReferenceFields) {
    const selection = references[key]
    const fallback = request.kind === 'video' && action !== 'quote' && !Object.keys(references).length && latestTurnId &&
      (key === 'image_url' && inputs.start || key === 'video_url' && inputs.video && !inputs.references)
    if (!selection && !fallback) continue
    const queueAudio = key === 'reference_audio_urls' && audioLimits
    if (!queueAudio && (request.kind !== 'video' || !supported[key])) throw Error(ft('This model does not accept that reference input. Inspect its Studio model details.'))
    const paths = Array.isArray(selection) ? selection : selection ? [selection] : undefined
    const type = key.includes('video') ? 'video' : key.includes('audio') ? 'audio' : 'image'
    const multiple = key.endsWith('_urls')
    const files = await veniceChatSources(sessionId, type, { paths, latestTurnId: fallback ? latestTurnId : undefined,
      maximum: multiple ? queueAudio ? queueAudio.max : limits[type === 'image' ? 'images' : type === 'video' ? 'videos' : 'audio'] : 1,
      maxBytes: type === 'image' ? 10 * MiB : queueAudio ? queueAudio.maxBytes : 25 * MiB }, request.signal)
    if (!files.length) continue
    total += files.reduce((sum, file) => sum + file.size, 0)
    if (total > 50 * MiB) throw Error(ft('The combined source files exceed 50 MiB.'))
    names.push(...files.map(file => file.name))
    if (muse && type === 'video') {
      for (const file of files) {
        const duration = await videoFileDuration(file, request.signal)
        if (key === 'video_url') sourceDuration = duration
        else clips.push(duration)
      }
    }
    if (muse && action === 'quote') continue
    const urls = queueAudio ? await audioReferenceURLs(files, queueAudio, request.signal) : await Promise.all(files.map(readVeniceFileDataUrl))
    referenceOptions[key] = multiple ? urls : urls[0]
  }
  if (muse && sourceDuration !== undefined) {
    const timing = videoQuoteDurations(model.id, sourceDuration, clips)
    if (action === 'quote') Object.assign(referenceOptions, timing)
  }
  request.signal?.throwIfAborted()
  return { referenceOptions, names }
}
