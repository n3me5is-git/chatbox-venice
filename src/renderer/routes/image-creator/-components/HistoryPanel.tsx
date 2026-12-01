import { Box, Button, Flex, SegmentedControl, Skeleton, Stack, Text } from '@mantine/core'
import type { ImageGeneration } from '@shared/types'
import { IconClock } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Virtuoso } from 'react-virtuoso'
import { CreationHistory } from '@/components/common/CreationHistory'
import { forkT as ft } from '@/i18n/fork'
import { HistoryItem } from './HistoryItem'

interface HistoryListFooterContext {
  hasNextPage: boolean
  isFetchingNextPage: boolean
  loadMoreText: string
  onLoadMore: () => void
}

function HistoryListFooter({ context }: { context: HistoryListFooterContext }) {
  if (!context.hasNextPage) return null
  return (
    <Box p="xs">
      <Button variant="subtle" size="xs" color="gray" onClick={context.onLoadMore} loading={context.isFetchingNextPage} fullWidth>
        {context.loadMoreText}
      </Button>
    </Box>
  )
}

export interface HistoryListContentProps {
  historyCache: ImageGeneration[]
  historyLoading: boolean
  currentRecordId: string | null
  getModelDisplayName: (record: ImageGeneration) => string
  hasNextPage: boolean
  isFetchingNextPage: boolean
  isMobile?: boolean
  onItemClick: (record: ImageGeneration) => void
  onLoadMore: () => void
  onDelete: (id: string) => void
  onProtectionChange?: (id: string) => void
}

export function HistoryListContent({
  historyCache, historyLoading, currentRecordId, getModelDisplayName, hasNextPage, isFetchingNextPage,
  isMobile, onItemClick, onLoadMore, onDelete, onProtectionChange,
}: HistoryListContentProps) {
  const { t } = useTranslation()
  const [section, setSection] = useState('public')
  const visible = historyCache.filter((record) => section === 'protected' ? !!record.protection : !record.protection)
  const paging = { hasNextPage, isFetchingNextPage, loadMoreText: t('Load More'), onLoadMore }

  return (
    <Box className="flex min-h-0 flex-1 flex-col">
      <SegmentedControl aria-label={ft('Image history protection')} size="xs" mx="xs" mb="xs" value={section}
        onChange={setSection} data={[{ value: 'public', label: ft('Public') }, { value: 'protected', label: ft('Protected') }]} />
      {historyLoading && !historyCache.length && (
        <Stack gap="xs" px="xs">
          {[1, 2, 3].map((id) => <Skeleton key={id} h={82} radius="md" />)}
        </Stack>
      )}
      {!visible.length && !historyLoading && !hasNextPage && (
        <Flex direction="column" align="center" py="xl" gap="sm" c="dimmed">
          <IconClock size={24} />
          <Text size="xs" ta="center">{t('No history yet')}</Text>
        </Flex>
      )}
      {visible.length > 0 ? (
        <Virtuoso<ImageGeneration, HistoryListFooterContext>
          key={section}
          style={{ flex: 1, minHeight: 0, touchAction: 'pan-y', overscrollBehavior: 'contain' }}
          data={visible}
          computeItemKey={(_index, record) => record.id}
          defaultItemHeight={90}
          context={paging}
          itemContent={(_index, record) => (
            <Box px="xs" py={4}>
              <HistoryItem
                record={record}
                isActive={currentRecordId === record.id}
                isMobile={isMobile}
                modelDisplayName={getModelDisplayName(record)}
                onClick={() => onItemClick(record)}
                onDelete={onDelete}
                onProtectionChange={onProtectionChange}
              />
            </Box>
          )}
          endReached={() => { if (hasNextPage && !isFetchingNextPage) onLoadMore() }}
          components={{ Footer: HistoryListFooter }}
        />
      ) : <HistoryListFooter context={paging} />}
    </Box>
  )
}

export function HistoryPanel({
  show,
  onNewCreation,
  onClose,
  ...props
}: HistoryListContentProps & { show: boolean; onNewCreation?: () => void; onClose: () => void }) {
  return (
    <CreationHistory opened={show} mobile={props.isMobile} onClose={onClose} onNew={onNewCreation}>
      <HistoryListContent {...props} />
    </CreationHistory>
  )
}
