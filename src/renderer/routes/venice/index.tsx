import { useTranslation } from 'react-i18next'
import { forkT as ft } from '@/i18n/fork'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { Box, ScrollArea, SegmentedControl, Stack } from '@mantine/core'
import Page from '@/components/layout/Page'
import { VeniceStudio } from '@/components/venice/VeniceStudio'
import { VeniceBalance } from '@/components/venice/VeniceBalance'
import { veniceMediaService } from '@/packages/venice/service'
import { useProviderSettings } from '@/stores/settingsStore'
import { navigateToSettings } from '@/modals/settings-navigation'
import { ImageCreatorPage } from '@/routes/image-creator/index'
import { StudioImageHistory } from '@/components/venice/StudioImageHistory'
import type { MediaKind } from '@shared/providers/definitions/models/venice/media'
export const Route = createFileRoute('/venice/')({ component: StudioRoute })
function StudioRoute() {
  useTranslation()
  const { providerSettings } = useProviderSettings('venice')
  const [pane, setPane] = useState('image')
  return <Page title="Venice Studio"><Stack gap="sm" p="sm" mih={0} h="100%"><VeniceBalance /><ScrollArea type="auto" scrollbars="x" style={{flexShrink:0}}><SegmentedControl aria-label={ft("Venice creation type")} value={pane} onChange={setPane} data={[{ value: 'image', label: ft("Images") }, { value: 'image-tools', label: ft("Image tools") }, { value: 'speech', label: ft("Voice") }, { value: 'transcription', label: ft("Transcribe") }, { value: 'video', label: 'Video' }, { value: 'music', label: ft("Music") }, { value: 'sound-effects', label: ft("Sound effects") }, { value: 'voice-conversion', label: ft("Voice conversion") }]} /></ScrollArea>
    <Box flex={1} mih={0} miw={0}>{pane === 'image-tools' ? <StudioImageHistory /> : pane === 'image' ? <ImageCreatorPage onlyVenice embedded /> : <VeniceStudio key={pane} hideTabs initialKind={pane as MediaKind} service={veniceMediaService} options={providerSettings?.venice || {}} openSettings={() => navigateToSettings('/provider/venice')} />}</Box>
  </Stack></Page>
}
