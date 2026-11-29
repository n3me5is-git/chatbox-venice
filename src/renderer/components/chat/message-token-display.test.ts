import { expect, it } from 'vitest'
import { MessageSchema } from '@shared/types/session'
import { getVeniceCostDisplay } from './message-token-display'

const message = MessageSchema.parse({
  id: 'reply', role: 'assistant', aiProvider: 'venice', finishReason: 'stop',
  contentParts: [{ type: 'text', text: 'Answer' }],
  usage: { totalTokens: 14, veniceBilling: { usd: 0, diem: 0.000006, complete: true } },
})

it('shows a small DIEM charge as USD equivalent after loading the saved reply', () => {
  expect(getVeniceCostDisplay(message, 'en-US')).toEqual({ equivalent: '$0.000006', usd: '$0.00', diem: '0.000006' })
})

it('omits the cost for old, incomplete, streaming or non-Venice replies', () => {
  expect(getVeniceCostDisplay({ ...message, usage: { totalTokens: 14 } })).toBeUndefined()
  expect(getVeniceCostDisplay({ ...message, usage: { veniceBilling: { usd: 0.1, diem: 0, complete: false } } })).toBeUndefined()
  expect(getVeniceCostDisplay({ ...message, generating: true })).toBeUndefined()
  expect(getVeniceCostDisplay({ ...message, aiProvider: 'openai' })).toBeUndefined()
})
