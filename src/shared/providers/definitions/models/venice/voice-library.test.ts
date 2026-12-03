import { describe, expect, it, vi } from 'vitest'
import { mediaCategory, musicOptions, validateMediaRequest, videoWorkflows } from './media-capabilities'
import { callVeniceRaw, veniceRawInput, veniceRawUrl } from './raw-api'
import { topazVideoOptions } from './topaz-video'
import { fetchPublicVoicePreview, fetchVoiceLibraryLanguages, publicVoicePreviewUrl, searchFavoriteVoices, searchPublicVoices, supportsElevenLabsLibrary, type VoiceLibraryCache } from './voice-library'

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
    expect(Object.fromEntries(new URL(String(url)).searchParams)).toMatchObject({
      provider: 'elevenlabs', q: 'calm', language: 'it', source: 'library', page: '2', page_size: '12',
    })
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    expect(publicVoicePreviewUrl(previewUrl, 'r1KmysJdVYZjJCm4mL3b')).toBeUndefined()
    expect(publicVoicePreviewUrl(previewUrl + '?signature=secret', id)).toBeUndefined()
    expect(publicVoicePreviewUrl(previewUrl.replace('r2.apimodels.app', 'r2.apimodels.app.example.com'), id)).toBeUndefined()
  })

  it('counts unique first-language and bilingual matches before applying the requested page size', async () => {
    const giulia = { id, name: 'Giulia - Warm', languages: ['it', 'es'], gender: 'female', uses: 256 }
    const elena = { id: 'r1KmysJdVYZjJCm4mL3b', name: 'Elena', languages: ['it', 'es', 'fr'], gender: 'female' }
    const nonPrimary = { id: 'gfKKsLN1k0oYYN9n2dXX', name: 'Other', languages: ['en', 'it', 'es'] }
    const noSpanish = { id: 'IRHApOXLvnW57QJPQH2Q', name: 'Anna', languages: ['it', 'de'] }
    const request = vi.fn<typeof fetch>().mockImplementation(async url => {
      const { searchParams } = new URL(String(url))
      expect(searchParams.get('page_size')).toBe('100')
      expect(searchParams.get('language')).toBe('it')
      // The service may return a lower page size than requested.
      return Response.json({ data: { total: 5, page_size: 2, items: {
        '1': [nonPrimary, giulia], '2': [giulia, noSpanish], '3': [elena],
      }[searchParams.get('page') as '1' | '2' | '3'] } })
    })
    const cache: VoiceLibraryCache = {}
    const onPartial = vi.fn()
    const filters = { language: 'it', primaryOnly: true, additionalLanguage: 'es', pageSize: 1 }
    expect(await searchPublicVoices(filters, undefined, request, { cache, onPartial })).toMatchObject({
      total: 2, nextPage: 2, voices: [{ name: 'Giulia - Warm', language: 'it', uses: 256 }],
    })
    expect(onPartial).toHaveBeenCalledWith([expect.objectContaining({ id })])
    expect(await searchPublicVoices({ ...filters, page: 2 }, undefined, request, { cache })).toMatchObject({
      total: 2, nextPage: null, voices: [{ name: 'Elena', languages: ['it', 'es', 'fr'] }],
    })
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('searches style phrases as Atlante Voci does and keeps the full catalog description for the result', async () => {
    const description = 'A warm sound for narration. '.repeat(60)
    const request = vi.fn<typeof fetch>().mockImplementation(async url => {
      const q = new URL(String(url)).searchParams.get('q')
      if (q === 'narration warm') return Response.json({ data: { total: 0, items: [] } })
      expect(q).toBe('narration')
      return Response.json({ data: { total: 2, items: [
        { id, name: 'Warm read', description, languages: ['it', 'en'], age: 'middle_aged', use_case: 'narrative_story' },
        { id: 'r1KmysJdVYZjJCm4mL3b', name: 'Dry read', description: 'Unexpressive flat delivery.' },
      ] } })
    })
    const results = await searchPublicVoices({ query: 'narrazione calda' }, undefined, request)
    expect(results).toMatchObject({ total: 1, nextPage: null, voices: [{ id, description: description.trim(), age: 'middle_aged' }] })
    expect(searchFavoriteVoices(results.voices, { query: 'calda', language: 'it', primaryOnly: true }, 'it').total).toBe(1)
    expect(searchFavoriteVoices(results.voices, { language: 'en', primaryOnly: true }, 'it').total).toBe(0)
    expect(searchFavoriteVoices(results.voices, { language: 'en' }, 'it').total).toBe(1)
  })

  it('loads language choices from the manifest, including languages absent from the bundled defaults', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: { providers: { elevenlabs: { by_language: { it: 600, yue: 2, english: 1 } } } },
    }))
    expect(await fetchVoiceLibraryLanguages(undefined, request)).toEqual(['it', 'yue'])
    expect(String(request.mock.calls[0][0])).toContain('/catalog/manifest')
  })

  it('uses the preview bytes to identify audio even when the catalog supplies misleading headers', async () => {
    const request = vi.fn<typeof fetch>()
    request.mockResolvedValueOnce(new Response(Uint8Array.of(0xff, 0xfb, 0x90, 0xc4, ...Array(12).fill(0)), {
      headers: { 'content-type': 'text/plain' },
    }))
    request.mockResolvedValueOnce(new Response('RIFF0000WAVEdata', { headers: { 'content-type': 'audio/mpeg' } }))
    request.mockResolvedValueOnce(new Response('<html>Unavailable</html>'))
    await expect(fetchPublicVoicePreview(id, previewUrl, undefined, request)).resolves.toMatchObject({ mimeType: 'audio/mpeg' })
    await expect(fetchPublicVoicePreview(id, previewUrl, undefined, request)).resolves.toMatchObject({ mimeType: 'audio/wav' })
    await expect(fetchPublicVoicePreview(id, previewUrl, undefined, request)).rejects.toThrow('Unsupported public voice preview')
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
