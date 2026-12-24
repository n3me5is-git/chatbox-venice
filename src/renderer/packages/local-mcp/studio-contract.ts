import { audioQueueCapabilities, museVideoMode, videoInputs, videoReferenceLimits, videoWorkflows } from '@shared/providers/definitions/models/venice/media-capabilities'
import type { MediaCatalogItem, MediaKind } from '@shared/providers/definitions/models/venice/media'
import { supportsElevenLabsLibrary } from '@shared/providers/definitions/models/venice/voice-library'
import { topazVideoControls } from '@shared/providers/definitions/models/venice/topaz-video'
import { audioFormats, supportedValues } from '@shared/providers/definitions/models/venice/catalog'
import { imageStudioCapabilities, speechSupportsStylePrompt, videoSupportsNegativePrompt } from '@shared/providers/definitions/models/venice/studio-capabilities'
import type { ImageModelOption } from '@/packages/image-model-catalog'

export const studioKinds = ['image', 'speech', 'transcription', 'video', 'music', 'sound-effects', 'voice-conversion'] as const
export type StudioKind = typeof studioKinds[number]
const docs = 'https://docs.venice.ai/api-reference/endpoint/'

export const studioWorkflow = {
  discover: 'Call venice_studio with action catalog and the desired kind, then action describe with the exact kind and model ID.',
  raw: 'When enabled, venice_raw accepts method, path, body and request_id for writes. venice_raw_transport exposes the local HTTP bridge. Requires Venice, automatic privacy and Expose direct Venice API requests on the endpoint.',
  attach: 'Reuse a generated file via the path returned by app_resources list with generationId, before cleanup. Upload local files with app_upload. Use the returned paths or resource IDs in references or filePath, and workspace paths in referencePaths as described by the model.',
  generate: 'Validate the proposed inputs, then use generate with a unique request_id. Paid requests may require owner approval.',
  retrieve: 'Use the returned id and kind with wait or status. List files by generationId when ready, then read using items[].id as resourceId. Decode base64 as binary and reuse the returned version and nextOffset until nextOffset is null. Verify the full file SHA-256 before cleanup.',
  cleanup: 'Use app_cleanup to remove temporary local workspaces and results after retrieval. Use cleanup_remote for a supported queued job.',
  calls: {
    status: { tool: 'venice_studio', arguments: { action: 'status', kind: '<job.kind>', id: '<job.id>' } },
    wait: { tool: 'venice_studio', arguments: { action: 'wait', kind: '<job.kind>', id: '<job.id>', timeout_seconds: 30 } },
    listFiles: { tool: 'app_resources', arguments: { action: 'list', generationId: '<job.id>' } },
    readFirstChunk: { tool: 'app_resources', arguments: { action: 'read', generationId: '<job.id>', resourceId: '<items[].id>', offset: 0 } },
  },
}

export function describeStudioImage(model: ImageModelOption) {
  const refs = model.capabilities?.inputReferences
  const edit = model.vendorMetadata?.veniceType === 'inpaint'
  const advanced = imageStudioCapabilities(model)
  return {
    kind: 'image', model: model.modelId, name: model.displayName,
    documentation: docs + (edit ? 'image/multi-edit' : 'image/generate'),
    metadata: model.vendorMetadata,
    inputs: { prompt: { required: true }, referencePaths: refs ? { ...refs, role: edit ? 'edit-source' : 'style-reference' } : null },
    aspectRatios: model.capabilities?.aspectRatio?.values,
    advanced: { ...advanced, ...(advanced.transparentBackground ? { transparentBackgroundOption: {
      field: 'options.transparent_background', value: true, formatField: edit ? 'options.output_format' : 'options.format',
      formats: ['png', 'webp'],
    } } : {}) },
    pricing: model.vendorMetadata?.pricing,
    example: { action: 'validate', kind: 'image', model: model.modelId, prompt: 'A sunlit coastal landscape in soft watercolor.', ...(refs?.min ? { referencePaths: ['input/source.png'] } : {}) },
    workflow: studioWorkflow,
  }
}

export function describeStudioMedia(kind: MediaKind, model: MediaCatalogItem, enabled: boolean) {
  const spec = model.model_spec ?? {}
  const queuedAudio = kind === 'music' || kind === 'sound-effects' || kind === 'speech' && model.type === 'music'
  const audio = queuedAudio ? audioQueueCapabilities(model) : undefined
  const video = kind === 'video' ? videoInputs(model) : undefined
  const enhancement = kind === 'video' ? topazVideoControls(model) : undefined
  const fileRequired = kind === 'transcription' || kind === 'voice-conversion'
  const fileAccept = kind === 'voice-conversion' ? spec.accepted_audio_formats : ['audio/*', 'video/*']
  const exampleOptions = audio?.lyrics.minimum ? { lyrics_prompt: '[Verse] Our footsteps echo softly in the morning light.' } : undefined
  const exampleReferences = video ? {
    ...(video.start ? { image_url: 'input/start.png' } : {}),
    ...(video.end && (spec.constraints?.requires_end_image === true || /first-last|first-and-last|start-end|transition/.test(model.id)) ? { end_image_url: 'input/end.png' } : {}),
    ...(video.references ? { reference_image_urls: ['input/reference.png'] } : {}),
    ...(video.video && !video.references ? { video_url: 'input/source.mp4' } : {}),
  } : undefined
  return {
    kind, model: model.id, name: spec.name || model.id, enabled, metadata: spec, pricing: spec.pricing,
    documentation: docs + (queuedAudio ? 'audio/queue' : kind === 'video' ? 'video/queue' : kind === 'speech' ? 'audio/speech' : kind === 'transcription' ? 'audio/transcriptions' : 'audio/voice-changer/queue'),
    inputs: { prompt: { required: !fileRequired && !enhancement, minLength: spec.min_prompt_length, maxLength: spec.prompt_character_limit },
      filePath: fileRequired ? { required: true, formats: fileAccept, maxBytes: 25 * 1024 * 1024 } : null },
    audio: audio && { ...audio, defaultVoice: spec.default_voice, customVoiceId: spec.supports_custom_voice_id === true,
      speed: spec.supports_speed ? { min: spec.min_speed ?? 0.25, max: spec.max_speed ?? 4 } : undefined,
      outputFormats: audioFormats(model),
      referenceParameter: audio.references ? 'references.reference_audio_urls. Use @Audio1, @Audio2 in prompt. Omit preset voice.' : undefined,
      quoteOptions: [...(audio.duration.supported ? ['duration_seconds'] : []), ...(spec.pricing?.per_thousand_characters ? ['character_count'] : [])] },
    video: video && {
      ...(museVideoMode(model.id) ? { guidance: 'Follow video.inputs and video.referenceLimits for Studio. Raw catalog metadata may omit Muse references. Quote verifies pricing only. Use venice_raw if granted to inspect native API validation.' } : {}),
      inputs: video, referenceLimits: videoReferenceLimits(model), workflows: videoWorkflows(model), negativePrompt: videoSupportsNegativePrompt(model),
      quoteOptions: ['duration', 'resolution', 'aspect_ratio', 'input_duration', 'reference_video_total_duration'],
      ...(museVideoMode(model.id) === 'edit' || museVideoMode(model.id) === 'extend' ? {
        quoteExample: { action: 'quote', kind: 'video', model: model.id, options: { duration:'10s', resolution:'720p', aspect_ratio:'16:9', input_duration:5,
          ...(museVideoMode(model.id) === 'edit' ? { reference_video_total_duration:10 } : {}) } },
        source: 'references.video_url (required for generation). For quote supply options.input_duration in seconds or attach the source.',
        additionalClips: museVideoMode(model.id) === 'edit' ? 'references.reference_video_urls: up to four additional clips, minimum 4s each, 30 seconds including source. reference_video_total_duration excludes the source.' : undefined,
      } : {}),
      ...(museVideoMode(model.id) === 'reference' ? { referenceGuide: 'Use references.reference_image_urls (1–20) plus optional references.reference_audio_urls (up to 5 voice or music clips, first 30 seconds each). No separate starting frame.' } : {}),
      durations: supportedValues(model, 'durations', 'duration', 'durationOptions'), resolutions: supportedValues(model, 'resolutions', 'resolution'),
      aspectRatios: supportedValues(model, 'aspectRatios', 'aspect_ratios', 'aspect_ratio'),
      enhancement: enhancement && { ...enhancement, source: 'references.video_url',
        scaleOption: 'options.upscale_factor', engineOption: 'options.enhancement_model' } },
    voice: kind === 'speech' || kind === 'voice-conversion' ? { choices: spec.voices, default: spec.default_voice, formats: audioFormats(model),
      stylePromptOption: speechSupportsStylePrompt(model) ? 'options.prompt' : undefined, cloning: spec.voice_cloning, customVoiceId: spec.supports_custom_voice_id === true,
      voiceOption: 'options.voice',
      library: supportsElevenLabsLibrary(model) ? { tool: 'venice_voice_library', arguments: { action: 'search', model: model.id } } : undefined,
      storedClones: spec.voice_cloning ? { tool: 'venice_studio', arguments: { action: 'voices', model: model.id } } : undefined,
      noiseRemoval: spec.supports_background_noise_removal === true, seed: spec.supports_seed === true } : undefined,
    example: { action: 'validate', kind, model: model.id,
      ...(fileRequired ? { filePath: 'input/recording.wav' } : enhancement ? {} : { prompt: 'Create a gentle, atmospheric scene with a natural rhythm.' }),
      ...(exampleOptions ? { options: exampleOptions } : {}), ...(exampleReferences && Object.keys(exampleReferences).length ? { references: exampleReferences } : {}) },
    workflow: studioWorkflow,
  }
}
