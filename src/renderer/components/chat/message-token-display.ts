import type { Message } from '@shared/types'
import { isSuccessfulAssistantReply } from '@/stores/session/message-success'

function isPositiveTokenCount(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0
}

export interface MessageTokenDisplay {
  totalTokens: number
  cachedInputTokens?: number
}

export function getVeniceCostDisplay(message: Message, locale?: string) {
  const billing = message.usage?.veniceBilling
  if (message.aiProvider !== 'venice' || !message.finishReason || !isSuccessfulAssistantReply(message) || !billing?.complete) return
  const equivalent = billing.usd + billing.diem
  if (!Number.isFinite(equivalent) || equivalent < 0) return
  const format = new Intl.NumberFormat(locale, { currency: 'USD', style: 'currency', maximumFractionDigits: 10 })
  return { equivalent: format.format(equivalent), usd: format.format(billing.usd),
    diem: new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }).format(billing.diem) }
}

export function getMessageTokenDisplay(message: Message): MessageTokenDisplay | null {
  if (!isSuccessfulAssistantReply(message)) return null

  // A provider-reported total is only presented as consumed after the stream
  // recorded an explicit completion signal. This keeps partial/canceled streams
  // and local estimates from looking like confirmed billing.
  const totalTokens = message.usage?.totalTokens
  if (message.finishReason && isPositiveTokenCount(totalTokens)) {
    const cachedInputTokens = message.usage?.cachedInputTokens
    return {
      totalTokens,
      ...(isPositiveTokenCount(cachedInputTokens) ? { cachedInputTokens } : {}),
    }
  }

  return null
}
