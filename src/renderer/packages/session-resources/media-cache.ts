import { mediaAssets, mediaEngines, type MediaEngine } from '@shared/session-media'

type CachedEngine = { signature: string; script: Blob; wasm?: Blob }
type Asset = { url: string; bytes: number; sha256: string }
export const MEDIA_CACHE_CHANGED = 'chatbox:media-engine-cache'
const busy = new Set<MediaEngine>()
let opening: Promise<IDBDatabase> | undefined
function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('chatbox-optional-media-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('engines')
    request.onerror = () => {
      opening = undefined
      reject(request.error)
    }
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        opening = undefined
      }
      resolve(request.result)
    }
  }))
}
async function cached(engine: MediaEngine): Promise<CachedEngine | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const request = db.transaction('engines').objectStore('engines').get(engine)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
function signature(engine: MediaEngine) {
  return Object.values(mediaAssets[engine])
    .map((asset) => asset.sha256)
    .join(':')
}
async function write(engine: MediaEngine, value?: CachedEngine, signal?: AbortSignal) {
  const db = await database()
  signal?.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('engines', 'readwrite')
    const abort = () => tx.abort()
    signal?.addEventListener('abort', abort, { once: true })
    const done = () => signal?.removeEventListener('abort', abort)
    tx.oncomplete = () => {
      done()
      resolve()
    }
    tx.onabort = () => {
      done()
      reject(signal?.reason ?? tx.error)
    }
    const store = tx.objectStore('engines')
    if (value) store.put(value, engine)
    else store.delete(engine)
  })
  window.dispatchEvent(new Event(MEDIA_CACHE_CHANGED))
}
export async function mediaRuntimeStatus() {
  return Promise.all(
    mediaEngines.map(async (engine) => {
      const value = await cached(engine)
      const assets = mediaAssets[engine]
      const bytes = Object.values(assets).reduce((total, asset) => total + asset.bytes, 0)
      const installed =
        !!value &&
        value.signature === signature(engine) &&
        value.script.size === assets.script.bytes &&
        (engine !== 'ffmpeg' || value.wasm?.size === mediaAssets.ffmpeg.wasm.bytes)
      return { engine, installed, bytes, stored: !!value }
    })
  )
}
export async function verifyMediaAsset(bytes: Uint8Array<ArrayBuffer>, asset: Asset) {
  if (bytes.length !== asset.bytes) throw Error('Local media download size could not be verified')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== asset.sha256)
    throw Error('Local media download integrity check failed')
  return bytes
}
async function download(asset: Asset, signal: AbortSignal, progress: (increment: number) => void) {
  const response = await fetch(asset.url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal,
  })
  if (!response.ok || !response.body) throw Error('Local media engine download failed')
  const reader = response.body.getReader(),
    data = new Uint8Array(asset.bytes)
  let offset = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      if (offset + value.length > data.length) throw Error('Local media download size could not be verified')
      data.set(value, offset)
      offset += value.length
      progress(value.length)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  if (offset !== data.length) throw Error('Local media download size could not be verified')
  return new Blob([await verifyMediaAsset(data, asset)])
}
export async function installMediaRuntime(engine: MediaEngine, signal: AbortSignal, progress: (ratio: number) => void) {
  if (busy.has(engine)) throw Error('This media engine is already downloading')
  busy.add(engine)
  try {
    const assets = mediaAssets[engine]
    const size = Object.values(assets).reduce((total, asset) => total + asset.bytes, 0)
    let downloaded = 0
    const update = (bytes: number) => {
      downloaded += bytes
      progress(downloaded / size)
    }
    const script = await download(assets.script, signal, update)
    const wasm = engine === 'ffmpeg' ? await download(mediaAssets.ffmpeg.wasm, signal, update) : undefined
    signal.throwIfAborted()
    await write(engine, { signature: signature(engine), script, wasm }, signal)
  } finally {
    busy.delete(engine)
  }
}
export async function clearMediaRuntime(engine: MediaEngine) {
  if (busy.has(engine)) throw Error('This media engine is already downloading')
  await write(engine)
}
export async function loadMediaRuntime(engine: MediaEngine) {
  const value = await cached(engine)
  if (!value || value.signature !== signature(engine))
    throw Error('Download this media engine in workspace settings first')
  const script = await verifyMediaAsset(new Uint8Array(await value.script.arrayBuffer()), mediaAssets[engine].script)
  if (engine === 'mediabunny') return { script }
  if (!value.wasm) throw Error('Download this media engine in workspace settings first')
  const wasm = await verifyMediaAsset(new Uint8Array(await value.wasm.arrayBuffer()), mediaAssets.ffmpeg.wasm)
  return { script, wasm }
}
