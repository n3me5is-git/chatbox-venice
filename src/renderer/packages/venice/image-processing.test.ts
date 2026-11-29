import { afterEach, expect, it, vi } from 'vitest'
import type { RequestAdapter } from '@shared/types/adapters'

const state = vi.hoisted(() => ({ network: vi.fn(), create: vi.fn(), update: vi.fn(), save: vi.fn() }))
vi.mock('./service', () => ({ veniceConfiguration: () => ({ apiKey: 'test', options: {} }) }))
vi.mock('@/adapters', () => ({ createModelDependencies: async () => ({
  request: {
    apiRequestClient: state.network,
    apiRequest(input: Parameters<RequestAdapter['apiRequest']>[0]) { return this.apiRequestClient(input) },
  },
}) }))
vi.mock('@/platform', () => ({ default: { getImageGenerationStorage: () => ({
  initialize: async () => {}, create: state.create, update: state.update,
}) } }))
vi.mock('@/packages/vault/runtime', () => ({ vaultRuntimeFor: () => ({
  available: async () => true, keys: { key: async () => undefined }, assets: { put: state.save },
}) }))
vi.mock('@/stores/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn() } }))
import { runVeniceImageTool } from './image-processing'

afterEach(() => vi.resetAllMocks())
it.each(['background-remove', 'upscale'] as const)('keeps the request receiver and saves the result for %s', async operation => {
  const png = new Uint8Array(24)
  png.set([137, 80, 78, 71])
  const size = new DataView(png.buffer)
  size.setUint32(16, 256)
  size.setUint32(20, 256)
  state.network.mockImplementation(async ({ url }: { url: string }) => url.endsWith('?type=upscale')
    ? Response.json({ data: [{ type: 'upscale', id: 'upscaler' }] })
    : new Response(png, { headers: { 'content-type': 'image/png' } }))
  const file = new File([png], 'original.png', { type: 'image/png' })
  const source = { type: 'chatbox_cli' as const, sessionId: 'chat', toolCallId: 'call' }
  const result = await runVeniceImageTool({ operation, file, title: 'Test operation', source }, new AbortController().signal)
  expect(result).toMatchObject({ status: 'done', source, generatedImages: [expect.any(String)] })
  expect(state.network.mock.calls.filter(([{ url }]) => url.endsWith('/image/' + operation))).toHaveLength(1)
  expect(state.save).toHaveBeenCalledOnce()
})
