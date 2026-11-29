import { describe, expect, it, vi } from 'vitest'
import { mediaCategory, musicOptions, validateMediaRequest, videoWorkflows } from './media-capabilities'
import { callVeniceRaw, veniceRawInput, veniceRawUrl } from './raw-api'
import { topazVideoOptions } from './topaz-video'
import { publicVoicePreviewUrl, searchPublicVoices, supportsElevenLabsLibrary } from './voice-library'

const id = 'IRHApOXLvnW57QJPQH2P'
const previewUrl = `https://r2.apimodels.app/voices/previews/elevenlabs/${id}.mp3`
const speech = { id: 'elevenlabs-tts-v4', type: 'music', model_spec: { supports_custom_voice_id: true, voices: ['Rachel'] } }

describe('Venice Studio voice and enhancement contracts', () => {
  it('queries the public APIMODELS catalog with filters and no credentials and binds the preview to the voice ID', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: { total: 22854, items: [{ id, name: 'Adam', languages: ['en', 'it'], preview_url: previewUrl }] },
    }))
    const page = await searchPublicVoices({ query: 'calm', language: 'it', source: 'library', page: 2 }, undefined, request)
    expect(page).toMatchObject({ page: 2, nextPage: 3, voices: [{ id, previewUrl, languages: ['en', 'it'] }] })
    const [url, init] = request.mock.calls[0]
    expect(String(url)).toContain('provider=elevenlabs&q=calm&language=it&source=library')
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(publicVoicePreviewUrl(previewUrl, 'r1KmysJdVYZjJCm4mL3b')).toBeUndefined()
    expect(publicVoicePreviewUrl(previewUrl + '?signature=secret', id)).toBeUndefined()
    expect(publicVoicePreviewUrl(previewUrl.replace('r2.apimodels.app', 'r2.apimodels.app.example.com'), id)).toBeUndefined()
  })

  it('keeps a queued ElevenLabs custom ID and gates the chooser on the catalog flag', () => {
    const selected = { seconds: 5, instrumental: false, lyrics: '', voice: id }
    expect(mediaCategory(speech)).toBe('speech')
    expect(supportsElevenLabsLibrary(speech)).toBe(true)
    expect(musicOptions(speech, selected)).toEqual({ voice: id })
    const limited = { ...speech, model_spec: { ...speech.model_spec, supports_custom_voice_id: false } }
    expect(supportsElevenLabsLibrary(limited)).toBe(false)
    expect(musicOptions(limited, selected)).not.toHaveProperty('voice')
  })

  it('passes a reusable handle only for a model that declares cloning', () => {
    const model = { id: 'tts-chatterbox-hd', type: 'tts', model_spec: { voices: ['default'], voice_cloning: { mode: 'zero_shot' } } }
    const body = { input: 'Short test.', voice: 'vv_voice_test' }
    expect(() => validateMediaRequest('speech', body, model)).not.toThrow()
    expect(() => validateMediaRequest('speech', body, { ...model, model_spec: { voices: ['default'] } })).toThrow('voice supported')
  })

  it('sends catalog-derived Topaz options without resolution or a synthetic duration', () => {
    const model = { id: 'topaz-video-astra', type: 'video', model_spec: {
      constraints: { video_input: true, resolutions: ['2x', '4x'], durations: ['Auto'], topaz: { prompt: true,
        sliders: [{ param: 'creativity', min: 0, max: 1, default: 0.5 }],
        selects: [{ param: 'target_fps', options: ['', '30', '60'], default: '' }] } },
    } }
    expect(videoWorkflows(model)).toContain('enhance')
    const body = { video_url: 'source', ...topazVideoOptions(model, { upscale_factor: 4, target_fps: '60', creativity: 0 }) }
    expect(body).toEqual({ video_url: 'source', upscale_factor: 4, target_fps: 60, creativity: 0 })
    expect(() => validateMediaRequest('video', body, model)).not.toThrow()
    expect(() => validateMediaRequest('video', { ...body, resolution: '4x' }, model)).toThrow()
  })

  it('only auths official inference paths and returns the upstream status and content', async () => {
    for (const path of ['https://evil.test', '//evil.test', '/models/%2e%2e', '/api_keys', '/x402/topup']) {
      expect(() => veniceRawUrl({ method: 'GET', path })).toThrow('inference API path')
    }
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: 'invalid model' }, { status: 400 }))
    const args = veniceRawInput.parse({ method: 'POST', path: '/video/quote', query: { type: 'video' }, body: { model: 'topaz-video-astra' } })
    expect(await callVeniceRaw(args, 'test-key', undefined, request)).toEqual({ status: 400, ok: false, mimeType: 'application/json', json: { error: 'invalid model' } })
    expect(String(request.mock.calls[0][0])).toBe('https://api.venice.ai/api/v1/video/quote?type=video')
    expect(request.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit', headers: { Authorization: 'Bearer test-key' } })
    request.mockResolvedValue(new Response(null, { status: 204 }))
    expect(await callVeniceRaw({ method: 'DELETE', path: '/example/id' }, 'test-key', undefined, request)).toMatchObject({ status: 204, ok: true })
  })
})
