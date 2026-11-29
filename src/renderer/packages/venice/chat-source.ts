import { canShareAsset } from '@shared/collaboration'
import { isRagInternal } from '@shared/session-rag-policy'
import { resourceName, type SessionResource } from '@shared/session-resources'
import { installedVaultFor } from '@/packages/vault/runtime'
import { markLocalFile } from '@/packages/local-file-origin'
import { forkT as ft } from '@/i18n/fork'
import platform from '@/platform'

type SourceType = 'image' | 'audio' | 'video' | 'transcription'
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
function supportsSource(mime: string, source: SourceType) {
  if (source === 'image') return imageTypes.has(mime)
  if (source === 'transcription') return /^(audio|video)\//.test(mime)
  return mime.startsWith(source + '/')
}

export async function veniceChatSources(
  sessionId: string, source: SourceType, options: { paths?: string[]; latestTurnId?: string; maximum: number; maxBytes: number }, signal?: AbortSignal,
) {
  if (!options.paths?.length && !options.latestTurnId) return []
  const { listSessionMessageAttachments, listSessionResources, readSessionResource } = await import('@/packages/session-resources/service')
  const items = options.paths?.length ? (await listSessionResources(sessionId, signal)).items :
    await listSessionMessageAttachments(sessionId, options.latestTurnId!, signal)
  const visible = items.filter(item => !isRagInternal(item.path))
  const selected: SessionResource[] = []
  if (options.paths?.length) {
    for (const path of new Set(options.paths)) {
      const matching = visible.filter(item => item.path === path || item.id === path)
      if (matching.length !== 1) throw Error(ft('Choose an exact, available file from this chat.'))
      selected.push(matching[0])
    }
  } else {
    selected.push(...visible.filter(item => item.origin === 'attachment' && item.messageId === options.latestTurnId && supportsSource(item.mime, source)))
  }
  if (selected.length > options.maximum) throw Error(ft('Choose fewer source files for this operation.'))
  const vault = installedVaultFor(platform)
  const scope = await vault?.projects.sessionScope(sessionId) || undefined
  const files: File[] = []
  let total = 0
  for (const item of selected) {
    signal?.throwIfAborted()
    const header = item.key ? await vault?.assets.header(item.key) : null
    const meta = header ? await vault?.assets.info(header) : null
    const mime = meta?.mime ?? item.mime
    if (!supportsSource(mime, source)) throw Error(ft('The selected source file has an unsupported format.'))
    if (header && !canShareAsset(scope, header.scope)) throw Error(ft('This creation is individually protected and cannot be shared with this chat'))
    if (header) await vault?.projects.assertLibraryKey(header.alias)
    if ((header?.bytes ?? item.bytes ?? 0) > options.maxBytes) throw Error(ft('The selected source file exceeds the size limit.'))
    const name = item.origin === 'media' ? resourceName(item.path) : meta?.name || item.name
    if (header && vault && item.key) {
      const chunks: Uint8Array<ArrayBuffer>[] = []
      try {
        for await (const bytes of vault.assets.read(item.key)) {
          signal?.throwIfAborted()
          await vault.projects.assertSession(sessionId)
          chunks.push(bytes)
        }
        files.push(markLocalFile(new File(chunks, name, { type: mime }), { scope: header.scope, key: item.key }))
      } finally { for (const bytes of chunks) bytes.fill(0) }
    } else {
      const { bytes } = await readSessionResource(sessionId, item)
      try {
        if (bytes.length > options.maxBytes) throw Error(ft('The selected source file exceeds the size limit.'))
        files.push(new File([Uint8Array.from(bytes)], name, { type: mime }))
      } finally { bytes.fill(0) }
    }
    total += files[files.length - 1].size
    if (total > 50 * 1024 * 1024) throw Error(ft('The combined source files exceed 50 MiB.'))
  }
  await vault?.projects.assertSession(sessionId)
  signal?.throwIfAborted()
  return files
}

export function readVeniceFileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Unable to read the reference'))
    reader.readAsDataURL(file)
  })
}
