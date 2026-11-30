import { createDeepSeekTools, rethrowDeepSeekToolError } from '@/packages/deepseek-tools'
import WebSearch from './base'

export class DeepSeekSearch extends WebSearch {
  override supportsParseLink = true
  private readonly tools: ReturnType<typeof createDeepSeekTools>

  constructor(apiKey: string) {
    super()
    this.tools = createDeepSeekTools(apiKey)
  }

  async search(query: string, signal?: AbortSignal) {
    return { items: await this.tools.search(query, signal).catch(rethrowDeepSeekToolError) }
  }

  override parseLink(url: string, signal?: AbortSignal) {
    return this.tools.readPage(url, signal).catch(rethrowDeepSeekToolError)
  }
}
