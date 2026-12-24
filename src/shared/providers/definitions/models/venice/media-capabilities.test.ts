import { describe, expect, it } from 'vitest'
import { musicOptions, privacyLabels, validateMediaRequest, videoInputs, videoQuoteDurations } from './media-capabilities'
import type { MediaCatalogItem } from './media'
const ace = { id: 'ace-step-15', type: 'music', model_spec: { min_duration: 60, max_duration: 210, default_duration: 60, duration_options: [60, 90, 120], supports_lyrics: true, supports_force_instrumental: false } } satisfies MediaCatalogItem
const eleven = { id: 'elevenlabs-music', type: 'music', model_spec: { min_duration: 3, max_duration: 600, supports_lyrics: false, supports_force_instrumental: true } } satisfies MediaCatalogItem
const input = { seconds: 60, lyrics: '', instrumental: false }
describe('Muse Video 2', () => {
  const ref = { id: 'muse-video-2-reference-to-video', type: 'video', model_spec: { constraints: { model_type: 'image-to-video', per_reference_audio: false } } }
  const edit = { ...ref, id: 'muse-video-2-video-to-video' }
  it('handles incomplete metadata and respects per-mode limits', () => {
    const body = { reference_image_urls: Array(20).fill('image'), reference_audio_urls: Array(5).fill('audio') }
    expect(videoInputs(ref)).toMatchObject({ start: false, referenceAudio: true })
    expect(() => validateMediaRequest('video', body, ref)).not.toThrow()
    expect(() => validateMediaRequest('video', { ...body, reference_audio_urls: Array(6).fill('audio') }, ref)).toThrow(/reference_audio_urls/)
    expect(() => validateMediaRequest('video', { ...body, reference_image_urls: [] }, ref)).toThrow(/reference image/)
    expect(() => validateMediaRequest('video', { video_url: 'clip', reference_video_urls: Array(4).fill('clip') }, edit)).not.toThrow()
    expect(() => validateMediaRequest('video', { video_url: 'clip', reference_video_urls: Array(5).fill('clip') }, edit)).toThrow(/reference_video_urls/)
    expect(videoQuoteDurations(edit.id, 5, [4, 6])).toEqual({ input_duration: 5, reference_video_total_duration: 10 })
    expect(() => videoQuoteDurations(edit.id, 5, [3])).toThrow(/at least 4/)
    expect(() => videoQuoteDurations(edit.id, 21, [10])).toThrow(/30 seconds/)
  })
})
describe('real Venice model capability contracts', () => {
  it('omits unsupported false booleans rather than sending defaults to music models', () => { expect(musicOptions(ace, input)).toEqual({ duration_seconds: 60 }); expect(musicOptions(eleven, { ...input, lyrics: 'not supported' })).toEqual({ duration_seconds: 60, force_instrumental: false }) })
  it('rejects unsupported vendor options and invalid duration before a paid request', () => { expect(() => validateMediaRequest('music', { force_instrumental: false }, ace)).toThrow('force_instrumental'); expect(() => validateMediaRequest('music', { duration_seconds: 30 }, ace)).toThrow("duration"); expect(() => validateMediaRequest('music', { lyrics_prompt: 'abc' }, eleven)).toThrow('lyrics_prompt') })
  it('uses model defaults when no duration metadata exists', () => { expect(musicOptions({ id: 'narrator', type: 'music' }, input)).toEqual({}) })
  it('requires lyrics where advertised and prevents conflicting optimizers', () => { const m = { ...ace, model_spec: { ...ace.model_spec, lyrics_required: true, supports_lyrics_optimizer: true } }; expect(() => validateMediaRequest('music', { prompt: 'song' }, m)).toThrow('requires'); expect(() => validateMediaRequest('music', { lyrics_optimizer: true, lyrics_prompt: 'abc' }, m)).toThrow('Choose one') })
  it('hides references for text-to-video and detects distinct input workflows', () => { expect(videoInputs({ id: 'text-to-video', type: 'video', model_spec: { constraints: { model_type: 'text-to-video' } } })).toMatchObject({ start: false, end: false, references: false }); expect(videoInputs({ id: 'flux-first-last-frame', type: 'video', model_spec: { constraints: { model_type: 'image-to-video' } } })).toMatchObject({ start: true, end: true }); expect(videoInputs({ id: 'seedance-2-5-reference-to-video-basic', type: 'video' })).toMatchObject({ references: true, referenceVideos: true, referenceAudio: true }); expect(videoInputs({ id: 'seedance-2-5-edit-video-basic', type: 'video' }).video).toBe(true) })
  it('never equates a private model with E2EE and leaves unknown moderation unlabelled', () => { expect(privacyLabels({ privacy: 'private' }).map(v => v.label)).toEqual(["Private"]); expect(privacyLabels({ privacy: 'anonymized', uncensored: false }).map(v => v.label)).toEqual(["Anonymized", "Filtered"]); expect(privacyLabels({ capabilities: { supportsE2EE: true } })[0].label).toContain('capable'); expect(privacyLabels({})).toEqual([]) })
})
