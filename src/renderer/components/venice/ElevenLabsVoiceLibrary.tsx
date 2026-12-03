import { Capacitor } from '@capacitor/core'
import { Keyboard } from '@capacitor/keyboard'
import { ActionIcon, Alert, Badge, Button, Checkbox, Code, CopyButton, Group, Paper, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { IconCopy, IconPlayerPlay, IconSearch, IconStar } from '@tabler/icons-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { forkT as ft } from '@/i18n/fork'
import { fetchPublicVoicePreview, fetchVoiceLibraryLanguages, publicVoicePreviewUrl, searchFavoriteVoices, searchPublicVoices, type PublicVoice,
  type VoiceLibraryCache, type VoiceLibraryFilters, voiceUseCases } from '@shared/providers/definitions/models/venice/voice-library'

const languages = ['it', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'zh', 'hi', 'ar', 'pl', 'nl', 'uk', 'ru', 'sv', 'tr', 'id', 'vi']
const genders = [['female', 'Female'], ['male', 'Male'], ['neutral', 'Neutral']]
const sources = [['premade', 'Official presets'], ['professional', 'Professional voices'], ['library', 'Community voices']]
const suggestions = ['Narration', 'Conversation', 'Audiobooks', 'Social media', 'Advertising']
const pageSizes = ['12', '24', '48', '96']
const comboboxProps = { withinPortal: false }
const initialFilters: VoiceLibraryFilters = { primaryOnly: true }
type Page = Awaited<ReturnType<typeof searchPublicVoices>>

function VoicePreview({ id, url }: { id: string; url: string }) {
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl: string | undefined
    void fetchPublicVoicePreview(id, url, controller.signal).then(({ bytes, mimeType }) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }))
      setSrc(objectUrl)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id, url])
  if (failed) return <Text size="sm" role="status">{ft('Voice preview unavailable')}</Text>
  if (!src) return <Text size="sm" role="status">{ft('Loading voice preview…')}</Text>
  return <audio controls autoPlay preload="metadata" aria-label={ft('Voice preview')} src={src}
    onError={() => setFailed(true)} style={{ width: '100%' }} />
}

export default function ElevenLabsVoiceLibrary({ onChoose, onClose }: { onChoose: (voice: PublicVoice) => void; onClose: () => void }) {
  const { i18n } = useTranslation()
  const isSmallScreen = useIsSmallScreen()
  const locale = i18n.resolvedLanguage || 'en'
  const names = useMemo(() => new Intl.DisplayNames(locale, { type: 'language' }), [locale])
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const languageName = (code: string) => {
    const name = names.of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
  }
  const [languageCodes, setLanguageCodes] = useState(languages)
  const preferred = locale.startsWith('it') ? ['it', 'en'] : ['en', 'it']
  const languageOptions = [...preferred, ...languageCodes.filter(code => !preferred.includes(code))
    .sort((a, b) => languageName(a).localeCompare(languageName(b), locale))]
    .map(code => ({ value: code, label: languageName(code) }))
  const [tab, setTab] = useState('library')
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<VoiceLibraryFilters>(initialFilters)
  const [page, setPage] = useState<Page>()
  const [partial, setPartial] = useState<PublicVoice[]>([])
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState<string>()
  const [savedPageSize, setSavedPageSize] = useLocalStorage({ key: 'venice:elevenlabs-voice-page-size:v1', defaultValue: '12' })
  const [favorites, setFavorites] = useLocalStorage<PublicVoice[]>({ key: 'venice:elevenlabs-voice-favorites:v1', defaultValue: [] })
  const pageSize = Number(pageSizes.includes(savedPageSize) ? savedPageSize : '12')
  const cache = useRef<VoiceLibraryCache>({})
  const resultsHeading = useRef<HTMLDivElement>(null)
  const filterForm = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    void fetchVoiceLibraryLanguages(controller.signal).then(result => {
      if (!controller.signal.aborted) setLanguageCodes(result.length ? result : languages)
    }).catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (query === (filters.query ?? '')) return
    const timer = setTimeout(() => {
      setPlaying(undefined)
      setFilters(current => ({ ...current, query, page: 1 }))
    }, 350)
    return () => clearTimeout(timer)
  }, [query, filters.query])

  useEffect(() => {
    if (tab !== 'library') return
    const controller = new AbortController()
    setBusy(true)
    setFailed(false)
    setPage(undefined)
    setPartial([])
    void searchPublicVoices({ ...filters, pageSize }, controller.signal, fetch, {
      cache: cache.current,
      onPartial: setPartial,
    }).then(result => {
      if (!controller.signal.aborted) setPage(result)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [filters, tab, pageSize])

  const favoritePage = tab === 'favorites' ? searchFavoriteVoices(favorites, { ...filters, pageSize }, locale) : undefined
  const displayedPage = favoritePage ?? page
  const voices = displayedPage?.voices ?? partial
  const options = (items: string[][]) => items.map(([value, label]) => ({ value, label: ft(label) }))
  const updateFilters = (update: VoiceLibraryFilters = {}) => {
    setPlaying(undefined)
    setFilters(current => ({ ...current, ...update, query, page: 1 }))
  }
  const finishTyping = () => {
    if (!isSmallScreen) return
    const active = document.activeElement
    if (active instanceof HTMLInputElement && filterForm.current?.contains(active)) active.blur()
    if (Capacitor.isNativePlatform()) void Keyboard.hide().catch(() => {})
  }
  const movePage = (target: number) => {
    setPlaying(undefined)
    setFilters(current => ({ ...current, page: target }))
    resultsHeading.current?.scrollIntoView({ block: 'nearest' })
  }
  const toggle = (voice: PublicVoice) => {
    const removing = favorites.some(row => row.id === voice.id)
    if (removing && favoritePage && voices.length === 1 && favoritePage.page > 1) movePage(favoritePage.page - 1)
    setFavorites(rows => removing ? rows.filter(row => row.id !== voice.id) : [voice, ...rows].slice(0, 200))
  }
  const start = ((displayedPage?.page ?? filters.page ?? 1) - 1) * pageSize + 1
  const count = displayedPage?.total
  const countLabel = count === undefined
    ? ft(failed ? 'Voice search interrupted' : partial.length ? 'Counting matching voices…' : 'Searching voices…')
    : ft(count === 1 ? '{{total}} voice found' : '{{total}} voices found', { total: number.format(count) })
  const range = voices.length > 0 ? number.format(start) + '–' + number.format(start + voices.length - 1) : ''
  const scanning = busy && tab === 'library'
  return <AdaptiveModal opened onClose={onClose} size="xl" title={ft('ElevenLabs voice library')}>
    <Stack gap="md">
      <SegmentedControl value={tab} onChange={value => { setTab(value); updateFilters() }} data={[{ value: 'library', label: ft('Public voices') }, { value: 'favorites', label: ft('Favorite voices') }]} />
      <form ref={filterForm} onSubmit={event => { event.preventDefault(); updateFilters(); finishTyping() }}>
        <Stack gap="sm">
          <TextInput label={ft('Search voices')} placeholder={ft('Name, ID, style or use case')} maxLength={120}
            leftSection={<IconSearch size={16} />} value={query} onChange={event => setQuery(event.currentTarget.value)} />
          <Group gap={6}>
            {suggestions.map(key => <Button key={key} type="button" size="compact-xs"
              variant={query === ft(key) ? 'filled' : 'light'} aria-pressed={query === ft(key)}
              onClick={() => {
                const next = query === ft(key) ? '' : ft(key)
                setQuery(next)
                setPlaying(undefined)
                setFilters(current => ({ ...current, query: next, page: 1 }))
              }}>{ft(key)}</Button>)}
          </Group>
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
            <Select label={ft('Voice language')} comboboxProps={comboboxProps} clearable searchable data={languageOptions}
              placeholder={ft('All languages')} value={filters.language ?? null}
              onChange={value => {
                updateFilters({ language: value ?? undefined,
                  additionalLanguage: value && value !== filters.additionalLanguage ? filters.additionalLanguage : undefined })
                finishTyping()
              }} />
            <Select label={ft('Voice gender')} comboboxProps={comboboxProps} clearable data={options(genders)}
              placeholder={ft('All genders')} value={filters.gender ?? null}
              onChange={value => updateFilters({ gender: (value ?? undefined) as VoiceLibraryFilters['gender'] })} />
            <Select label={ft('Voice source')} comboboxProps={comboboxProps} clearable data={options(sources)}
              placeholder={ft('All sources')} value={filters.source ?? null}
              onChange={value => updateFilters({ source: (value ?? undefined) as VoiceLibraryFilters['source'] })} />
            <Select label={ft('Sort voices')} comboboxProps={comboboxProps} allowDeselect={false}
              data={options([['popular', 'Most used'], ['name', 'Name (A–Z)']])} value={filters.sort ?? 'popular'}
              onChange={value => updateFilters({ sort: value as VoiceLibraryFilters['sort'] })} />
          </SimpleGrid>
          {filters.language && <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" style={{ alignItems: 'end' }}>
            <Checkbox label={ft('Only voices with this language listed first')} checked={!!filters.primaryOnly}
              onChange={event => updateFilters({ primaryOnly: event.currentTarget.checked })} />
            <Select label={ft('Also listed in')} placeholder={ft('Any language')} comboboxProps={comboboxProps}
              data={languageOptions.filter(option => option.value !== filters.language)} clearable searchable value={filters.additionalLanguage ?? null}
              onChange={value => { updateFilters({ additionalLanguage: value ?? undefined }); finishTyping() }} />
          </SimpleGrid>}
          <Group gap="xs">
            <Button type="submit" size="xs" leftSection={<IconSearch size={16} />}>{ft('Search voices')}</Button>
            <Button type="button" size="xs" variant="default" onClick={() => {
              setQuery('')
              setFilters({ ...initialFilters })
              setPlaying(undefined)
            }}>{ft('Reset filters')}</Button>
          </Group>
        </Stack>
      </form>
      <Group ref={resultsHeading} justify="space-between" align="end" gap="xs">
        <Text fw={600} size="sm" role="status">{countLabel}{range && <Text span c="dimmed" fw={400}> · {range}</Text>}</Text>
        <Select size="xs" w={122} label={ft('Voices per page')} comboboxProps={comboboxProps} allowDeselect={false}
          data={pageSizes} value={String(pageSize)} onChange={value => {
            if (value) setSavedPageSize(value)
            updateFilters()
          }} />
      </Group>
      {tab === 'library' && failed && <Alert color="red">
        <Text size="sm">{ft('The public ElevenLabs voice library is temporarily unavailable.')}</Text>
        <Button size="compact-xs" variant="light" mt="xs" onClick={() => setFilters(current => ({ ...current }))}>{ft('Try again')}</Button>
      </Alert>}
      {!scanning && displayedPage && !voices.length && <Text size="sm">{ft(tab === 'favorites' && !favorites.length
        ? 'No favorite voices yet.' : 'No voices match these filters.')}</Text>}
      <Stack gap="xs" aria-busy={scanning && !voices.length}>
      {voices.map(voice => {
        const favorite = favorites.some(row => row.id === voice.id)
        const preview = publicVoicePreviewUrl(voice.previewUrl, voice.id)
        const [name, ...style] = voice.name.split(/\s+[-–—]\s+/)
        const useCase = voice.useCase && Object.hasOwn(voiceUseCases, voice.useCase)
          ? ft(voiceUseCases[voice.useCase][0]) : voice.useCase?.replaceAll('_', ' ')
        const age = ({ young: 'Young', middle_aged: 'Middle-aged', old: 'Older' } as Record<string, string>)[voice.age ?? '']
        const tags = new Set([voice.accent?.replaceAll('_', ' '), useCase, age && ft(age),
          ...[genders.find(([key]) => key === voice.gender)?.[1], sources.find(([key]) => key === voice.source)?.[1]]
            .flatMap(label => label ? [ft(label)] : [])])
        return <Paper key={voice.id} p="sm" withBorder radius="md">
          <Stack gap="xs">
            <Group align="start" justify="space-between" wrap="nowrap">
              <Stack gap={2} style={{ minWidth: 0 }}>
                <Text fw={600} style={{ overflowWrap: 'anywhere' }}>{name}</Text>
                {(style.length > 0 || voice.description) && <Text size="sm" c="dimmed" lineClamp={2}
                  style={{ overflowWrap: 'anywhere' }}>{style.length ? style.join(' · ') : voice.description}</Text>}
              </Stack>
              <ActionIcon variant={favorite ? 'filled' : 'light'} color={favorite ? 'yellow' : 'gray'} aria-pressed={favorite} aria-label={ft(favorite ? 'Remove from favorite voices' : 'Add to favorite voices')} onClick={() => toggle(voice)}><IconStar size={16} /></ActionIcon>
            </Group>
            <Group gap={4}>
              {voice.language && <Badge variant="light" title={ft('First listed language')}>{languageName(voice.language)}</Badge>}
              {[...tags].flatMap(tag => tag ? [<Badge key={tag} color="gray" variant="light">{tag}</Badge>] : [])}
              {voice.uses !== undefined && <Badge color="gray" variant="light">{ft('{{total}} uses', { total: number.format(voice.uses) })}</Badge>}
            </Group>
            {voice.languages.length > 1 && <details><summary>{ft('Listed languages')} ({voice.languages.length})</summary>
              <Text size="sm">{voice.languages.map(languageName).join(', ')}</Text>
            </details>}
            {voice.description && <details><summary>{ft('Voice description')}</summary>
              <Text size="sm" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{voice.description}</Text>
            </details>}
            <Code style={{ overflowWrap: 'anywhere', alignSelf: 'start' }}>{voice.id}</Code>
            <Group gap="xs">
              <Button size="xs" onClick={() => onChoose(voice)}>{ft('Use this voice')}</Button>
              <CopyButton value={voice.id}>{({ copied, copy }) => <Button size="xs" variant="default" leftSection={<IconCopy size={14} />} onClick={copy}>{ft(copied ? 'Copied' : 'Copy voice ID')}</Button>}</CopyButton>
              {preview && <Button size="xs" variant="light" leftSection={<IconPlayerPlay size={14} />}
                onClick={() => setPlaying(playing === voice.id ? undefined : voice.id)}>
                {ft(playing === voice.id ? 'Close voice preview' : 'Play voice preview')}
              </Button>}
            </Group>
            {preview && playing === voice.id && <VoicePreview id={voice.id} url={preview}/>}
          </Stack>
        </Paper>
      })}
      </Stack>
      {displayedPage && (displayedPage.page > 1 || displayedPage.nextPage) && <Group justify="space-between" gap="xs">
        <Button size="xs" variant="default" disabled={displayedPage.page === 1}
          onClick={() => movePage(displayedPage.page - 1)}>{ft('Previous page')}</Button>
        <Text size="sm">{ft('Page {{page}} of {{pages}}', {
          page: number.format(displayedPage.page), pages: number.format(Math.max(1, Math.ceil(displayedPage.total / pageSize))),
        })}</Text>
        <Button size="xs" variant="default" disabled={displayedPage.nextPage === null}
          onClick={() => { if (displayedPage.nextPage) movePage(displayedPage.nextPage) }}>{ft('Next page')}</Button>
      </Group>}
      {tab === 'library' && <Text size="xs" c="dimmed">{ft('Search and previews use the public APIMODELS catalog. Venice decides which voice IDs are available for the selected model and account.')}</Text>}
    </Stack>
  </AdaptiveModal>
}
