// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mentionLink, mentionedChatIds, mentionedKnowledgeIds } from '@shared/prompt-mentions'
import { promptWithReplyAnnotations, type ReplyAnnotation } from './reply-annotations'
import { ReplyAnnotationSelection, ReplyAnnotationSummary } from './ReplyAnnotations'

const device = vi.hoisted(() => ({ mobile: false }))
vi.mock('@/hooks/useScreenChange', () => ({ useIsSmallScreen: () => device.mobile }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const firstExcerpt = 'OCR degli allegati e dettatura'
const secondExcerpt = 'sono stati verificati con risposte simulate.'

function Fixture() {
  const scope = useRef<HTMLDivElement>(null)
  const [annotations, setAnnotations] = useState<ReplyAnnotation[]>([])
  return (
    <MantineProvider>
      <div ref={scope}>
        <p data-reply-annotation>{firstExcerpt}</p>
        <p data-reply-annotation>{secondExcerpt}</p>
        <p>Unmarked user message</p>
        <ReplyAnnotationSelection
          scope={scope}
          onAdd={(selectedText, comment) =>
            setAnnotations((items) => [...items, { id: selectedText, selectedText, comment }])
          }
        />
        <ReplyAnnotationSummary
          annotations={annotations}
          disabled={false}
          onEdit={(id, comment) => setAnnotations((items) =>
            items.map((item) => item.id === id ? { ...item, comment } : item))}
          onRemove={(id) => setAnnotations((items) => items.filter((item) => item.id !== id))}
        />
      </div>
      <p data-reply-annotation>Other conversation</p>
    </MantineProvider>
  )
}

function selectText(node: Node) {
  const range = document.createRange()
  range.selectNodeContents(node)
  Object.defineProperty(range, 'getClientRects', { value: () => [new DOMRect(100, 160, 160, 20)] })
  act(() => {
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    fireEvent(document, new Event('selectionchange'))
  })
}

async function addAnnotation(excerpt: string, comment: string) {
  selectText(screen.getByText(excerpt))
  fireEvent.click(await screen.findByRole('button', { name: 'Annotate reply selection' }))
  const editor = await screen.findByRole('dialog', { name: 'Annotate reply selection' })
  expect(within(editor).getByText(excerpt)).toBeTruthy()
  fireEvent.change(within(editor).getByRole('textbox'), { target: { value: comment } })
  fireEvent.click(within(editor).getByRole('button', { name: 'Add to prompt' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Annotate reply selection' })).toBeNull())
}

beforeEach(() => {
  device.mobile = false
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media === '(pointer: coarse)' && device.mobile,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  document.getSelection()?.removeAllRanges()
  vi.unstubAllGlobals()
})

describe('reply annotations', () => {
  it.each([false, true])('adds, edits and removes quotes with the mobile sheet set to %s', async (mobile) => {
    device.mobile = mobile
    render(<Fixture />)
    await addAnnotation(firstExcerpt, 'Comment')
    await addAnnotation(secondExcerpt, 'Comment 2')

    fireEvent.click(screen.getByRole('button', { name: '2 reply annotations' }))
    const review = within(await screen.findByRole('dialog', { name: 'Reply annotations' }))
    expect(review.getByText(firstExcerpt)).toBeTruthy()
    expect(review.getByText('Comment 2')).toBeTruthy()
    fireEvent.click(review.getByRole('button', { name: 'Edit annotation 2' }))
    fireEvent.change(review.getByRole('textbox'), { target: { value: 'Updated comment' } })
    fireEvent.click(review.getByRole('button', { name: 'Save' }))
    expect(review.getByText('Updated comment')).toBeTruthy()
    fireEvent.click(review.getByRole('button', { name: 'Remove annotation 1' }))
    expect(review.queryByText(firstExcerpt)).toBeNull()
    expect(review.getByText(secondExcerpt)).toBeTruthy()
  })

  it('only offers the action inside a completed reply in this conversation', async () => {
    render(<Fixture />)
    selectText(screen.getByText(firstExcerpt))
    await screen.findByRole('button', { name: 'Annotate reply selection' })
    selectText(screen.getByText('Unmarked user message'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Annotate reply selection' })).toBeNull())
    selectText(screen.getByText(firstExcerpt))
    await screen.findByRole('button', { name: 'Annotate reply selection' })
    selectText(screen.getByText('Other conversation'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Annotate reply selection' })).toBeNull())
  })

  it('keeps the typed prompt and attaches ordered comments without interpreting quotes as mentions', () => {
    const typed = mentionLink('Explicit', 'chatbox:chat/explicit')
    const annotations = [
      { id: 'one', selectedText: firstExcerpt, comment: 'Comment' },
      { id: 'two', selectedText: secondExcerpt, comment: mentionLink('Example', 'chatbox:knowledge/-123') },
    ]
    expect(promptWithReplyAnnotations(typed, [])).toBe(typed)
    const result = promptWithReplyAnnotations(typed, annotations)
    expect(result.startsWith(typed)).toBe(true)
    expect(JSON.parse(result.slice(result.lastIndexOf('\n\n[') + 2))).toEqual(
      annotations.map(({ selectedText, comment }) => ({ selectedText, comment }))
    )
    expect(mentionedChatIds(result)).toEqual(['explicit'])
    expect(mentionedKnowledgeIds(result)).toEqual([])
  })
})
