import { Alert, Stack, Text } from '@mantine/core'
import type { ImageGeneration } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { ImageInStorage } from '@/components/Image'
import { ProtectedPreviewGate } from '@/components/security/ProtectedPreviewGate'
import { forkT as ft } from '@/i18n/fork'
import { getImageGenerationQueries } from '@/stores/imageGenerationActions'

export function StudioImagePreview({
  record,
  onClose,
  stored,
}: {
  record: ImageGeneration
  onClose: () => void
  stored?: boolean
}) {
  useTranslation()
  return (
    <AdaptiveModal opened onClose={onClose} title={ft('Image processing result')} size="xl">
      <ProtectedPreviewGate scope={record.protection}>
        {stored ? <StoredToolImage record={record} /> : <ToolImage record={record} />}
      </ProtectedPreviewGate>
    </AdaptiveModal>
  )
}

function StoredToolImage({ record }: { record: ImageGeneration }) {
  const { data, isLoading } = useQuery({ ...getImageGenerationQueries().recordOptions(record.id), refetchOnMount: 'always' })
  return <ToolImage record={data ?? record} loading={isLoading} />
}

function ToolImage({ record, loading }: { record: ImageGeneration; loading?: boolean }) {
  return (
    <Stack gap="sm" align="center">
      <Text fw={500}>{record.prompt}</Text>
      {record.generatedImages[0] && <ImageInStorage storageKey={record.generatedImages[0]} className="max-h-[65dvh] object-contain" />}
      {record.error && <Alert color="red" title={ft('Something went wrong')}>{record.error}</Alert>}
      {!record.generatedImages.length && !record.error && (
        <Text c="dimmed" size="sm">{ft(loading || record.status === 'generating' ? 'Processing' : 'No image available')}</Text>
      )}
    </Stack>
  )
}
