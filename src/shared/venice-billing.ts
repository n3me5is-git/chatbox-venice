import type { MessageUsage } from './types/session'

export type VeniceCharge = { usd: number; diem: number }

export function veniceCharge(value: unknown): VeniceCharge | undefined {
  if (!value || typeof value !== 'object') return
  const { usd, diem } = value as Partial<VeniceCharge>
  const valid = (amount: unknown) => typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
  if (usd === undefined && diem === undefined || usd !== undefined && !valid(usd) || diem !== undefined && !valid(diem)) return
  return { usd: usd ?? 0, diem: diem ?? 0 }
}

export function addVeniceStep(previous: MessageUsage | undefined, step: MessageUsage | undefined, charge: VeniceCharge | undefined): MessageUsage {
  const before = previous?.veniceBilling
  const total: MessageUsage = { ...previous, veniceBilling: {
    usd: (before?.usd ?? 0) + (charge?.usd ?? 0),
    diem: (before?.diem ?? 0) + (charge?.diem ?? 0),
    complete: (before?.complete ?? !previous) && !!charge,
  } }
  for (const key of ['inputTokens', 'outputTokens', 'cachedInputTokens', 'reasoningTokens', 'totalTokens'] as const) {
    const amount = step?.[key]
    if (amount !== undefined) total[key] = (previous?.[key] ?? 0) + amount
  }
  return total
}
