import { z } from 'zod'
import type { MediaCatalogItem } from './media'
import { mediaCategory } from './media-capabilities'

const libraryUrl = 'https://api.apimodels.app/v1/voices/catalog'
export const elevenVoiceId = z.string().regex(/^[A-Za-z0-9]{20}$/)
export const voiceLibraryFilters = z.object({
  query: z.string().trim().max(120).optional(),
  language: z.string().regex(/^[a-z]{2,3}$/).optional(),
  gender: z.enum(['female', 'male', 'neutral']).optional(),
  source: z.enum(['premade', 'professional', 'library']).optional(),
  sort: z.enum(['popular', 'name']).default('popular'),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.number().int().min(1).max(30).default(12),
}).strict()
export type VoiceLibraryFilters = z.input<typeof voiceLibraryFilters>

export interface PublicVoice {
  id: string
  name: string
  description?: string
  language?: string
  languages: string[]
  source?: string
  accent?: string
  gender?: string
  age?: string
  useCase?: string
  previewUrl?: string
}

export function supportsElevenLabsLibrary(model?: MediaCatalogItem) {
  return !!model && /^(?:tts-)?elevenlabs-/.test(model.id) && model.model_spec?.supports_custom_voice_id === true &&
    ['speech', 'voice-conversion'].includes(mediaCategory(model))
}

export function publicVoicePreviewUrl(value: unknown, voiceId: string) {
  if (typeof value !== 'string' || value.length > 1024 || !elevenVoiceId.safeParse(voiceId).success) return undefined
  try {
    const url = new URL(value)
    // Accept only unsigned official public previews associated with this exact voice.
    if (url.username || url.password || url.search || url.hash) return undefined
    if (url.origin === 'https://r2.apimodels.app' && url.pathname === `/voices/previews/elevenlabs/${voiceId}.mp3`) return url.href
    if (url.origin !== 'https://storage.googleapis.com') return undefined
    if (!/^\/eleven-public-(?:prod|staging)\/[A-Za-z0-9/_-]+\.mp3$/.test(url.pathname) || !url.pathname.includes(`/voices/${voiceId}/`)) return undefined
    return url.href
  } catch { return undefined }
}

const entry = z.object({
  id: elevenVoiceId,
  name: z.string().trim().min(1).max(160),
  description: z.string().nullish(), languages: z.array(z.string().regex(/^[a-z]{2,3}$/)).max(100).nullish(),
  source: z.string().max(32).nullish(),
  accent: z.string().max(80).nullish(), age: z.string().max(32).nullish(), gender: z.string().max(32).nullish(),
  use_case: z.string().max(64).nullish(), preview_url: z.string().nullish(),
})
const responseSchema = z.object({ data: z.object({ items: z.array(z.unknown()).max(30), total: z.number().int().min(0) }) })

export async function searchPublicVoices(input: VoiceLibraryFilters, signal?: AbortSignal, request = fetch) {
  const filters = voiceLibraryFilters.parse(input)
  const url = new URL(libraryUrl)
  const values = { provider: 'elevenlabs', q: filters.query, language: filters.language, gender: filters.gender, source: filters.source,
    sort: filters.sort, page: String(filters.page), page_size: String(filters.pageSize) }
  for (const [key, value] of Object.entries(values)) if (value) url.searchParams.set(key, value)
  const timeout = AbortSignal.timeout(10_000)
  const response = await request(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error('The public ElevenLabs voice library is temporarily unavailable.')
  const { data: { items, total } } = responseSchema.parse(await response.json())
  const rows = new Map<string, PublicVoice>()
  for (const raw of items) {
    const parsed = entry.safeParse(raw)
    if (!parsed.success) continue
    const voice = parsed.data
    const languages = [...new Set(voice.languages ?? [])]
    rows.set(voice.id, {
      id: voice.id, name: voice.name, description: voice.description?.slice(0, 1000),
      language: languages[0], languages, source: voice.source ?? undefined,
      accent: voice.accent ?? undefined, gender: voice.gender ?? undefined, age: voice.age ?? undefined, useCase: voice.use_case ?? undefined,
      previewUrl: publicVoicePreviewUrl(voice.preview_url, voice.id),
    })
  }
  return { voices: [...rows.values()], page: filters.page, pageSize: filters.pageSize,
    nextPage: filters.page < 10_000 && filters.page * filters.pageSize < total ? filters.page + 1 : null, total }
}
