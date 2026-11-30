import {forkT as ft} from '@/i18n/fork'
import { veniceCredentialRevision } from '@/packages/venice/models'
import { cachified } from '@epic-web/cachified'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import type { SearchResultItem } from '@shared/types'
import { truncate } from 'lodash'
import platform from '@/platform'
import { getExtensionSettings, getLanguage, getLicenseKey } from '@/stores/settingActions'
import { settingsStore } from '@/stores/settingsStore'
import { ChatboxAIAPIError } from '../../../shared/models/errors'
import type WebSearch from './base'
import { BingSearch } from './bing'
import { BingNewsSearch } from './bing-news'
import { BochaSearch } from './bocha'
import { DeepSeekSearch } from './deepseek'
import { VeniceSearch } from './venice'
import type { VeniceSearchEngine } from '@shared/web-search-tool'
import { ChatboxSearch } from './chatbox-search'
import { QueritSearch } from './querit'
import { normalizeSearxngBaseUrl, SearxngSearch } from './searxng'
import { TavilySearch } from './tavily'

const MAX_CONTEXT_ITEMS = 10

// 根据配置的搜索提供方来选择搜索服务
function getSearchProviders(veniceEngine?: VeniceSearchEngine) {
  const settings = getExtensionSettings()
  const licenseKey = getLicenseKey()

  const selectedProviders: WebSearch[] = []
  const provider = settings.webSearch.provider
  const language = getLanguage()

  switch (provider) {
    case 'deepseek': {
      const key = settingsStore.getState().getSettings().providers?.deepseek?.apiKey?.trim()
      if (!key) throw new Error(ft('Configure the DeepSeek API key in provider settings.'))
      selectedProviders.push(new DeepSeekSearch(key))
      break
    }
    case 'venice': {
      const configured = settingsStore.getState().getSettings().providers?.venice
      if (!configured?.apiKey || configured.venice?.enabled === false) throw new Error(ft('Configure and enable Venice in provider settings.'))
      selectedProviders.push(new VeniceSearch(configured.apiKey, configured.apiHost, veniceEngine || settings.webSearch.veniceSearchProvider || 'brave'))
      break
    }
    case 'build-in':
      if (!licenseKey) {
        throw ChatboxAIAPIError.fromCodeName(
          'chatbox_search_license_key_required',
          'chatbox_search_license_key_required'
        )
      }
      selectedProviders.push(new ChatboxSearch(licenseKey))
      break
    case 'bing':
      selectedProviders.push(new BingSearch())
      if (language !== 'zh-Hans' && platform.type !== 'mobile') {
        selectedProviders.push(new BingNewsSearch()) // 国内和移动端容易被重定向到 Bing 首页
      }
      break
    case 'tavily':
      if (!settings.webSearch.tavilyApiKey) {
        throw ChatboxAIAPIError.fromCodeName('tavily_api_key_required', 'tavily_api_key_required')
      }
      selectedProviders.push(new TavilySearch(settings.webSearch.tavilyApiKey))
      break
    case 'bocha':
      if (!settings.webSearch.bochaApiKey) {
        throw ChatboxAIAPIError.fromCodeName('bocha_api_key_required', 'bocha_api_key_required')
      }
      selectedProviders.push(new BochaSearch(settings.webSearch.bochaApiKey))
      break
    case 'querit':
      if (!settings.webSearch.queritApiKey) {
        throw ChatboxAIAPIError.fromCodeName('querit_api_key_required', 'querit_api_key_required')
      }
      selectedProviders.push(
        new QueritSearch(
          settings.webSearch.queritApiKey,
          settings.webSearch.queritMaxResults,
          settings.webSearch.queritTimeRange
        )
      )
      break
    case 'searxng': {
      const searxngBaseUrl = normalizeSearxngBaseUrl(settings.webSearch.searxngBaseUrl ?? '')
      if (!searxngBaseUrl) {
        throw ChatboxAIAPIError.fromCodeName('searxng_base_url_required', 'searxng_base_url_required')
      }
      selectedProviders.push(new SearxngSearch(searxngBaseUrl))
      break
    }
    default:
      throw new Error(`Unsupported search provider: ${provider}`)
  }

  return selectedProviders
}

async function _searchRelatedResults(query: string, signal?: AbortSignal, veniceEngine?: VeniceSearchEngine) {
  const providers = getSearchProviders(veniceEngine)
  const results = await Promise.all(
    providers.map(async (provider) => {
      try {
        const result = await provider.search(query, signal)
        console.debug(`web search result for "${query}":`, result.items)
        return { result }
      } catch (err) {
        console.error(err)
        return { error: err }
      }
    })
  )

  const successfulResults = results.flatMap((entry) => (entry.result ? [entry.result] : []))
  if (successfulResults.length === 0) {
    throw results[0]?.error ?? new Error('Web search failed')
  }

  const items: SearchResultItem[] = []

  // add items in turn
  let i = 0
  let hasMore = false
  do {
    hasMore = false
    for (const result of successfulResults) {
      const item = result.items[i]
      if (item) {
        hasMore = true
        items.push(item)
      } else {
      }
    }
    i++
  } while (hasMore && items.length < MAX_CONTEXT_ITEMS)

  console.debug('web search items', items)

  return items.map((item) => ({
    title: item.title,
    snippet: truncate(item.snippet, { length: 150 }),
    link: item.link,
  }))
}

export async function testWebSearchConnection(signal?: AbortSignal): Promise<void> {
  await _searchRelatedResults('Chatbox', signal)
}

const cache = new Map()

export const webSearchExecutor = async (
  { query }: { query: string },
  { abortSignal, veniceSearchProvider }: { abortSignal?: AbortSignal; veniceSearchProvider?: VeniceSearchEngine }
) => {
  const webSearch = getExtensionSettings().webSearch
  const provider = webSearch.provider
  if (veniceSearchProvider && provider !== 'venice') throw new Error(ft('Venice is no longer the configured web search provider. Select Venice again before using this tool.'))
  const engine = veniceSearchProvider || webSearch.veniceSearchProvider || 'brave'
  let cacheIdentity: string = provider
  if (provider === 'deepseek') {
    const key = settingsStore.getState().getSettings().providers?.deepseek?.apiKey?.trim() ?? ''
    cacheIdentity = `deepseek:${bytesToHex(sha256(key))}`
  } else if (provider === 'searxng') {
    cacheIdentity = `${provider}:${normalizeSearxngBaseUrl(webSearch.searxngBaseUrl ?? '')}`
  } else if (provider === 'venice') {
    const saved = settingsStore.getState().getSettings().providers?.venice
    const raw = settingsStore.getState().providers?.venice
    cacheIdentity = `${provider}:${saved?.apiHost}:${engine}:${veniceCredentialRevision(raw?.apiHost, raw?.apiKey)}`
  }
  const searchResults = await cachified({
    cache,
    key: `search-context:${cacheIdentity}:${query}`,
    ttl: 1000 * 60 * 5,
    getFreshValue: () => _searchRelatedResults(query, abortSignal, veniceSearchProvider),
  })
  return { query, searchResults }
}

/**
 * Single source of truth: which configured providers offer the parse_link tool.
 * Keep in sync with the provider classes' `supportsParseLink` flags.
 */
export const PROVIDERS_WITH_PARSE_LINK: ReadonlySet<string> = new Set(['build-in', 'tavily', 'deepseek'])

/**
 * Returns the first configured search provider that supports parseLink.
 * Throws the underlying provider error (e.g. missing API key) — caller decides how to handle.
 */
export function getParseLinkProvider(): WebSearch | null {
  const providers = getSearchProviders()
  return providers.find((p) => p.supportsParseLink) ?? null
}

export type { SearchResultItem }
