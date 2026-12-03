import { z } from 'zod'
import { type MediaCatalogItem, readMediaBytes } from './media'
import { mediaCategory } from './media-capabilities'

const libraryUrl = 'https://api.apimodels.app/v1/voices/catalog'
const languageCode = z.string().regex(/^[a-z]{2,3}$/)
const scanPageSize = 100
const scanConcurrency = 6
const maxPage = 10_000
export const elevenVoiceId = z.string().regex(/^[A-Za-z0-9]{20}$/)
export const voiceLibraryFilters = z.object({
  query: z.string().trim().max(120).optional(),
  language: languageCode.optional().describe('Language code listed for the voice, for example it.'),
  primaryOnly: z.boolean().optional().describe('When true, require language to be the first language listed in the catalog.'),
  additionalLanguage: languageCode.optional().describe('Require this second language to also be listed.'),
  gender: z.enum(['female', 'male', 'neutral']).optional(),
  source: z.enum(['premade', 'professional', 'library']).optional(),
  sort: z.enum(['popular', 'name']).default('popular'),
  page: z.number().int().min(1).max(maxPage).default(1),
  pageSize: z.number().int().min(1).max(100).default(12),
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
  uses?: number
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
    // Accept only unsigned public previews associated with this exact voice.
    if (url.username || url.password || url.search || url.hash) return undefined
    if (url.origin === 'https://r2.apimodels.app' && url.pathname === `/voices/previews/elevenlabs/${voiceId}.mp3`) return url.href
    if (url.origin !== 'https://storage.googleapis.com') return undefined
    if (!/^\/eleven-public-(?:prod|staging)\/[A-Za-z0-9/_-]+\.mp3$/.test(url.pathname) || !url.pathname.includes(`/voices/${voiceId}/`)) return undefined
    return url.href
  } catch { return undefined }
}

export async function fetchPublicVoicePreview(voiceId: string, previewUrl: string, signal?: AbortSignal, request = fetch) {
  const url = publicVoicePreviewUrl(previewUrl, voiceId)
  if (!url) throw new Error('Provide the exact public preview URL for this voice from search')
  const timeout = AbortSignal.timeout(10_000)
  const response = await request(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('The public voice preview is temporarily unavailable')
  }
  const bytes = await readMediaBytes(response, 2 * 1024 * 1024)
  // Some public MP3s are served as text/plain and some .mp3 URLs contain WAV.
  const header = new TextDecoder().decode(bytes.subarray(0, 12))
  const wav = bytes.length > 12 && header.startsWith('RIFF') && header.slice(8, 12) === 'WAVE'
  const mp3 = bytes.length > 10 && (header.startsWith('ID3') ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x18) !== 0x08 && (bytes[1] & 0x06) !== 0))
  if (!wav && !mp3) throw new Error('Unsupported public voice preview format')
  return { bytes, mimeType: wav ? 'audio/wav' : 'audio/mpeg' }
}

const entry = z.object({
  id: elevenVoiceId,
  name: z.string().trim().min(1).max(160),
  description: z.string().nullish(), languages: z.array(z.string()).max(100).nullish(),
  source: z.string().max(32).nullish(),
  accent: z.string().max(80).nullish(), age: z.string().max(32).nullish(), gender: z.string().max(32).nullish(),
  use_case: z.string().max(64).nullish(), preview_url: z.string().nullish(), uses: z.number().int().nonnegative().nullish(),
})
const responseSchema = z.object({ data: z.object({
  items: z.array(z.unknown()).max(scanPageSize), total: z.number().int().nonnegative(),
  page_size: z.number().int().min(1).max(scanPageSize).optional(),
}) })
const manifestSchema = z.object({ data: z.object({ providers: z.object({
  elevenlabs: z.object({ by_language: z.record(z.string(), z.number().nonnegative()) }),
}) }) })

export const voiceUseCases: Record<string, readonly [string, string]> = {
  narrative_story: ['Narration', 'Narrazione'],
  conversational: ['Conversation', 'Conversazione'],
  social_media: ['Social media', 'Social media'],
  characters_animation: ['Characters', 'Personaggi'],
  advertisement: ['Advertising', 'Pubblicità'],
  advertising: ['Advertising', 'Pubblicità'],
  informative_educational: ['Education', 'Formazione'],
  entertainment_tv: ['Entertainment', 'Intrattenimento'],
}

// Keep search aliases and the fallback in step with Atlante Voci.
const searchTerms: Record<string, string> = {
  narrazione: 'narration', narratore: 'narrator', narratrice: 'narrator',
  conversazione: 'conversational', conversazionale: 'conversational',
  audiolibro: 'audiobook', audiolibri: 'audiobook', pubblicita: 'advertisement',
  personaggi: 'characters', animazione: 'animation', formazione: 'educational',
  documentario: 'documentary', meditazione: 'meditation', caldo: 'warm', calda: 'warm',
  calmo: 'calm', calma: 'calm', profondo: 'deep', profonda: 'deep',
  energico: 'energetic', energica: 'energetic', naturale: 'natural',
  italiano: 'italian', italiana: 'italian', femminile: 'female', maschile: 'male',
  conversation: 'conversational', audiobooks: 'audiobook', advertising: 'advertisement',
  narracion: 'narration', publicidade: 'advertisement', publicidad: 'advertisement', publicite: 'advertisement',
  calido: 'warm', calida: 'warm', chaleureux: 'warm', herzliche: 'warm',
  horbuch: 'audiobook', horbucher: 'audiobook',
}
const stopWords = new Set(['voce', 'voci', 'per', 'con', 'come', 'una', 'the', 'voice', 'voices'])
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')

function translateQuery(value: string) {
  return value.replace(/\p{L}+/gu, word => {
    const key = normalize(word)
    return Object.hasOwn(searchTerms, key) ? searchTerms[key] : word
  })
}

function searchWords(value: string) {
  return (normalize(translateQuery(value)).match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(word => word.length > 2 && !stopWords.has(word))
}

function matchesWords(voice: PublicVoice, words: string[]) {
  const labels = voice.useCase && Object.hasOwn(voiceUseCases, voice.useCase) ? voiceUseCases[voice.useCase] : []
  const text = normalize([voice.id, voice.name, voice.description, voice.accent, voice.gender, voice.useCase, ...labels].join(' '))
  return words.every(word => text.includes(word))
}

function matchesLanguages(voice: PublicVoice, filters: VoiceLibraryFilters) {
  return (!filters.language || (filters.primaryOnly ? voice.language === filters.language : voice.languages.includes(filters.language))) &&
    (!filters.additionalLanguage || voice.languages.includes(filters.additionalLanguage))
}

function voicePage(voices: PublicVoice[], page: number, pageSize: number, total: number) {
  return { voices, page, pageSize, nextPage: page < maxPage && page * pageSize < total ? page + 1 : null, total }
}

function paginate(voices: PublicVoice[], page: number, pageSize: number) {
  return voicePage(voices.slice((page - 1) * pageSize, page * pageSize), page, pageSize, voices.length)
}

export function searchFavoriteVoices(favorites: PublicVoice[], input: VoiceLibraryFilters, locale: string) {
  const filters = voiceLibraryFilters.parse(input)
  const words = searchWords(filters.query ?? '')
  const results = favorites.filter(voice => matchesLanguages(voice, filters) &&
    (!filters.gender || voice.gender === filters.gender) && (!filters.source || voice.source === filters.source) &&
    matchesWords(voice, words))
  results.sort((a, b) => filters.sort === 'name' ? a.name.localeCompare(b.name, locale) : (b.uses ?? 0) - (a.uses ?? 0))
  return paginate(results, filters.page, filters.pageSize)
}

async function fetchCatalog(url: URL, signal: AbortSignal | undefined, request: typeof fetch) {
  const timeout = AbortSignal.timeout(10_000)
  const response = await request(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw new Error('The public ElevenLabs voice library is temporarily unavailable.')
  return response.json()
}

export async function fetchVoiceLibraryLanguages(signal?: AbortSignal, request = fetch) {
  const result = manifestSchema.parse(await fetchCatalog(new URL(libraryUrl + '/manifest'), signal, request))
  return Object.keys(result.data.providers.elevenlabs.by_language).filter(code => languageCode.safeParse(code).success)
}

async function fetchPage(filters: VoiceLibraryFilters, query: string, page: number, pageSize: number, signal: AbortSignal | undefined, request: typeof fetch) {
  const url = new URL(libraryUrl)
  const values = { provider: 'elevenlabs', sort: filters.sort, page: String(page), page_size: String(pageSize),
    q: query, language: filters.language, gender: filters.gender, source: filters.source }
  for (const [key, value] of Object.entries(values)) if (value) url.searchParams.set(key, value)
  const { data: { items, total, page_size } } = responseSchema.parse(await fetchCatalog(url, signal, request))
  const rows = new Map<string, PublicVoice>()
  for (const raw of items) {
    const parsed = entry.safeParse(raw)
    if (!parsed.success) continue
    const voice = parsed.data
    const languages = [...new Set((voice.languages ?? []).filter(code => languageCode.safeParse(code).success))]
    rows.set(voice.id, {
      id: voice.id, name: voice.name, description: voice.description?.trim().slice(0, 16_000),
      language: languageCode.safeParse(voice.languages?.[0]).data, languages, source: voice.source ?? undefined,
      accent: voice.accent ?? undefined, gender: voice.gender ?? undefined, age: voice.age ?? undefined, useCase: voice.use_case ?? undefined,
      previewUrl: publicVoicePreviewUrl(voice.preview_url, voice.id), uses: voice.uses ?? undefined,
    })
  }
  return { voices: [...rows.values()], total, pageSize: page_size ?? pageSize }
}

export interface VoiceLibraryCache {
  filtered?: { key: string; voices: PublicVoice[]; expiresAt: number }
}

export async function searchPublicVoices(
  input: VoiceLibraryFilters,
  signal?: AbortSignal,
  request = fetch,
  options?: { cache?: VoiceLibraryCache; onPartial?: (voices: PublicVoice[]) => void }
) {
  const { page, pageSize, ...filters } = voiceLibraryFilters.parse(input)
  const query = translateQuery(filters.query ?? '')
  const key = JSON.stringify(filters)
  const cached = options?.cache?.filtered
  signal?.throwIfAborted()
  if (cached?.key === key && cached.expiresAt > Date.now()) return paginate(cached.voices, page, pageSize)

  const scan = (filters.language && filters.primaryOnly) || filters.additionalLanguage
  let first = await fetchPage(filters, query, scan ? 1 : page, scan ? scanPageSize : pageSize, signal, request)
  const [firstWord, ...remainingWords] = searchWords(filters.query ?? '')
  const fallback = first.total === 0 && firstWord && firstWord !== normalize(query)
  if (!scan && !fallback) return voicePage(first.voices, page, pageSize, first.total)
  const remoteQuery = fallback ? firstWord : query
  if (fallback) first = await fetchPage(filters, remoteQuery, 1, scanPageSize, signal, request)

  const matches = new Map<string, PublicVoice>()
  const collect = (voices: PublicVoice[]) => {
    for (const voice of voices) {
      if (!matches.has(voice.id) && matchesLanguages(voice, filters) && (!fallback || matchesWords(voice, remainingWords))) {
        matches.set(voice.id, voice)
      }
    }
  }
  collect(first.voices)
  const pages = Math.ceil(first.total / first.pageSize)
  if (pages > maxPage) throw new Error('The public voice catalog returned too many pages.')
  let showedPage = false
  for (let start = 2; start <= pages; start += scanConcurrency) {
    signal?.throwIfAborted()
    if (!showedPage && matches.size >= page * pageSize && options?.onPartial) {
      options.onPartial(paginate([...matches.values()], page, pageSize).voices)
      showedPage = true
    }
    const batch = await Promise.all(Array.from({ length: Math.min(scanConcurrency, pages - start + 1) },
      (_, offset) => fetchPage(filters, remoteQuery, start + offset, scanPageSize, signal, request)))
    for (const result of batch) collect(result.voices)
  }
  signal?.throwIfAborted()
  const voices = [...matches.values()]
  if (options?.cache) options.cache.filtered = { key, voices, expiresAt: Date.now() + 5 * 60_000 }
  return paginate(voices, page, pageSize)
}
