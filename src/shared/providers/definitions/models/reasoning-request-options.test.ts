import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'
import type { CallChatCompletionOptions } from '@shared/models/types'
import { convertToModelMessages } from '@shared/services/model-message-converter'
import { type Message, ModelProviderEnum, type ProviderModelInfo } from '@shared/types'
import type { ModelDependencies } from '@shared/types/adapters'
import { getReasoningControlLevel, getReasoningControlOptions, getReasoningProviderOptions, resolveReasoningReplayPolicy } from '@shared/utils/reasoning-control'
import { mergeCompatibleModelMetadata } from '@shared/models/utils/compatible-reasoning'
import { manualImageModelToOption, supportsImageReferenceInput } from '@chatbox/core/application/image-generation'
import type { SentryScope } from '@shared/utils/sentry_adapter'
import { generateText } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import Claude from './claude'
import CustomOpenAI from './custom-openai'
import CustomOpenAIResponses from './custom-openai-responses'
import DeepSeek from './deepseek'
import LMStudio from './lmstudio'
import Ollama from './ollama'
import OpenAI from './openai'
import OpenRouter from './openrouter'
import Qwen from './qwen'

class TestOllama extends Ollama {
  public exposeChatModel() {
    return this.getChatModel()
  }
}

class TestDeepSeek extends DeepSeek {
  public exposeCallSettings(options: CallChatCompletionOptions) {
    return this.getCallSettings(options)
  }
}

class TestClaude extends Claude {
  public exposeCallSettings(options: CallChatCompletionOptions) {
    return this.getCallSettings(options)
  }

  public exposeChatModel() {
    return this.getChatModel()
  }
}

class TestOpenRouter extends OpenRouter {
  public exposeCallSettings(options: CallChatCompletionOptions) {
    return this.getCallSettings(options)
  }
}

class TestQwen extends Qwen {
  public exposeCallSettings(options: CallChatCompletionOptions) {
    return this.getCallSettings(options)
  }
}

type ClaudeFetchHarness = {
  createFetch(): typeof globalThis.fetch | undefined
}

type ResolveCallSettingsHarness = {
  resolveCallSettings(options: CallChatCompletionOptions): {
    temperature?: number
    topP?: number
    maxOutputTokens?: number
    providerOptions?: unknown
  }
}

function createDependencies(): ModelDependencies {
  return {
    request: {
      apiRequest: vi.fn(),
      fetchWithOptions: vi.fn(),
    },
    storage: {
      saveImage: vi.fn(),
      getImage: vi.fn(),
    },
    sentry: {
      captureException: vi.fn(),
      withScope: vi.fn((callback: (scope: SentryScope) => void) =>
        callback({
          setTag: vi.fn(),
          setExtra: vi.fn(),
        })
      ),
    },
    getRemoteConfig: vi.fn(),
    platformType: 'desktop',
  }
}

const reasoningModel = (modelId: string): ProviderModelInfo => ({
  modelId,
  type: 'chat',
  capabilities: ['reasoning'],
})

// A Qwen model id that is NOT in the hard-coded reasoning list (does not match /^qwen3/),
// so reasoning control reports it as unsupported regardless of capability metadata.
const nonReasoningQwenModel = (modelId: string): ProviderModelInfo => ({
  modelId,
  type: 'chat',
  capabilities: ['reasoning'], // capability flag is intentionally unreliable; the gate must ignore it
  providerId: 'qwen',
})

// A Qwen model id that IS in the hard-coded reasoning list (matches /^qwen3/), so reasoning
// control reports it as supported even though the registry metadata lacks the flag.
const supportedQwenModel = (modelId: string): ProviderModelInfo => ({
  modelId,
  type: 'chat',
  capabilities: [], // no 'reasoning' flag, yet reasoning control supports it by provider + id
  providerId: 'qwen',
})

function createRecordingOllama() {
  const requests: Array<{ messages?: unknown[] }> = []
  const model = new TestOllama(
    {
      ollamaHost: 'http://127.0.0.1:11434',
      model: reasoningModel('qwen3.5:9b'),
      customFetch: async (_input, init) => {
        requests.push(JSON.parse(String(init?.body)))
        return new Response(
          JSON.stringify({
            id: 'test',
            object: 'chat.completion',
            created: 1,
            model: 'qwen3.5:9b',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'The answer', reasoning: 'Checked the file' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { headers: { 'content-type': 'application/json' } }
        )
      },
    },
    createDependencies()
  )
  return { model, requests }
}

describe('reasoning request options', () => {
  it('imports per-model levels and types, refreshes saved metadata, and sends the selected catalog value', async () => {
    const dependencies = createDependencies()
    const ids = ['local-qwen', 'local-image', 'local-embedding', 'another-chat']
    const catalog = [
      { id: ids[0], type: 'chat', reasoning_efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'deliberate'], capabilities: ['tool_use'] },
      { id: ids[1], type: 'image' },
      { id: ids[2], kind: 'embeddings' },
      { id: ids[3], supported_reasoning_efforts: ['minimal', 'high'], supported_parameters: ['tools'] },
    ]
    const bodies: Record<string, unknown>[] = []
    vi.mocked(dependencies.request.apiRequest).mockImplementation(async (request) => {
      if (request.method === 'GET') return Response.json({ data: catalog })
      bodies.push(JSON.parse(String(request.body)))
      return Response.json({
        id: 'local-completion', object: 'chat.completion', created: 1, model: ids[0],
        choices: [{ index: 0, message: { role: 'assistant', content: 'Done' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
      })
    })
    const providerId = 'custom-local-catalog'
    const options = { apiHost: 'http://127.0.0.1:8780', apiPath: '/v1/chat/completions', apiKey: '', stream: false }
    const reader = new CustomOpenAI({ ...options, model: { modelId: ids[0] } }, dependencies)
    const [remote, image, embedding, other] = await reader.listModels()
    expect([remote.type, image.type, embedding.type, other.type]).toEqual(['chat', 'image', 'embedding', 'chat'])
    expect(remote.capabilities).toEqual(['tool_use', 'reasoning'])
    expect(other.capabilities).toContain('tool_use')
    const model = mergeCompatibleModelMetadata({ modelId: remote.modelId, nickname: 'My Qwen', apiStyle: 'openai', providerId }, remote)
    expect(model.nickname).toBe('My Qwen')
    expect(getReasoningControlOptions(providerId, model).map(option => option.level))
      .toEqual(['default', 'off', 'low', 'medium', 'high', 'xhigh', 'catalog:deliberate'])
    const server = new CustomOpenAI({ ...options, model }, dependencies)
    for (const [level, effort] of [['default', undefined], ['off', 'none'], ['xhigh', 'xhigh'], ['catalog:deliberate', 'deliberate']] as const) {
      const providerOptions = getReasoningProviderOptions(providerId, model, level)
      expect(getReasoningControlLevel(providerId, model, providerOptions)).toBe(level)
      await server.chat([{ role: 'user', content: 'Reply with Done' }], { providerOptions })
      expect(bodies.at(-1)?.reasoning_effort).toBe(effort)
    }

    const edited = { ...model, reasoningEffortOverride: ['low'] }
    const refreshed = mergeCompatibleModelMetadata(edited, { ...remote, vendorMetadata: { compatibleReasoningEfforts: ['none', 'ultra'] } })
    expect(getReasoningControlOptions(providerId, refreshed).map(option => option.level)).toEqual(['default', 'low'])
    expect(getReasoningControlOptions(providerId, { ...refreshed, reasoningEffortOverride: undefined }).map(option => option.level))
      .toEqual(['default', 'off', 'catalog:ultra'])
    expect(mergeCompatibleModelMetadata({ modelId: embedding.modelId, type: 'chat' }, embedding).type).toBe('embedding')
  })

  it('refreshes existing image models and sends supported inputs to the multipart edit endpoint', async () => {
    const dependencies = createDependencies()
    const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
    const image = { imageUrl: 'data:image/png;base64,' + pixel }
    const catalog = [
      { id: 'single', type: 'image', endpoints: ['/v1/images/edits'], image_generation: { edit_modes: ['img2img', 'mask'], max_reference_images: 0 } },
      { id: 'multiple', type: 'image', image_generation: { edit_modes: ['img2img', 'reference'], max_reference_images: 4, sizes_by_aspect_ratio: { '3:2': '960x640' } } },
      { id: 'mask-only', type: 'image', endpoints: ['/v1/images/edits'], image_generation: { edit_modes: ['mask'] } },
    ]
    vi.mocked(dependencies.request.apiRequest).mockImplementation(async request => {
      if (request.method === 'GET') return Response.json({ data: catalog })
      expect(request.url).toBe('http://127.0.0.1:8780/v1/images/edits')
      expect(request.headers).toMatchObject({ authorization: 'Bearer test-local' })
      const body = request.body as FormData
      expect(body.get('model')).toBe('multiple')
      expect(body.get('size')).toBe('960x640')
      expect(body.getAll('image[]')).toHaveLength(2)
      expect(body.getAll('image[]').map(item => item instanceof Blob && item.type)).toEqual(['image/png', 'image/png'])
      return Response.json({ data: [{ b64_json: pixel }] })
    })
    const options = { apiHost: 'http://127.0.0.1:8780/v1', apiPath: '/chat/completions', apiKey: 'test-local' }
    const [single, multiple, maskOnly] = await new CustomOpenAI({ ...options, model: { modelId: 'multiple' } }, dependencies).listModels()
    const saved = mergeCompatibleModelMetadata({ modelId: 'multiple', nickname: 'My local model', type: 'image' }, multiple)
    const option = manualImageModelToOption(saved)
    expect(option.displayName).toBe('My local model')
    expect(option.capabilities).toEqual({ aspectRatio: { values: ['3:2'] }, inputReferences: { min: 0, max: 4 } })
    expect(supportsImageReferenceInput({ provider: 'local', modelId: saved.modelId }, option.capabilities, option.vendorMetadata)).toBe(true)
    expect(manualImageModelToOption(single).capabilities?.inputReferences?.max).toBe(1)
    expect(manualImageModelToOption(maskOnly).capabilities?.inputReferences).toBeFalsy()
    const imageModel = new CustomOpenAI({ ...options, model: saved }, dependencies)
    await expect(imageModel.paint({ prompt: 'Test edit', num: 1, aspectRatio: '3:2', images: [image, image] })).resolves.toEqual([image.imageUrl])
    await expect(new CustomOpenAI({ ...options, model: single }, dependencies)
      .paint({ prompt: 'Too many images', num: 1, images: [image, image] })).rejects.toThrow('number of input images')
    expect(dependencies.request.apiRequest).toHaveBeenCalledTimes(2)
  })

  it('sends an extended catalog level in the Responses wire format', async () => {
    const dependencies = createDependencies()
    const bodies: Record<string, unknown>[] = []
    vi.mocked(dependencies.request.apiRequest).mockImplementation(async (request) => {
      bodies.push(JSON.parse(String(request.body)))
      return Response.json({
        id: 'resp_local', object: 'response', created_at: 1, model: 'local-reasoner', status: 'completed',
        output: [{
          id: 'msg_local', type: 'message', role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text: 'Done', annotations: [] }],
        }],
        usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
      })
    })
    const providerId = 'custom-local-responses'
    const model: ProviderModelInfo = { ...reasoningModel('local-reasoner'), apiStyle: 'openai-responses', providerId, reasoningEffortOverride: ['deliberate'] }
    const server = new CustomOpenAIResponses({ model, apiHost: 'http://127.0.0.1:8780', apiPath: '/v1/responses', apiKey: '', stream: false }, dependencies)
    await server.chat([{ role: 'user', content: 'Reply with Done' }], {
      providerOptions: getReasoningProviderOptions(providerId, model, 'catalog:deliberate'),
    })
    expect(bodies[0]).toMatchObject({ reasoning: { effort: 'deliberate' }, store: false })
    expect(bodies[0]).not.toHaveProperty('reasoning_effort')
  })

  it.each([ModelProviderEnum.Ollama, ModelProviderEnum.LMStudio, 'local-provider'])(
    'sends the selected effort to the local HTTP endpoint for %s',
    async (providerId) => {
      const dependencies = createDependencies()
      const bodies: Record<string, unknown>[] = []
      vi.mocked(dependencies.request.apiRequest).mockImplementation(async (request) => {
        bodies.push(JSON.parse(String(request.body)))
        return new Response(JSON.stringify({
          id: 'local-completion', object: 'chat.completion', created: 1, model: 'local-reasoner',
          choices: [{ index: 0, message: { role: 'assistant', content: 'Done' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
        }), { headers: { 'content-type': 'application/json' } })
      })
      const model: ProviderModelInfo = { ...reasoningModel('local-reasoner'), apiStyle: 'openai', providerId }
      const server = providerId === ModelProviderEnum.Ollama
        ? new Ollama({ model, ollamaHost: 'http://127.0.0.1:11434', stream: false }, dependencies)
        : providerId === ModelProviderEnum.LMStudio
          ? new LMStudio({ model, apiHost: 'http://127.0.0.1:1234', stream: false }, dependencies)
          : new CustomOpenAI({ model, apiHost: 'http://127.0.0.1:1234', apiPath: '/v1/chat/completions', apiKey: '', stream: false }, dependencies)
      for (const level of ['default', 'high', 'off'] as const) {
        await server.chat([{ role: 'user', content: 'Reply with Done' }], {
          providerOptions: getReasoningProviderOptions(providerId, model, level),
        })
      }
      expect(bodies.map(body => body.reasoning_effort)).toEqual([undefined, 'high', 'none'])
      expect(bodies.some(body => 'venice_parameters' in body)).toBe(false)
    }
  )

  it('replays assistant reasoning alongside tool calls using the Ollama wire field', async () => {
    const { model, requests } = createRecordingOllama()
    const result = await model.exposeChatModel().doGenerate({
      prompt: [
        { role: 'user', content: [{ type: 'text', text: 'Read the attachment' }] },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'I need to read the file' },
            { type: 'tool-call', toolCallId: 'call-1', toolName: 'read_file', input: { path: 'input.txt' } },
          ],
        },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: 'call-1',
              toolName: 'read_file',
              output: { type: 'text', value: 'File contents' },
            },
          ],
        },
      ],
    })
    expect(requests[0]?.messages).toEqual([
      { role: 'user', content: 'Read the attachment' },
      {
        role: 'assistant',
        content: null,
        reasoning: 'I need to read the file',
        tool_calls: [
          { id: 'call-1', type: 'function', function: { name: 'read_file', arguments: '{"path":"input.txt"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call-1', content: 'File contents' },
    ])
    expect(result.content).toContainEqual(expect.objectContaining({ type: 'text', text: 'The answer' }))
    expect(result.content).toContainEqual(expect.objectContaining({ type: 'reasoning', text: 'Checked the file' }))
  })

  it('replays stored assistant reasoning when an Ollama tool exchange resumes from saved messages', async () => {
    const { model, requests } = createRecordingOllama()
    const storedMessages: Message[] = [
      { id: 'user-1', role: 'user', contentParts: [{ type: 'text', text: 'Read the attachment' }] },
      {
        id: 'assistant-1',
        role: 'assistant',
        contentParts: [
          { type: 'reasoning', text: 'I need to read the file' },
          {
            type: 'tool-call',
            state: 'result',
            toolCallId: 'call-1',
            toolName: 'read_file',
            args: { path: 'input.txt' },
            result: 'File contents',
          },
        ],
      },
    ]
    const messages = await convertToModelMessages(storedMessages, async () => null, {
      modelSupportVision: false,
      ...resolveReasoningReplayPolicy(ModelProviderEnum.Ollama, { modelId: 'qwen3.5:9b', apiStyle: model.apiStyle }),
    })
    await generateText({ model: model.exposeChatModel(), messages })
    expect(requests[0]?.messages).toContainEqual(
      expect.objectContaining({ role: 'assistant', reasoning: 'I need to read the file' })
    )
  })

  it('adds summarized display to Claude thinking requests before fetch', async () => {
    let requestBody: unknown
    const baseFetch: typeof globalThis.fetch = (_input, init) => {
      requestBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      return Promise.resolve(new Response('{}'))
    }
    const claude = new Claude(
      {
        claudeApiKey: 'test-key',
        claudeApiHost: 'https://api.anthropic.com/v1',
        model: reasoningModel('claude-sonnet-4-6'),
        customFetch: baseFetch,
      },
      createDependencies()
    )

    const wrappedFetch = (claude as unknown as ClaudeFetchHarness).createFetch()
    await wrappedFetch?.('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        thinking: {
          type: 'enabled',
          budget_tokens: 1024,
        },
      }),
    })

    expect(requestBody).toEqual({
      thinking: {
        type: 'enabled',
        budget_tokens: 1024,
        display: 'summarized',
      },
    })
  })

  it('binds the default global fetch when wrapping Claude requests', async () => {
    let fetchThis: unknown
    const globalFetch = function (this: unknown, _input: RequestInfo | URL, _init?: RequestInit) {
      fetchThis = this
      return Promise.resolve(new Response('{}'))
    } as typeof globalThis.fetch
    vi.stubGlobal('fetch', globalFetch)
    try {
      const claude = new Claude(
        {
          claudeApiKey: 'test-key',
          claudeApiHost: 'https://api.anthropic.com/v1',
          model: reasoningModel('claude-sonnet-4-6'),
        },
        createDependencies()
      )

      const wrappedFetch = (claude as unknown as ClaudeFetchHarness).createFetch()
      await wrappedFetch?.('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        body: JSON.stringify({}),
      })

      expect(fetchThis).toBe(globalThis)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('converts Claude Opus 4.8 effort requests to adaptive summarized thinking before fetch', async () => {
    let requestBody: unknown
    const baseFetch: typeof globalThis.fetch = (_input, init) => {
      requestBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      return Promise.resolve(new Response('{}'))
    }
    const claude = new Claude(
      {
        claudeApiKey: 'test-key',
        claudeApiHost: 'https://api.anthropic.com/v1',
        model: reasoningModel('claude-opus-4-8'),
        customFetch: baseFetch,
      },
      createDependencies()
    )

    const wrappedFetch = (claude as unknown as ClaudeFetchHarness).createFetch()
    await wrappedFetch?.('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        output_config: {
          effort: 'high',
        },
      }),
    })

    expect(requestBody).toEqual({
      output_config: {
        effort: 'high',
      },
      thinking: {
        type: 'adaptive',
        display: 'summarized',
      },
    })
  })

  it('omits deprecated sampling parameters from Claude Opus 5 requests', async () => {
    let requestBody: Record<string, unknown> | undefined
    const baseFetch: typeof globalThis.fetch = (_input, init) => {
      requestBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      return Promise.resolve(
        new Response(
          JSON.stringify({
            type: 'message',
            id: 'msg_test',
            model: 'claude-opus-5',
            content: [{ type: 'text', text: 'ok' }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
          { headers: { 'content-type': 'application/json' } }
        )
      )
    }
    const claude = new TestClaude(
      {
        claudeApiKey: 'test-key',
        claudeApiHost: 'https://api.anthropic.com/v1',
        model: reasoningModel('claude-opus-5'),
        temperature: 0.7,
        topP: 0.9,
        maxOutputTokens: 128,
        customFetch: baseFetch,
      },
      createDependencies()
    )
    const callSettings = claude.exposeCallSettings({})
    const request = {
      prompt: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'Hello' }] }],
      temperature: callSettings.temperature,
      topP: 0.9,
      topK: 5,
      maxOutputTokens: callSettings.maxOutputTokens,
      providerOptions: callSettings.providerOptions,
    } satisfies LanguageModelV4CallOptions

    expect(callSettings.temperature).toBe(0.7)
    await claude.exposeChatModel().doGenerate(request)

    expect(requestBody).toMatchObject({ model: 'claude-opus-5', max_tokens: 128 })
    expect(requestBody).not.toHaveProperty('temperature')
    expect(requestBody).not.toHaveProperty('top_p')
    expect(requestBody).not.toHaveProperty('top_k')
  })

  it.each(['deepseek-v4-pro', 'deepseek-flash'])(
    'passes %s thinking toggle and official effort levels to provider options',
    (modelId) => {
      const deepseek = new TestDeepSeek(
        {
          apiKey: 'test-key',
          model: reasoningModel(modelId),
          temperature: 0.7,
          topP: 0.9,
        },
        createDependencies()
      )

      const defaultThinking = deepseek.exposeCallSettings({})
      const enabled = deepseek.exposeCallSettings({
        providerOptions: {
          deepseek: {
            thinking: {
              type: 'enabled',
            },
            reasoningEffort: 'max',
          },
        },
      })
      const disabled = deepseek.exposeCallSettings({
        providerOptions: {
          deepseek: {
            thinking: {
              type: 'disabled',
            },
          },
        },
      })

      expect(defaultThinking.temperature).toBeUndefined()
      expect(defaultThinking.topP).toBeUndefined()
      expect(enabled.temperature).toBeUndefined()
      expect(enabled.topP).toBeUndefined()
      expect(enabled.providerOptions).toEqual({
        deepseek: {
          thinking: {
            type: 'enabled',
          },
          reasoningEffort: 'max',
        },
      })
      expect(disabled.temperature).toBe(0.7)
      expect(disabled.topP).toBe(0.9)
      expect(disabled.providerOptions).toEqual({
        deepseek: {
          thinking: {
            type: 'disabled',
          },
        },
      })
    }
  )

  it('passes OpenRouter reasoning effort and response inclusion options to provider options', () => {
    const openrouter = new TestOpenRouter(
      {
        apiKey: 'test-key',
        model: reasoningModel('deepseek/deepseek-v4-pro'),
      },
      createDependencies()
    )

    const settings = openrouter.exposeCallSettings({
      providerOptions: {
        openrouter: {
          reasoning: {
            effort: 'high',
            exclude: false,
          },
        },
      },
    })

    expect(settings.providerOptions).toEqual({
      openrouter: {
        reasoning: {
          effort: 'high',
          exclude: false,
        },
      },
    })
  })

  it('keys Qwen thinking options by provider name for OpenAI-compatible extra body', () => {
    const qwen = new TestQwen(
      {
        name: 'Qwen',
        apiKey: 'test-key',
        apiHost: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: reasoningModel('qwen3.7-max'),
      },
      createDependencies()
    )

    const settings = qwen.exposeCallSettings({
      providerOptions: {
        openaiCompatible: {
          enable_thinking: true,
          thinking_budget: 8192,
        },
      },
    })

    expect(settings.providerOptions).toEqual({
      openaiCompatible: {
        enable_thinking: true,
        thinking_budget: 8192,
      },
      Qwen: {
        enable_thinking: true,
        thinking_budget: 8192,
      },
    })
  })

  it('strips reasoning provider options when reasoning control does not support the model', () => {
    // qwen-max is not in the hard-coded reasoning list, even though the model carries a
    // (stale/unreliable) 'reasoning' capability flag. The gate must rely on provider + id.
    const qwen = new TestQwen(
      {
        name: 'Qwen',
        apiKey: 'test-key',
        apiHost: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: nonReasoningQwenModel('qwen-max'),
      },
      createDependencies()
    )

    const settings = (qwen as unknown as ResolveCallSettingsHarness).resolveCallSettings({
      providerOptions: {
        openaiCompatible: {
          enable_thinking: true,
          thinking_budget: 8192,
        },
      },
    })

    expect(settings.providerOptions).toBeUndefined()
  })

  it('keeps reasoning provider options for models supported by provider + model-id', () => {
    // qwen3.7-max matches the hard-coded reasoning list despite lacking the capability flag.
    const qwen = new TestQwen(
      {
        name: 'Qwen',
        apiKey: 'test-key',
        apiHost: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: supportedQwenModel('qwen3.7-max'),
      },
      createDependencies()
    )

    const settings = (qwen as unknown as ResolveCallSettingsHarness).resolveCallSettings({
      providerOptions: {
        openaiCompatible: {
          enable_thinking: true,
          thinking_budget: 8192,
        },
      },
    })

    expect(settings.providerOptions).toEqual({
      openaiCompatible: {
        enable_thinking: true,
        thinking_budget: 8192,
      },
      Qwen: {
        enable_thinking: true,
        thinking_budget: 8192,
      },
    })
  })

  it('strips stale OpenAI reasoning effort for non-reasoning gpt-5-chat models', () => {
    // gpt-5-chat* are non-reasoning models; @ai-sdk/openai forwards reasoningEffort
    // as reasoning_effort unconditionally and upstream rejects it ("Unrecognized
    // request argument supplied: reasoning_effort"). The request edge must strip
    // options persisted before the capability turned off.
    const openai = new OpenAI(
      {
        apiKey: 'test-key',
        apiHost: 'https://api.openai.com/v1',
        model: {
          modelId: 'gpt-5-chat-latest',
          type: 'chat',
          capabilities: ['reasoning'], // registry metadata is wrong for this model; the gate must ignore it
          providerId: 'openai',
        },
        dalleStyle: 'vivid',
        injectDefaultMetadata: false,
        useProxy: false,
      },
      createDependencies()
    )

    const settings = (openai as unknown as ResolveCallSettingsHarness).resolveCallSettings({
      providerOptions: {
        openai: {
          reasoningEffort: 'medium',
          forceReasoning: true,
        },
      },
    })

    expect(settings.providerOptions).toBeUndefined()
  })

  it('keeps OpenAI reasoning effort for GPT-5 reasoning models', () => {
    const openai = new OpenAI(
      {
        apiKey: 'test-key',
        apiHost: 'https://api.openai.com/v1',
        model: {
          modelId: 'gpt-5.5',
          type: 'chat',
          capabilities: ['reasoning'],
          providerId: 'openai',
        },
        dalleStyle: 'vivid',
        injectDefaultMetadata: false,
        useProxy: false,
      },
      createDependencies()
    )

    const settings = (openai as unknown as ResolveCallSettingsHarness).resolveCallSettings({
      providerOptions: {
        openai: {
          reasoningEffort: 'medium',
        },
      },
    })

    expect(settings.providerOptions).toEqual({
      openai: {
        reasoningEffort: 'medium',
      },
    })
  })

  it('forwards only wire-compatible reasoning options for custom OpenAI providers', () => {
    const customOpenAI = new CustomOpenAI(
      {
        apiKey: 'test-key',
        apiHost: 'https://example.com/v1',
        apiPath: '/chat/completions',
        model: {
          modelId: 'gpt-5.1',
          type: 'chat',
          apiStyle: 'openai',
          providerId: 'custom-provider-test',
        },
      },
      createDependencies()
    )

    const settings = (customOpenAI as unknown as ResolveCallSettingsHarness).resolveCallSettings({
      providerOptions: {
        openai: {
          reasoningEffort: 'high',
          forceReasoning: true,
          reasoningSummary: 'auto',
          include: ['reasoning.encrypted_content'],
        },
        openaiCompatible: {
          enable_thinking: true,
          thinking_budget: 8192,
        },
      },
    })

    expect(settings.providerOptions).toEqual({
      openaiCompatible: { reasoningEffort: 'high' },
      'Custom OpenAI': { reasoningEffort: 'high' },
    })
  })

  it('leaves reasoning provider options untouched when the provider id is unknown', () => {
    // Defensive default: without a provider id we cannot positively classify support,
    // so options must pass through unchanged.
    const qwen = new TestQwen(
      {
        name: 'Qwen',
        apiKey: 'test-key',
        apiHost: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: { modelId: 'qwen-max', type: 'chat' },
      },
      createDependencies()
    )

    const settings = (qwen as unknown as ResolveCallSettingsHarness).resolveCallSettings({
      providerOptions: {
        openaiCompatible: {
          enable_thinking: true,
          thinking_budget: 8192,
        },
      },
    })

    expect(settings.providerOptions).toEqual({
      openaiCompatible: {
        enable_thinking: true,
        thinking_budget: 8192,
      },
      Qwen: {
        enable_thinking: true,
        thinking_budget: 8192,
      },
    })
  })

  it('omits pinned Kimi sampling parameters at the request edge', () => {
    const openai = new OpenAI(
      {
        apiKey: 'test-key',
        apiHost: 'https://api.moonshot.cn/v1',
        model: {
          modelId: 'kimi-k3',
          type: 'chat',
          capabilities: ['reasoning', 'tool_use', 'vision'],
          providerId: 'moonshot-cn',
        },
        dalleStyle: 'vivid',
        temperature: 0.7,
        topP: 1,
        maxOutputTokens: 4096,
        injectDefaultMetadata: false,
        useProxy: false,
      },
      createDependencies()
    )

    const settings = (openai as unknown as ResolveCallSettingsHarness).resolveCallSettings({})

    expect(settings.temperature).toBeUndefined()
    expect(settings.topP).toBeUndefined()
    expect(settings.maxOutputTokens).toBe(4096)
  })

  it('keeps sampling parameters for Moonshot models that accept them', () => {
    const openai = new OpenAI(
      {
        apiKey: 'test-key',
        apiHost: 'https://api.moonshot.cn/v1',
        model: {
          modelId: 'moonshot-v1-8k',
          type: 'chat',
          providerId: 'moonshot-cn',
        },
        dalleStyle: 'vivid',
        temperature: 0.7,
        topP: 1,
        maxOutputTokens: 4096,
        injectDefaultMetadata: false,
        useProxy: false,
      },
      createDependencies()
    )

    const settings = (openai as unknown as ResolveCallSettingsHarness).resolveCallSettings({})

    expect(settings.temperature).toBe(0.7)
    expect(settings.topP).toBe(1)
    expect(settings.maxOutputTokens).toBe(4096)
  })

  it('omits pinned Kimi sampling parameters for aggregator model ids', () => {
    const openrouter = new TestOpenRouter(
      {
        apiKey: 'test-key',
        model: {
          modelId: 'moonshotai/kimi-k3',
          type: 'chat',
          capabilities: ['reasoning'],
          providerId: 'openrouter',
        },
        temperature: 0.7,
        topP: 0.9,
      },
      createDependencies()
    )

    const settings = (openrouter as unknown as ResolveCallSettingsHarness).resolveCallSettings({})

    expect(settings.temperature).toBeUndefined()
    expect(settings.topP).toBeUndefined()
  })

  it('keeps sampling parameters for locally hosted Kimi models', () => {
    const ollama = new Ollama(
      {
        ollamaHost: 'http://127.0.0.1:11434',
        model: {
          modelId: 'kimi-k2:1t',
          type: 'chat',
          providerId: 'ollama',
        },
        temperature: 0.2,
        topP: 0.8,
      },
      createDependencies()
    )

    const settings = (ollama as unknown as ResolveCallSettingsHarness).resolveCallSettings({})

    expect(settings.temperature).toBe(0.2)
    expect(settings.topP).toBe(0.8)
  })
})
