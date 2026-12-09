import { beforeEach, describe, expect, test, vi } from 'vitest'

const createEmbeddingProviderFromModelStringMock = vi.fn()
const getSettingsMock = vi.fn()
const storeGetMock = vi.fn()

vi.mock('../knowledge-base/model-providers', () => ({
  createEmbeddingProviderFromModelString: createEmbeddingProviderFromModelStringMock,
}))

vi.mock('../store-node', () => ({
  getSettings: getSettingsMock,
  store: {
    get: storeGetMock,
  },
}))

vi.mock('../adapters/sentry', () => ({
  sentry: {
    withScope: vi.fn(),
    captureException: vi.fn(),
  },
}))

describe('session attachment RAG model providers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    createEmbeddingProviderFromModelStringMock.mockResolvedValue({ provider: 'embedding-provider' })
    getSettingsMock.mockReturnValue({
      defaultEmbeddingModel: {
        provider: 'openai',
        model: 'text-embedding-3-large',
      },
    })
    storeGetMock.mockImplementation((key: string) => (key === 'settings.licenseKey' ? 'license-key' : undefined))
  })

  test('uses manual default embedding model before license default model', async () => {
    const { getSessionAttachmentEmbeddingProviderWithResolution } = await import('./model-providers')

    const resolution = await getSessionAttachmentEmbeddingProviderWithResolution()

    expect(createEmbeddingProviderFromModelStringMock).toHaveBeenCalledWith('openai:text-embedding-3-large')
    expect(resolution).toMatchObject({
      modelString: 'openai:text-embedding-3-large',
      source: 'default-embedding-model',
    })
    expect(resolution.timeoutMs).toBeUndefined()
  })

  test('allows up to five minutes for a configured LAN embedding provider', async () => {
    getSettingsMock.mockReturnValue({
      defaultEmbeddingModel: { provider: 'local-provider', model: 'qwen3-embedding' },
      providers: { 'local-provider': { apiHost: 'http://192.168.0.2:8780/v1', apiKey: 'local' } },
    })
    const { getSessionAttachmentEmbeddingProviderWithResolution } = await import('./model-providers')
    const resolution = await getSessionAttachmentEmbeddingProviderWithResolution()
    expect(resolution.timeoutMs).toBe(300_000)
  })
})
