import { Box, Button, Flex, Group } from '@mantine/core'
import type { ImageGeneration } from '@shared/types'
import { IconHistory } from '@tabler/icons-react'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { HistoryScrollArea } from '@/components/common/CreationHistory'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { forkT as ft } from '@/i18n/fork'
import { useTemporaryMCPFilter } from '@/packages/local-mcp/useTemporaryFilter'
import { imageToolOperation, isImageToolRecord } from '@/packages/venice/image-tool-record'
import { installedVaultFor } from '@/packages/vault/runtime'
import { lockedImageRecord } from '@/packages/vault/image-records'
import platform from '@/platform'
import { HistoryPanel } from '@/routes/image-creator/-components/HistoryPanel'
import { deleteRecord, useImageGenerationHistory } from '@/stores/imageGenerationStore'
import { add as toast } from '@/stores/toastActions'
import { VeniceImageTools } from './VeniceImageTools'
import { StudioImagePreview } from './StudioImagePreview'

const noSubscribe = () => () => {}
const zero = () => 0

export function StudioImageHistory() {
  const { t } = useTranslation()
  const mobile = useIsSmallScreen()
  const [opened, setOpened] = useState(false)
  const [preview, setPreview] = useState<ImageGeneration | null>(null)
  const [hiddenResultId, setHiddenResultId] = useState<string>()
  const vault = installedVaultFor(platform)
  const revision = useSyncExternalStore(vault?.keys.subscribe ?? noSubscribe, vault?.keys.snapshot ?? zero, zero)
  const visibleMCP = useTemporaryMCPFilter()
  const { data, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useImageGenerationHistory()
  const records = useMemo(() => data?.pages.flatMap((page) => page.items)
    .filter((record) => isImageToolRecord(record) && visibleMCP(record.source?.sessionId))
    .map((record) => record.protection && !vault?.keys.isUnlocked(record.protection) ? lockedImageRecord(record) : record) ?? [],
  [data, revision, vault, visibleMCP])

  return (
    <Flex className="h-full min-h-0 overflow-hidden">
      <Box flex={1} mih={0} miw={0} className="flex flex-col">
        <Group justify="end" p="xs">
          <Button variant="light" leftSection={<IconHistory size={17} />} aria-expanded={opened}
            onClick={() => setOpened((value) => !value)}>{t('History')}</Button>
        </Group>
        <HistoryScrollArea>
          <Box maw={1000} mx="auto" p={{ base: 'xs', sm: 'md' }}>
            <VeniceImageTools hiddenResultId={hiddenResultId} />
          </Box>
        </HistoryScrollArea>
      </Box>
      <HistoryPanel
        show={opened}
        isMobile={mobile}
        onClose={() => setOpened(false)}
        historyCache={records}
        historyLoading={isLoading}
        currentRecordId={preview?.id ?? null}
        getModelDisplayName={(record) => {
          const operation = imageToolOperation(record)
          return ft(operation === 'upscale' ? 'Upscale image' : operation === 'background-remove' ? 'Remove background' : 'Image tools')
        }}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={() => { if (!isFetchingNextPage) void fetchNextPage() }}
        onItemClick={(record) => {
          if (mobile) setOpened(false)
          setPreview(record.protection ? lockedImageRecord(record) : record)
        }}
        onDelete={(id) => void deleteRecord(id).then(() => setHiddenResultId(id), () => toast(ft('Unable to delete creation')))}
        onProtectionChange={setHiddenResultId}
      />
      {preview && <StudioImagePreview record={preview} stored onClose={() => setPreview(null)} />}
    </Flex>
  )
}
