import { ActionIcon, Button, Flex, Paper, Stack, Text, Textarea } from '@mantine/core'
import { IconMessagePlus, IconMessages, IconPencil, IconTrash } from '@tabler/icons-react'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { forkT as ft } from '@/i18n/fork'
import { AdaptiveModal } from '../common/AdaptiveModal'
import type { ReplyAnnotation } from './reply-annotations'

type SelectionTarget = { text: string; x: number; y: number }
const replySelector = '[data-reply-annotation]'

function elementOf(node: Node) {
  return node instanceof Element ? node : node.parentElement
}

function visibleReplySelection(scope: HTMLElement | null): SelectionTarget | null {
  const selection = document.getSelection()
  if (!scope || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const reply = elementOf(range.startContainer)?.closest(replySelector)
  if (!reply || !scope.contains(reply) || reply !== elementOf(range.endContainer)?.closest(replySelector)) return null

  const text = selection.toString().trim()
  if (!text) return null
  const scroller = reply.closest('[data-virtuoso-scroller]')
  const viewport = window.visualViewport
  const viewportLeft = viewport?.offsetLeft ?? 0
  const viewportTop = viewport?.offsetTop ?? 0
  const viewportRight = viewportLeft + (viewport?.width ?? window.innerWidth)
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight)
  const bounds = scroller?.getBoundingClientRect()
  const top = Math.max(bounds?.top ?? viewportTop, viewportTop)
  const bottom = Math.min(bounds?.bottom ?? viewportBottom, viewportBottom)
  const left = Math.max(bounds?.left ?? viewportLeft, viewportLeft)
  const right = Math.min(bounds?.right ?? viewportRight, viewportRight)
  const rect = Array.from(range.getClientRects()).find((part) =>
    part.width > 0 && part.height > 0 && part.bottom > top && part.top < bottom &&
    part.right > left && part.left < right
  )
  if (!rect || right - left < 44 || bottom - top < 44) return null

  const pointerIsTouch = window.matchMedia('(pointer: coarse)').matches
  const below = Math.max(top, Math.min(bottom - 44, rect.bottom + 8))
  const above = Math.max(top, rect.top - 52)
  return {
    text,
    x: Math.min(right - 22, Math.max(left + 22, (rect.left + rect.right) / 2)),
    y: pointerIsTouch ? (rect.bottom + 52 <= bottom ? below : above) : (rect.top >= top + 52 ? above : below),
  }
}

function ReplyExcerpt({ text }: { text: string }) {
  return (
    <Text
      component="blockquote"
      size="sm"
      className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words border-0 border-l-2 border-solid border-chatbox-border-primary pl-3"
    >
      {text}
    </Text>
  )
}

export function ReplyAnnotationSelection({
  scope,
  onAdd,
}: {
  scope: RefObject<HTMLDivElement | null>
  onAdd: (selectedText: string, comment: string) => void
}) {
  useTranslation()
  const [target, setTarget] = useState<SelectionTarget | null>(null)
  const [selectedText, setSelectedText] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  // Keep the captured range when a pointer focuses the floating action.
  const activating = useRef(false)

  useEffect(() => {
    if (selectedText !== null) return
    let frame = 0
    const refresh = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!activating.current) setTarget(visibleReplySelection(scope.current))
      })
    }
    const unlock = () => {
      activating.current = false
      refresh()
    }
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && button.current) {
        document.getSelection()?.removeAllRanges()
        setTarget(null)
      }
    }
    document.addEventListener('selectionchange', refresh)
    document.addEventListener('scroll', refresh, true)
    document.addEventListener('pointerup', unlock)
    document.addEventListener('pointercancel', unlock)
    document.addEventListener('keydown', dismiss)
    window.addEventListener('resize', refresh)
    const viewport = window.visualViewport
    viewport?.addEventListener('resize', refresh)
    viewport?.addEventListener('scroll', refresh)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', refresh)
      document.removeEventListener('scroll', refresh, true)
      document.removeEventListener('pointerup', unlock)
      document.removeEventListener('pointercancel', unlock)
      document.removeEventListener('keydown', dismiss)
      window.removeEventListener('resize', refresh)
      viewport?.removeEventListener('resize', refresh)
      viewport?.removeEventListener('scroll', refresh)
    }
  }, [scope, selectedText])

  function openEditor() {
    if (!target) return
    activating.current = false
    setSelectedText(target.text)
    setTarget(null)
    setComment('')
    document.getSelection()?.removeAllRanges()
  }

  return (
    <>
      {selectedText === null && target && createPortal(
        <ActionIcon
          ref={button}
          type="button"
          aria-label={ft('Annotate reply selection')}
          title={ft('Annotate reply selection')}
          variant="filled"
          color="chatbox-brand"
          size={44}
          radius="xl"
          className="shadow-md"
          style={{ position: 'fixed', left: target.x, top: target.y, transform: 'translateX(-50%)', zIndex: 190 }}
          onPointerDown={(event) => {
            activating.current = true
            if (event.pointerType === 'mouse') event.preventDefault()
          }}
          onClick={openEditor}
        >
          <IconMessagePlus size={19} />
        </ActionIcon>,
        document.body
      )}
      <AdaptiveModal
        opened={selectedText !== null}
        onClose={() => setSelectedText(null)}
        title={ft('Annotate reply selection')}
        size="sm"
      >
        {selectedText !== null && (
          <Stack gap="sm">
            <ReplyExcerpt text={selectedText} />
            <Textarea
              label={ft('Comment (optional)')}
              value={comment}
              onChange={(event) => setComment(event.currentTarget.value)}
              autosize
              minRows={2}
              maxRows={5}
              data-autofocus
            />
            <AdaptiveModal.Actions>
              <Button variant="default" onClick={() => setSelectedText(null)}>{ft('Cancel')}</Button>
              <Button onClick={() => {
                onAdd(selectedText, comment.trim())
                setSelectedText(null)
              }}>{ft('Add to prompt')}</Button>
            </AdaptiveModal.Actions>
          </Stack>
        )}
      </AdaptiveModal>
    </>
  )
}

export function ReplyAnnotationSummary({
  annotations,
  onEdit,
  onRemove,
  disabled,
}: {
  annotations: readonly ReplyAnnotation[]
  onEdit: (id: string, comment: string) => void
  onRemove: (id: string) => void
  disabled: boolean
}) {
  useTranslation()
  const [opened, setOpened] = useState(false)
  const [editing, setEditing] = useState<{ id: string; comment: string } | null>(null)

  function close() {
    setEditing(null)
    setOpened(false)
  }

  if (!annotations.length) return null
  return (
    <>
      <Button
        type="button"
        variant="light"
        color="chatbox-brand"
        size="compact-sm"
        radius="md"
        leftSection={<IconMessages size={16} />}
        onClick={() => setOpened(true)}
      >
        {ft(annotations.length === 1 ? '{{n}} reply annotation' : '{{n}} reply annotations', { n: annotations.length })}
      </Button>
      <AdaptiveModal opened={opened} onClose={close} title={ft('Reply annotations')} size="md">
        <Stack gap="sm">
          {annotations.map((item, index) => (
            <Paper key={item.id} withBorder p="sm" radius="md">
              <Stack gap="xs">
                <Flex justify="space-between" align="center" gap="xs">
                  <Text size="sm" fw={600}>{ft('Annotation {{n}}', { n: index + 1 })}</Text>
                  <Flex gap={4}>
                    <ActionIcon
                      type="button"
                      variant="subtle"
                      aria-label={ft('Edit annotation {{n}}', { n: index + 1 })}
                      disabled={disabled}
                      onClick={() => setEditing({ id: item.id, comment: item.comment })}
                    >
                      <IconPencil size={17} />
                    </ActionIcon>
                    <ActionIcon
                      type="button"
                      variant="subtle"
                      color="red"
                      aria-label={ft('Remove annotation {{n}}', { n: index + 1 })}
                      disabled={disabled}
                      onClick={() => {
                        if (editing?.id === item.id) setEditing(null)
                        if (annotations.length === 1) close()
                        onRemove(item.id)
                      }}
                    >
                      <IconTrash size={17} />
                    </ActionIcon>
                  </Flex>
                </Flex>
                <ReplyExcerpt text={item.selectedText} />
                {editing?.id === item.id ? (
                  <>
                    <Textarea
                      label={ft('Comment (optional)')}
                      value={editing.comment}
                      onChange={(event) => setEditing({ id: item.id, comment: event.currentTarget.value })}
                      autosize
                      minRows={2}
                      maxRows={5}
                    />
                    <Flex justify="end" gap="xs">
                      <Button size="xs" variant="default" onClick={() => setEditing(null)}>{ft('Cancel')}</Button>
                      <Button size="xs" disabled={disabled} onClick={() => {
                        onEdit(item.id, editing.comment.trim())
                        setEditing(null)
                      }}>{ft('Save')}</Button>
                    </Flex>
                  </>
                ) : item.comment && (
                  <Text size="sm" className="whitespace-pre-wrap break-words">{item.comment}</Text>
                )}
              </Stack>
            </Paper>
          ))}
        </Stack>
      </AdaptiveModal>
    </>
  )
}
