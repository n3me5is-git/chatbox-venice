import { describe, expect, it, vi } from 'vitest'
import { DeepSeekTools, type DeepSeekToolTransport } from './deepseek-tools'

function formFieldNames(body: FormData): string[] {
  const fields: string[] = []
  body.forEach((_value, key) => fields.push(key))
  return fields
}

function fixture() {
  const request = vi.fn<DeepSeekToolTransport>()
  return { request, tools: new DeepSeekTools('fixture-key', request) }
}

describe('DeepSeek tools', () => {
  it('uses the dedicated search endpoint and validates returned links', async () => {
    const { request, tools } = fixture()
    request.mockResolvedValueOnce(Response.json({ results: [
      { url: 'https://example.com/a', title: 'Result', snippet: 'Relevant passage' },
      { url: 'javascript:alert(1)', title: 'Invalid address' },
    ] }))
    const signal = new AbortController().signal
    await expect(tools.search('😀'.repeat(140), signal)).resolves.toEqual([
      { title: 'Result', link: 'https://example.com/a', snippet: 'Relevant passage' },
    ])
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://api.deepseek.com/v1/tools/search',
      headers: { Authorization: 'Bearer fixture-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '😀'.repeat(128), count: 8 }),
      retry: 0,
      signal,
    }))
  })

  it('fetches readable content and rejects URLs with credentials before sending', async () => {
    const { request, tools } = fixture()
    await expect(tools.readPage('https://user:password@example.com')).rejects.toThrow('valid HTTP')
    expect(request).not.toHaveBeenCalled()
    request.mockResolvedValueOnce(Response.json({ content: '# Page contents' }))
    await expect(tools.readPage('https://example.com/')).resolves.toEqual({
      url: 'https://example.com/', title: 'example.com', content: '# Page contents',
    })
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://api.deepseek.com/v1/tools/fetch' }))
  })

  it('extracts ordered OCR pages and reports incomplete output', async () => {
    const { request, tools } = fixture()
    const file = new File(['fixture'], 'test.pdf', { type: 'application/pdf' })
    request.mockResolvedValueOnce(Response.json({ pages: [
      { index: 1, text: 'Second page' },
      { index: 0, text: '<｜ref｜>Title<｜/ref｜><｜box｜>[[0,0,10,10]]<｜/box｜>' },
    ] }))
    await expect(tools.extract(file)).resolves.toBe('Title\n\nSecond page')
    const input = request.mock.calls[0][0]
    expect(input.url).toBe('https://api.deepseek.com/v1/tools/ocr')
    expect(formFieldNames(input.body as FormData)).toEqual(['purpose', 'file'])
    expect((input.body as FormData).get('purpose')).toBe('text_recognition')
    request.mockResolvedValueOnce(Response.json({ pages: [{ index: 0, text: 'Cut off', finish_reason: 'length' }] }))
    await expect(tools.extract(file)).rejects.toThrow('cut off')
  })

  it('uploads only the audio file for ASR and exposes HTTP status without the response contents', async () => {
    const { request, tools } = fixture()
    const file = new File(['fixture'], 'recording.ogg', { type: 'audio/ogg' })
    request.mockResolvedValueOnce(Response.json({ text: 'Dettatura' }))
    await expect(tools.transcribe(file)).resolves.toBe('Dettatura')
    const input = request.mock.calls[0][0]
    expect(input.url).toBe('https://api.deepseek.com/v1/tools/asr')
    expect(formFieldNames(input.body as FormData)).toEqual(['file'])
    request.mockResolvedValueOnce(new Response('fixture-key private input', { status: 429 }))
    await expect(tools.transcribe(file)).rejects.toMatchObject({
      status: 429, message: 'DeepSeek request failed (HTTP {{status}}).',
    })
    expect(request).toHaveBeenCalledTimes(2)
  })
})
