import { ActionIcon, Button, Flex, Menu, Stack, Text, UnstyledButton } from '@mantine/core'
import type { ImageGeneration } from '@shared/types'
import { IconDots } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveModal } from '@/components/common/AdaptiveModal'
import { useOverlayManager } from '@/components/layout/Overlay'
import { forkT as ft } from '@/i18n/fork'
import { HistoryThumbnail } from './HistoryThumbnail'

export interface HistoryItemProps {
  record: ImageGeneration
  isActive: boolean
  isMobile?: boolean
  modelDisplayName: string
  onClick: () => void
  onDelete: (id: string) => void
  onProtectionChange?: (id: string) => void
}

export function HistoryItem({ record, isActive, isMobile, modelDisplayName, onClick, onDelete, onProtectionChange }: HistoryItemProps) {
  const { t, i18n } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [actionsOpened, setActionsOpened] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const actionsAreTop = useOverlayManager(actionsOpened, () => setActionsOpened(false))
  const hold = useRef<ReturnType<typeof setTimeout>>()
  const held = useRef(false)
  const downPoint = useRef({ x: 0, y: 0 })
  const stopHold = () => clearTimeout(hold.current)
  useEffect(() => () => clearTimeout(hold.current), [])

  useEffect(() => {
    if (!actionsOpened || !actionsAreTop) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setActionsOpened(false)
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [actionsOpened, actionsAreTop])

  const changeProtection = async () => {
    const [{ requestProtectedAccess }, { default: platform }, { queryClient }] = await Promise.all([
      import('@/components/security/requestUnlock'), import('@/platform'), import('@/stores/queryClient'),
    ])
    if (!await requestProtectedAccess(record.protection || 'app')) return
    try {
      await platform.getImageGenerationStorage().update(record.id, { protection: record.protection ? undefined : 'app' })
      onProtectionChange?.(record.id)
      await queryClient.invalidateQueries({ queryKey: ['image-generation-list'] })
      await queryClient.invalidateQueries({ queryKey: ['image-generation', record.id] })
    } catch {
      const { add } = await import('@/stores/toastActions')
      add(ft('Unable to update creation protection'))
    }
  }

  // On mobile keep the popup inside the drawer's focus scope, but outside the
  // virtual scroller. On desktop mount it outside the clipping sidebar.
  const menuTarget = isMobile ? button.current?.closest<HTMLElement>('[role="dialog"]') : undefined
  const name = record.prompt || ft('Locked creation')
  return (
    <Flex
      data-creation-history-item={record.id}
      align="center"
      gap={2}
      className="min-w-0 rounded-lg border border-solid border-chatbox-border-primary"
      style={isActive ? { borderColor: 'var(--chatbox-tint-brand)' } : undefined}
    >
      <UnstyledButton
        aria-label={ft('Preview {{name}}', { name })}
        onClick={() => {
          if (held.current) { held.current = false; return }
          onClick()
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          stopHold()
          setActionsOpened(true)
        }}
        onPointerDown={(event) => {
          held.current = false
          if (!isMobile || event.pointerType === 'mouse') return
          downPoint.current = { x: event.clientX, y: event.clientY }
          hold.current = setTimeout(() => { held.current = true; setActionsOpened(true) }, 550)
        }}
        onPointerUp={stopHold}
        onPointerCancel={stopHold}
        onPointerMove={(event) => {
          if (Math.hypot(event.clientX - downPoint.current.x, event.clientY - downPoint.current.y) > 8) stopHold()
        }}
        onTouchEnd={(event) => { if (held.current) event.preventDefault() }}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-2"
      >
        <HistoryThumbnail record={record} />
        <Stack gap={2} className="min-w-0 flex-1">
          <Text size="sm" lineClamp={1} title={name}>{name}</Text>
          {modelDisplayName !== name && <Text size="xs" c="dimmed" lineClamp={1}>{modelDisplayName}</Text>}
          <Text size="xs" c="dimmed" lineClamp={1}>{new Date(record.createdAt).toLocaleDateString(i18n.resolvedLanguage)}</Text>
        </Stack>
      </UnstyledButton>
      <Menu
        opened={actionsOpened}
        onChange={setActionsOpened}
        withinPortal={!isMobile || !!menuTarget}
        portalProps={menuTarget ? { target: menuTarget } : undefined}
        position="bottom-end"
        zIndex={2100}
      >
        <Menu.Target>
          <ActionIcon ref={button} size={isMobile ? 44 : 34} variant="subtle" className="shrink-0"
            aria-label={ft('Creation actions')}>
            <IconDots size={17} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={onClick}>{ft('Open preview')}</Menu.Item>
          <Menu.Item onClick={() => void changeProtection()}>
            {record.protection ? ft('Make this creation public') : ft('Protect this creation')}
          </Menu.Item>
          <Menu.Item color="red" onClick={() => setConfirmDelete(true)}>{ft('Delete from device')}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {confirmDelete && (
        <AdaptiveModal opened onClose={() => setConfirmDelete(false)} title={t('Delete this record?')} size="sm">
          <Text size="sm" lineClamp={2}>{name}</Text>
          <AdaptiveModal.Actions>
            <Button variant="default" onClick={() => setConfirmDelete(false)}>{t('Cancel')}</Button>
            <Button color="red" onClick={() => {
              setConfirmDelete(false)
              void (async () => {
                if (record.protection) {
                  const { requestProtectedAccess } = await import('@/components/security/requestUnlock')
                  if (!await requestProtectedAccess(record.protection)) return
                }
                onDelete(record.id)
              })()
            }}>{t('Delete')}</Button>
          </AdaptiveModal.Actions>
        </AdaptiveModal>
      )}
    </Flex>
  )
}
