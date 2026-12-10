import { afterEach, expect, it, vi } from 'vitest'
import { awaitGenerationInteraction, setGenerationInteractionReady } from './generation-interaction'

afterEach(() => setGenerationInteractionReady(true))

it('waits for unlock without showing a new prompt over the lock screen', async () => {
  setGenerationInteractionReady(false)
  const prompt = vi.fn(async () => 'approved')
  const result = awaitGenerationInteraction(prompt)
  await Promise.resolve()
  expect(prompt).not.toHaveBeenCalled()
  setGenerationInteractionReady(true)
  expect(await result).toBe('approved')
  expect(prompt).toHaveBeenCalledOnce()
})

it('reopens a prompt dismissed by app lock without treating it as a refusal', async () => {
  let dismiss!: (value: string) => void
  const prompt = vi.fn(async () => 'answer')
  prompt.mockImplementationOnce(() => new Promise(resolve => { dismiss = resolve }))
  const result = awaitGenerationInteraction(prompt)
  await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce())
  setGenerationInteractionReady(false)
  dismiss('dismissed')
  await Promise.resolve()
  expect(prompt).toHaveBeenCalledOnce()
  setGenerationInteractionReady(true)
  expect(await result).toBe('answer')
  expect(prompt).toHaveBeenCalledTimes(2)
})

it('still honors explicit cancellation while locked', async () => {
  setGenerationInteractionReady(false)
  const prompt = vi.fn()
  const controller = new AbortController()
  const result = awaitGenerationInteraction(prompt, controller.signal)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(prompt).not.toHaveBeenCalled()
})
