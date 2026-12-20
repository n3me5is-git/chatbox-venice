import type { ApiRequestOptions, ModelDependencies } from '@shared/types/adapters'
import { tool } from 'ai'
import { z } from 'zod'
import type { SentryScope } from '@shared/utils/sentry_adapter'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelProviderType } from '../../../types'
import type { CreateModelConfig } from '../../types'
import { createCustomProviderModel } from '../../utils'
import CustomClaude from './custom-claude'
import CustomGemini from './custom-gemini'

const mockScope: SentryScope = {
  setTag: vi.fn(),
  setExtra: vi.fn(),
}

function createDependencies(apiRequest: ModelDependencies['request']['apiRequest']): ModelDependencies {
  return {
    request: {
      apiRequest,
      fetchWithOptions: vi.fn(),
    },
    storage: {
      saveImage: vi.fn(),
      getImage: vi.fn(),
    },
    sentry: {
      captureException: vi.fn(),
      withScope: vi.fn((callback: (scope: SentryScope) => void) => callback(mockScope)),
    },
    getRemoteConfig: vi.fn(),
    platformType: 'mobile',
  }
}

describe('custom provider network compatibility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('forwards useProxy when creating Custom Claude and Gemini models', () => {
    const dependencies = createDependencies(vi.fn())
    const config = {
      settings: {} as CreateModelConfig['settings'],
      globalSettings: {} as CreateModelConfig['globalSettings'],
      config: {} as CreateModelConfig['config'],
      dependencies,
      providerSetting: { useProxy: true },
      formattedApiHost: 'http://192.168.1.10:8000',
      formattedApiPath: '',
      model: { modelId: 'test-model', type: 'chat' as const },
      effectiveApiKey: 'test-key',
    } satisfies CreateModelConfig

    const claude = createCustomProviderModel(config, ModelProviderType.Claude, dependencies) as CustomClaude
    const gemini = createCustomProviderModel(config, ModelProviderType.Gemini, dependencies) as CustomGemini

    expect(claude.options.useProxy).toBe(true)
    expect(gemini.options.useProxy).toBe(true)
  })

  it.each([
    [undefined, false, true],
    [false, false, false],
    [false, true, false],
    [true, false, true],
    [true, true, true],
  ])('sends independent custom and app search settings (%s, %s)', async (customWebSearch, chatboxSearch, expected) => {
    const apiRequest = vi.fn(async (_options: ApiRequestOptions) => new Response(JSON.stringify({
      id: 'chat-completion-test',
      object: 'chat.completion',
      created: 1,
      model: 'remote-id',
      choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }), { headers: { 'content-type': 'application/json' } }))
    const dependencies = createDependencies(apiRequest)
    const config = {
      settings: { customWebSearch, stream: false },
      globalSettings: {} as CreateModelConfig['globalSettings'],
      config: {} as CreateModelConfig['config'],
      dependencies,
      providerSetting: {},
      formattedApiHost: 'http://127.0.0.1:8000/v1',
      formattedApiPath: '',
      model: {
        modelId: 'local-alias',
        capabilities: ['tool_use'],
        nativeWebSearch: true,
        extraBody: { model: 'remote-id', enable_web_search: true, settings: { reasoning: 'low' } },
      },
      effectiveApiKey: 'fixture-key',
    } satisfies CreateModelConfig
    const model = createCustomProviderModel(config, ModelProviderType.OpenAI, dependencies)
    expect(model.usesNativeWebSearch).toBe(false)
    const search = tool({ description: 'Search through Chatbox', inputSchema: z.object({ query: z.string() }) })
    await model.chat([{ role: 'user', content: 'hello' }], { tools: chatboxSearch ? { web_search: search } : {} })

    const payload = JSON.parse(String(apiRequest.mock.calls[0][0].body))
    expect(payload).toMatchObject({ model: 'remote-id', enable_web_search: expected, settings: { reasoning: 'low' } })
    expect(payload.tools?.map((row: { function: { name: string } }) => row.function.name) ?? [])
      .toEqual(chatboxSearch ? ['web_search'] : [])
  })

  it('routes Custom Claude chat and model listing through useProxy', async () => {
    const apiRequest = vi.fn((options: ApiRequestOptions) => {
      if (options.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'msg_test',
              type: 'message',
              role: 'assistant',
              model: 'claude-test',
              content: [{ type: 'text', text: 'ok' }],
              stop_reason: 'end_turn',
              stop_sequence: null,
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
            { headers: { 'content-type': 'application/json' } }
          )
        )
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [{ id: 'claude-test', type: 'model' }],
          }),
          { headers: { 'content-type': 'application/json' } }
        )
      )
    })
    const dependencies = createDependencies(apiRequest)
    const model = new CustomClaude(
      {
        apiKey: 'test-key',
        apiHost: 'http://192.168.1.10:8000/v1',
        model: { modelId: 'claude-test', type: 'chat' },
        stream: false,
        useProxy: true,
      },
      dependencies
    )

    await model.chat([{ role: 'user', content: 'hello' }], {})
    await model.listModels()

    expect(apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'http://192.168.1.10:8000/v1/messages',
        useProxy: true,
        retry: 0,
      })
    )
    expect(apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: 'http://192.168.1.10:8000/v1/models?limit=990',
        useProxy: true,
      })
    )
  })

  it('streams Custom Claude chat through useProxy', async () => {
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_test',
          type: 'message',
          role: 'assistant',
          model: 'claude-test',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ]
    const apiRequest = vi.fn(() =>
      Promise.resolve(
        new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'content-type': 'text/event-stream' },
        })
      )
    )
    const model = new CustomClaude(
      {
        apiKey: 'test-key',
        apiHost: 'http://192.168.1.10:8000/v1',
        model: { modelId: 'claude-test', type: 'chat' },
        useProxy: true,
      },
      createDependencies(apiRequest)
    )

    const result = await model.chat([{ role: 'user', content: 'hello' }], {})

    expect(result.contentParts).toContainEqual({ type: 'text', text: 'ok' })
    expect(apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: 'http://192.168.1.10:8000/v1/messages',
        useProxy: true,
      })
    )
  })

  it('routes Custom Gemini chat and model listing through useProxy', async () => {
    const apiRequest = vi.fn((options: ApiRequestOptions) => {
      if (options.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: { role: 'model', parts: [{ text: 'ok' }] },
                  finishReason: 'STOP',
                },
              ],
              usageMetadata: {
                promptTokenCount: 1,
                candidatesTokenCount: 1,
                totalTokenCount: 2,
              },
            }),
            { headers: { 'content-type': 'application/json' } }
          )
        )
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-test',
                version: '1',
                displayName: 'Gemini Test',
                description: '',
                inputTokenLimit: 1024,
                outputTokenLimit: 128,
                supportedGenerationMethods: ['generateContent'],
                temperature: 1,
                topP: 1,
                topK: 1,
              },
            ],
          }),
          { headers: { 'content-type': 'application/json' } }
        )
      )
    })
    const dependencies = createDependencies(apiRequest)
    const model = new CustomGemini(
      {
        apiKey: 'test-key',
        apiHost: 'http://192.168.1.10:8000',
        model: { modelId: 'gemini-test', type: 'chat' },
        useProxy: true,
      },
      dependencies
    )

    await model.chat([{ role: 'user', content: 'hello' }], {})
    await model.listModels()

    expect(apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: expect.stringContaining('http://192.168.1.10:8000/v1beta/models/gemini-test:'),
        useProxy: true,
        retry: 0,
      })
    )
    expect(apiRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: 'http://192.168.1.10:8000/v1beta/models?key=test-key',
        useProxy: true,
      })
    )
  })
})
