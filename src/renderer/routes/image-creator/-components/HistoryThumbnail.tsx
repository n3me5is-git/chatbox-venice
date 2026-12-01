import { Box } from '@mantine/core'
import { IconLock, IconPhoto, IconPhotoOff } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import type { ImageGeneration } from '@shared/types'
import { currentBlobStorage } from '@/adapters/CurrentBlobStorage'
import { createImageThumbnail } from '@/packages/image-thumbnail'
import { blobToDataUrl, isDirectImageSource } from './constants'

// Older records may only have full images. Decode visible entries one at a time
// and cache only the small preview, never the base64 originals.
let thumbnailQueue: Promise<unknown> = Promise.resolve()

async function loadThumbnail(key: string, thumbnail: string | undefined, signal: AbortSignal) {
  if (thumbnail) {
    if (isDirectImageSource(thumbnail)) return thumbnail
    const saved = await currentBlobStorage.get(thumbnail).catch(() => null)
    if (saved) return blobToDataUrl(saved)
  }
  if (isDirectImageSource(key) && !key.startsWith('data:')) return key
  const next = thumbnailQueue.then(async () => {
    signal.throwIfAborted()
    const original = isDirectImageSource(key) ? key : await currentBlobStorage.get(key)
    signal.throwIfAborted()
    return original ? createImageThumbnail(original, signal) : null
  })
  thumbnailQueue = next.catch(() => null)
  return next
}

export function HistoryThumbnail({ record }: { record: ImageGeneration }) {
  const image = record.protection ? undefined : record.generatedImages[0]
  const storedThumbnail = image ? record.generatedImageThumbnails?.[0] : undefined
  const thumbnail = storedThumbnail !== image ? storedThumbnail : undefined
  const { data: url, isError } = useQuery({
    queryKey: ['creation-history-thumbnail', image, thumbnail],
    queryFn: ({ signal }) => image ? loadThumbnail(image, thumbnail, signal) : null,
    enabled: !!image,
    gcTime: 30_000,
    staleTime: Infinity,
    retry: false,
  })
  const Icon = record.protection ? IconLock : isError || url === null ? IconPhotoOff : IconPhoto
  return (
    <Box className="relative grid h-[64px] w-[64px] shrink-0 place-items-center overflow-hidden rounded-md bg-chatbox-background-secondary">
      {url
        ? <img src={url} alt="" draggable={false} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-contain" />
        : <Icon size={20} className="opacity-50" aria-hidden="true" />}
    </Box>
  )
}
