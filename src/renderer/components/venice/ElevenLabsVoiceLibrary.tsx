import { ActionIcon, Alert, Badge, Button, Code, CopyButton, Group, Paper, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { IconCopy, IconPlayerPlay, IconSearch, IconStar } from '@tabler/icons-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { forkT as ft } from '@/i18n/fork'
import { publicVoicePreviewUrl, searchPublicVoices, type PublicVoice, type VoiceLibraryFilters } from '@shared/providers/definitions/models/venice/voice-library'

const languages = ['it', 'en', 'es', 'fr', 'de', 'pt', 'ja', 'ko', 'zh', 'hi', 'ar', 'pl', 'nl', 'uk', 'ru', 'sv', 'tr', 'id', 'vi']
const genders = [['female', 'Female'], ['male', 'Male'], ['neutral', 'Neutral']]
const sources = [['premade', 'Official presets'], ['professional', 'Professional voices'], ['library', 'Community voices']]
const cases = [['narrative_story', 'Narration'], ['conversational', 'Conversation'], ['characters_animation', 'Characters and animation'],
  ['advertisement', 'Advertising'], ['informative_educational', 'Education'], ['social_media', 'Social media'], ['entertainment_tv', 'Entertainment']]
type Page = Awaited<ReturnType<typeof searchPublicVoices>>

export default function ElevenLabsVoiceLibrary({ onChoose, onClose }: { onChoose: (voice: PublicVoice) => void; onClose: () => void }) {
  const { i18n } = useTranslation()
  const names = useMemo(() => new Intl.DisplayNames(i18n.resolvedLanguage || 'en', { type: 'language' }), [i18n.resolvedLanguage])
  const languageName = (code: string) => { try { return names.of(code) ?? code } catch { return code } }
  const [tab, setTab] = useState('library')
  const [draft, setDraft] = useState<VoiceLibraryFilters>({})
  const [filters, setFilters] = useState<VoiceLibraryFilters>({})
  const [page, setPage] = useState<Page>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState<string>()
  const [favorites, setFavorites] = useLocalStorage<PublicVoice[]>({ key: 'venice:elevenlabs-voice-favorites:v1', defaultValue: [] })
  useEffect(() => {
    if (tab !== 'library') return
    const controller = new AbortController()
    setBusy(true)
    setFailed(false)
    setPage(undefined)
    void searchPublicVoices(filters, controller.signal).then(result => {
      if (!controller.signal.aborted) setPage(result)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [filters, tab])

  const voices = tab === 'favorites' ? favorites : page?.voices ?? []
  const options = (items: string[][]) => items.map(([value, label]) => ({ value, label: ft(label) }))
  const toggle = (voice: PublicVoice) => setFavorites(rows => rows.some(row => row.id === voice.id)
    ? rows.filter(row => row.id !== voice.id) : [voice, ...rows].slice(0, 200))
  return <AdaptiveModal opened onClose={onClose} size="xl" title={ft('ElevenLabs voice library')}>
    <Stack gap="md">
      <SegmentedControl value={tab} onChange={value => { setTab(value); setPlaying(undefined) }} data={[{ value: 'library', label: ft('Public voices') }, { value: 'favorites', label: ft('Favorite voices') }]} />
      {tab === 'library' && <form onSubmit={event => { event.preventDefault(); setPlaying(undefined); setFilters({ ...draft, page: 1 }) }}>
        <Stack gap="sm">
          <TextInput label={ft('Search voices')} placeholder={ft('Name, style or voice description')} maxLength={120} value={draft.query ?? ''} onChange={event => setDraft({ ...draft, query: event.currentTarget.value })} />
          <SimpleGrid cols={{ base: 1, xs: 2, sm: 3 }}>
            <Select label={ft('Language')} comboboxProps={{ withinPortal: false }} clearable searchable data={languages.map(code => ({ value: code, label: languageName(code) }))} value={draft.language ?? null} onChange={value => setDraft({ ...draft, language: value ?? undefined })} />
            <Select label={ft('Voice gender')} comboboxProps={{ withinPortal: false }} clearable data={options(genders)} value={draft.gender ?? null} onChange={value => setDraft({ ...draft, gender: (value ?? undefined) as VoiceLibraryFilters['gender'] })} />
            <Select label={ft('Voice source')} comboboxProps={{ withinPortal: false }} clearable data={options(sources)} value={draft.source ?? null} onChange={value => setDraft({ ...draft, source: (value ?? undefined) as VoiceLibraryFilters['source'] })} />
            <Select label={ft('Sort voices')} comboboxProps={{ withinPortal: false }} allowDeselect={false} data={options([['popular', 'Most used'], ['name', 'Name (A–Z)']])} value={draft.sort ?? 'popular'} onChange={value => setDraft({ ...draft, sort: value as VoiceLibraryFilters['sort'] })} />
          </SimpleGrid>
          <Group><Button type="submit" loading={busy} leftSection={<IconSearch size={16} />}>{ft('Search voices')}</Button>
            <Button type="button" variant="default" onClick={() => { setDraft({}); setFilters({}); setPlaying(undefined) }}>{ft('Reset filters')}</Button></Group>
        </Stack>
      </form>}
      <Text size="sm" c="dimmed">{ft('Search and previews use the public APIMODELS catalog. Venice decides which voice IDs are available for the selected model and account.')}</Text>
      {tab === 'library' && failed && <Alert color="red">{ft('The public ElevenLabs voice library is temporarily unavailable.')}</Alert>}
      {tab === 'favorites' && !voices.length && <Text>{ft('No favorite voices yet.')}</Text>}
      {tab === 'library' && !busy && page && !voices.length && <Text>{ft('No voices match these filters.')}</Text>}
      {voices.map(voice => {
        const favorite = favorites.some(row => row.id === voice.id)
        const preview = publicVoicePreviewUrl(voice.previewUrl, voice.id)
        const tags = new Set([voice.language ? languageName(voice.language) : undefined, voice.accent,
          genders.find(([key]) => key === voice.gender)?.[1], cases.find(([key]) => key === voice.useCase)?.[1],
          sources.find(([key]) => key === voice.source)?.[1]])
        return <Paper key={voice.id} p="sm" withBorder radius="md">
          <Stack gap="xs">
            <Group align="start" justify="space-between" wrap="nowrap">
              <Text fw={600} style={{ overflowWrap: 'anywhere' }}>{voice.name}</Text>
              <ActionIcon variant={favorite ? 'filled' : 'light'} color={favorite ? 'yellow' : 'gray'} aria-pressed={favorite} aria-label={ft(favorite ? 'Remove from favorite voices' : 'Add to favorite voices')} onClick={() => toggle(voice)}><IconStar size={16} /></ActionIcon>
            </Group>
            <Group gap={4}>{[...tags].flatMap(tag => tag ? [<Badge key={tag} variant="light">{ft(tag)}</Badge>] : [])}</Group>
            {voice.description && <details><summary>{ft('Voice description')}</summary><Text size="sm">{voice.description}</Text></details>}
            <Code style={{ overflowWrap: 'anywhere', alignSelf: 'start' }}>{voice.id}</Code>
            <Group gap="xs">
              <Button size="xs" onClick={() => onChoose(voice)}>{ft('Use this voice')}</Button>
              <CopyButton value={voice.id}>{({ copied, copy }) => <Button size="xs" variant="default" leftSection={<IconCopy size={14} />} onClick={copy}>{ft(copied ? 'Copied' : 'Copy voice ID')}</Button>}</CopyButton>
              {preview && <Button size="xs" variant="light" leftSection={<IconPlayerPlay size={14} />} onClick={() => setPlaying(voice.id)}>{ft('Play voice preview')}</Button>}
            </Group>
            {preview && playing === voice.id && <audio controls autoPlay preload="none" aria-label={ft('Voice preview')} src={preview} style={{ width: '100%' }} />}
          </Stack>
        </Paper>
      })}
      {tab === 'library' && page && <Group justify="space-between" gap="xs">
        <Button size="xs" variant="default" disabled={page.page === 1} onClick={() => { setPlaying(undefined); setFilters({ ...filters, page: page.page - 1 }) }}>{ft('Previous page')}</Button>
        <Text size="sm">{ft('Page {{page}}', { page: page.page })}</Text>
        <Button size="xs" variant="default" disabled={page.nextPage === null} onClick={() => { if (page.nextPage) { setPlaying(undefined); setFilters({ ...filters, page: page.nextPage }) } }}>{ft('Next page')}</Button>
      </Group>}
    </Stack>
  </AdaptiveModal>
}
