// @vitest-environment jsdom
import NiceModal from '@ebay/nice-modal-react'
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { chooseUploadSource } from './UploadSource'

const environment = vi.hoisted(() => ({ type: 'desktop' }))
vi.mock('@/platform', () => ({ default: environment }))
vi.mock('@/components/common/AdaptiveModal', () => ({
  AdaptiveModal: ({ opened, children }: { opened: boolean; children: ReactNode }) => opened ? <section>{children}</section> : null,
}))
beforeEach(() => {
  environment.type = 'desktop'
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const image = () => new File(['synthetic image'], 'reference.png', { type: 'image/png' })
const transfer = (...files: File[]) => ({ types: ['Files'], files, items: [] })

async function open(multiple = false) {
  const device = vi.fn()
  const onLocal = vi.fn()
  const onDeviceFiles = vi.fn()
  render(<MantineProvider><NiceModal.Provider>
    <button onClick={() => chooseUploadSource({ device, accept: 'image/*', multiple, onLocal, onDeviceFiles })}>Open upload choices</button>
  </NiceModal.Provider></MantineProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Open upload choices' }))
  const zone = await screen.findByRole('button', { name: /From this device/ })
  return { zone, device, onLocal, onDeviceFiles }
}

it('accepts compatible desktop files directly and preserves the library as a separate choice', async () => {
  const { zone, onLocal, onDeviceFiles, device } = await open()
  expect(screen.getByRole('button', { name: 'From local library' })).toBeTruthy()
  const invalid = new File(['unwanted'], 'unsupported.txt', { type: 'text/plain' })
  fireEvent.drop(zone, { dataTransfer: transfer(invalid) })
  expect(screen.getByRole('alert').textContent).toContain('format supported')
  expect(onDeviceFiles).not.toHaveBeenCalled()
  const png = image()
  expect(fireEvent.dragOver(zone, { dataTransfer: transfer(png) })).toBe(false)
  fireEvent.drop(zone, { dataTransfer: transfer(png) })
  expect(device).not.toHaveBeenCalled()
  expect(onLocal).not.toHaveBeenCalled()
  expect(onDeviceFiles).toHaveBeenCalledWith([png])
  await waitFor(() => expect(screen.queryByRole('button', { name: 'From local library' })).toBeNull())
})

it('enforces the single-file setting and keeps ordered multi-file drops', async () => {
  const one = await open()
  fireEvent.drop(one.zone, { dataTransfer: transfer(image(), image()) })
  expect(screen.getByRole('alert').textContent).toContain('one file at a time')
  expect(one.onDeviceFiles).not.toHaveBeenCalled()
  cleanup()
  const many = await open(true)
  const images = [image(), new File(['second'], 'second.png', { type: 'image/png' })]
  fireEvent.drop(many.zone, { dataTransfer: transfer(...images) })
  expect(many.onDeviceFiles).toHaveBeenCalledWith(images)
})

it('keeps the native device and library choices on mobile without drag instructions', async () => {
  environment.type = 'mobile'
  const { zone, device, onDeviceFiles } = await open()
  expect(screen.queryByText(/Drop a file/)).toBeNull()
  expect(screen.getByRole('button', { name: 'From local library' })).toBeTruthy()
  fireEvent.click(zone)
  expect(device).toHaveBeenCalledOnce()
  expect(onDeviceFiles).not.toHaveBeenCalled()
})
