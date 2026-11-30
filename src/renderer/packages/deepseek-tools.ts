import { DeepSeekToolError, DeepSeekTools } from '@shared/services/deepseek-tools'
import { forkT as ft } from '@/i18n/fork'

export function rethrowDeepSeekToolError(error: unknown): never {
  if (error instanceof DeepSeekToolError) {
    throw new Error(ft(error.message, { status: error.status ?? 0 }), { cause: error })
  }
  throw error
}

/** Reuse the host's HTTP transport, including the native Android request path. */
export function createDeepSeekTools(apiKey: string) {
  return new DeepSeekTools(apiKey, async (request) => {
    const { createModelDependencies } = await import('@/adapters')
    return (await createModelDependencies()).request.apiRequest(request)
  })
}
