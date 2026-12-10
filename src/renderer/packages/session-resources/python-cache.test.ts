import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { addPythonPackages, cachedPythonRuntime, clearPythonRuntime, installPythonRuntime, listPythonPackages } from './python-cache'

const fixtures = vi.hoisted(async () => {
  const { createHash } = await import('node:crypto')
  const bytes = (text: string) => new TextEncoder().encode(text)
  const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
  const files: Record<string, Uint8Array> = {}
  const packages = Object.fromEntries(['base', 'alpha', 'beta'].map(name => {
    const file_name = name + '.whl'
    files[file_name] = bytes('fixture ' + name)
    return [name, { name, version: '1.0', file_name, sha256: sha(files[file_name]), depends: name === 'base' ? [] : ['base'], imports: [name + '_module'] }]
  }))
  files['pyodide-lock.json'] = bytes(JSON.stringify({ info: { python: '3.14' }, packages }))
  return { files, core: { 'pyodide-lock.json': { sha256: sha(files['pyodide-lock.json']), bytes: files['pyodide-lock.json'].length } } }
})

vi.mock('@shared/python-runtime', async importOriginal => ({
  ...await importOriginal<typeof import('@shared/python-runtime')>(),
  PYTHON_CORE_ASSETS: (await fixtures).core,
}))

beforeEach(async () => {
  await clearPythonRuntime()
})

it('discovers pinned import names and merges concurrent additions without redownloading shared dependencies', async () => {
  const { files } = await fixtures
  const download = vi.fn(async (url: string) => new Response(Uint8Array.from(files[new URL(url).pathname.split('/').pop()!]!)))
  vi.stubGlobal('fetch', download)
  try {
    await installPythonRuntime(['base'], new AbortController().signal)
    const catalog = await listPythonPackages('beta_module')
    expect(catalog.packages).toEqual([{ id: 'beta', version: '1.0', imports: ['beta_module'] }])
    const signal = new AbortController().signal
    await Promise.all(['alpha', 'beta'].map(name => addPythonPackages([name], signal, async () => {})))
    expect((await cachedPythonRuntime()).packages).toEqual(['base', 'alpha', 'beta'])
    expect(download.mock.calls.filter(([url]) => url.endsWith('/base.whl'))).toHaveLength(1)
  } finally { vi.unstubAllGlobals() }
})

it('keeps the previous package selection when a download is revoked during verification', async () => {
  const { files } = await fixtures
  let allowed = true
  const download = vi.fn(async (url: string) => {
    const name = new URL(url).pathname.split('/').pop()!
    if (name === 'alpha.whl') allowed = false
    return new Response(Uint8Array.from(files[name]!))
  })
  vi.stubGlobal('fetch', download)
  try {
    const signal = new AbortController().signal
    await installPythonRuntime(['base'], signal)
    await expect(addPythonPackages(['alpha'], signal, async () => {
      if (!allowed) throw new Error('Permission revoked')
    })).rejects.toThrow('Permission revoked')
    expect((await cachedPythonRuntime()).packages).toEqual(['base'])
    await expect(addPythonPackages(['unrecognized'], signal, async () => {})).rejects.toThrow('Unsupported Python package')
  } finally { vi.unstubAllGlobals() }
})
