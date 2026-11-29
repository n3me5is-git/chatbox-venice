import NiceModal, { useModal } from '@ebay/nice-modal-react'
import { Alert, Button, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconBooks, IconUpload } from '@tabler/icons-react'
import { type DragEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { usePrivacyDismiss } from '@/components/security/usePrivacyDismiss'
import { forkT as ft } from '@/i18n/fork'
import { matchesFileAccept } from '@shared/file-extensions'
import platform from '@/platform'

type UploadSourceOptions = {
  device: () => void
  accept?: string
  multiple?: boolean
  onLocal: (files: File[]) => void
  onDeviceFiles: (files: File[]) => void
}

const hasFiles = (data: DataTransfer) => data.types.includes('Files') || data.files.length > 0

const UploadSource = NiceModal.create(({ device, accept, multiple, onLocal, onDeviceFiles }: UploadSourceOptions) => {
  useTranslation()
  const modal = useModal()
  usePrivacyDismiss(modal, undefined)
  const desktop = platform.type === 'desktop'
  const [over, setOver] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!desktop || !modal.visible) {
      setOver(false)
      setError('')
      return
    }
    // A file dropped outside the box must not navigate the desktop WebView.
    const preventNavigation = (event: globalThis.DragEvent) => {
      if (event.dataTransfer && hasFiles(event.dataTransfer)) event.preventDefault()
    }
    window.addEventListener('dragover', preventNavigation)
    window.addEventListener('drop', preventNavigation)
    return () => {
      window.removeEventListener('dragover', preventNavigation)
      window.removeEventListener('drop', preventNavigation)
    }
  }, [desktop, modal.visible])

  const close = () => { modal.resolve(); modal.hide() }
  const chooseDevice = () => { device(); close() }
  const chooseLibrary = async () => {
    close()
    const { pickLocalMedia } = await import('./LocalMediaPicker')
    const files = await pickLocalMedia({ accept, multiple })
    if (files.length) onLocal(files)
  }
  const activate = (event: DragEvent<HTMLButtonElement>) => {
    if (!hasFiles(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setOver(true)
  }
  const drop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    setOver(false)
    const { files, items } = event.dataTransfer
    const dropped = Array.from(files)
    if (Array.from(items ?? []).some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
      setError('Drop files individually. Folders are not accepted here.')
    } else if (!multiple && dropped.length > 1) {
      setError('Drop one file at a time for this field.')
    } else if (!dropped.length || dropped.some(file => !matchesFileAccept(file, accept))) {
      setError('Choose files in a format supported by this field.')
    } else {
      onDeviceFiles(dropped)
      close()
    }
  }
  return <AdaptiveModal opened={modal.visible} onClose={close} title={ft('Upload content')}>
    <Stack>
      {desktop ? <UnstyledButton p="lg" w="100%" onClick={chooseDevice} onDragEnter={activate} onDragOver={activate}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false)
        }}
        onDrop={drop}
        style={{ border: '2px dashed ' + (over ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'),
          borderRadius: 'var(--mantine-radius-md)', background: over ? 'var(--mantine-primary-color-light)' : undefined }}>
        <Stack align="center" gap={4} style={{ pointerEvents: 'none' }}>
          <IconUpload size={24} aria-hidden />
          <Text fw={600}>{ft('From this device')}</Text>
          <Text size="sm" c="dimmed" ta="center">{ft(multiple ? 'Drop files here or click to browse' : 'Drop a file here or click to browse')}</Text>
        </Stack>
      </UnstyledButton> : <Button onClick={chooseDevice}>{ft('From this device')}</Button>}
      {error && <Alert color="red" role="alert">{ft(error)}</Alert>}
      <Button variant="default" leftSection={<IconBooks size={16} />} onClick={() => void chooseLibrary()}>{ft('From local library')}</Button>
    </Stack>
  </AdaptiveModal>
})

export function chooseUploadSource(input: UploadSourceOptions) {
  void NiceModal.show(UploadSource, input)
}
