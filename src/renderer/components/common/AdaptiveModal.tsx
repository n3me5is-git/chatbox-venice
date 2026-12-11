import type { ModalProps as MantineModalProps } from '@mantine/core'
import { Button, type ButtonProps, Flex, Stack } from '@mantine/core'
import type { HTMLAttributes, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import { Modal, Drawer as ManagedDrawer } from '../layout/Overlay'
import './feature-panel.css'

export interface AdaptiveModalProps extends Omit<MantineModalProps, 'opened' | 'onClose'> {
  opened: boolean
  onClose: () => void
  mobileHeight?: string
}

export function AdaptiveModal({ opened, onClose, onExitTransitionEnd, children, title, mobileHeight, ...props }: AdaptiveModalProps) {
  const isSmallScreen = useIsSmallScreen()
  const {t}=useTranslation()
  const closeButtonProps={...props.closeButtonProps,'aria-label':props.closeButtonProps?.['aria-label']??String(t('Close'))}

  if (isSmallScreen) {
    return (
      <ManagedDrawer opened={opened} onClose={onClose} title={title} position="bottom" size="auto" lockScroll={false}
        trapFocus={props.trapFocus} returnFocus={props.returnFocus} withCloseButton={props.withCloseButton} zIndex={props.zIndex}
        closeButtonProps={{...closeButtonProps,size:44}}
        onExitTransitionEnd={onExitTransitionEnd} closeOnEscape={props.closeOnEscape} closeOnClickOutside={props.closeOnClickOutside}
        styles={{content:{height:mobileHeight,maxHeight:'92dvh',overflow:'hidden',display:'flex',flexDirection:'column',borderRadius:'16px 16px 0 0'},
          overlay:{touchAction:'none'},header:{flexShrink:0,touchAction:'none'},body:{flex:'1 1 auto',maxHeight:'calc(92dvh - 64px)',minHeight:0,overflowY:'auto',overscrollBehavior:'contain',touchAction:'pan-y',WebkitOverflowScrolling:'touch',paddingBottom:'max(16px, env(safe-area-inset-bottom))'}}}>
        <div className="feature-panel">{children}</div>
      </ManagedDrawer>
    )
  }

  return (
    <Modal opened={opened} onClose={onClose} onExitTransitionEnd={onExitTransitionEnd} title={title} {...props} closeButtonProps={closeButtonProps}>
      {children}
    </Modal>
  )
}

function AdaptiveModalActions({ children }: { children: ReactNode }) {
  const isSmallScreen = useIsSmallScreen()

  if (isSmallScreen) {
    return (
      <Stack gap="xs" mt="md" className="flex-col-reverse">
        {children}
      </Stack>
    )
  }

  return (
    <Flex gap="md" mt="md" justify="flex-end" align="center">
      {children}
    </Flex>
  )
}

AdaptiveModal.Actions = AdaptiveModalActions

function AdaptiveModalCloseButton(props: ButtonProps & HTMLAttributes<HTMLButtonElement>) {
  const isSmallScreen = useIsSmallScreen()
  const { t } = useTranslation()
  if (isSmallScreen) {
    return null
  }

  return (
    <Button color="chatbox-gray" variant="light" {...props}>
      {props.children || t('Cancel')}
    </Button>
  )
}

AdaptiveModal.CloseButton = AdaptiveModalCloseButton
