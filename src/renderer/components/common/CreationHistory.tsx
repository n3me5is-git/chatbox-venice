import { ActionIcon, Box, Flex, ScrollArea, Text } from '@mantine/core'
import { IconChevronRight, IconPlus } from '@tabler/icons-react'
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { forkT as ft } from '@/i18n/fork'
import { Drawer } from '../layout/Overlay'

export function CreationHistory({
  opened,
  mobile,
  onClose,
  onNew,
  children,
}: {
  opened: boolean
  mobile?: boolean
  onClose: () => void
  onNew?: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(280)
  const resize = (next: number) => {
    const parentWidth = ref.current?.parentElement?.clientWidth || 1000
    const maximum = Math.min(560, Math.floor(parentWidth * 0.54))
    setWidth(Math.min(maximum, Math.max(Math.min(190, maximum), next)))
  }
  const pointer = useRef<{ id: number; x: number; width: number }>()
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !ref.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = { id: event.pointerId, x: event.clientX, width: ref.current.getBoundingClientRect().width }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    resize((ref.current?.getBoundingClientRect().width ?? width) + (event.key === 'ArrowLeft' ? 24 : -24))
  }
  const newAction = onNew && (
    <ActionIcon aria-label={t('New Creation')} variant="subtle" color="gray" onClick={onNew}>
      <IconPlus size={16} />
    </ActionIcon>
  )
  if (mobile) {
    return (
      <Drawer
        opened={opened}
        onClose={onClose}
        title={t('History')}
        closeButtonProps={{ 'aria-label': String(t('Close')), size: 44 }}
        position="bottom"
        size="auto"
        styles={{
          content: { height: 'min(80dvh, 760px)', display: 'flex', flexDirection: 'column', borderRadius: '16px 16px 0 0' },
          header: { flexShrink: 0 },
          body: { padding: 0, display: 'flex', flexDirection: 'column', flex: '1 1 0', minHeight: 0, overflow: 'hidden', paddingBottom: 'env(safe-area-inset-bottom, 0px)' },
        }}
      >
        {onNew && <Flex px="sm" justify="end">{newAction}</Flex>}
        {children}
      </Drawer>
    )
  }
  if (!opened) return null
  return (
    <Box
      component="aside"
      ref={ref}
      aria-label={t('History')}
      data-creation-history
      className="relative flex h-full min-h-0 shrink-0 flex-col border-0 border-l border-solid border-chatbox-border-primary bg-chatbox-background-primary"
      style={{ width, maxWidth: '54%' }}
    >
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={ft('Resize history panel')}
        aria-valuenow={width}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none hover:bg-chatbox-tint-brand/30 focus-visible:bg-chatbox-tint-brand/30"
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={(event) => {
          const start = pointer.current
          if (start?.id === event.pointerId) resize(start.width + start.x - event.clientX)
        }}
        onLostPointerCapture={() => { pointer.current = undefined }}
      />
      <Flex align="center" justify="space-between" px="sm" py="xs">
        <Text size="sm" fw={600}>{t('History')}</Text>
        <Flex gap={4}>
          {newAction}
          <ActionIcon aria-label={t('Close')} data-history-close variant="subtle" color="gray" onClick={onClose}>
            <IconChevronRight size={16} />
          </ActionIcon>
        </Flex>
      </Flex>
      {children}
    </Box>
  )
}

export function HistoryScrollArea({ children }: { children: ReactNode }) {
  return (
    <ScrollArea flex={1} mih={0} type="auto" offsetScrollbars
      styles={{ viewport: { overscrollBehavior: 'contain', touchAction: 'pan-y' } }}>
      {children}
    </ScrollArea>
  )
}
