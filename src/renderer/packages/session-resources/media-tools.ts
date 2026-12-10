import { tool, type ToolSet } from 'ai'
import { assertRagSourcePath } from '@shared/session-rag-policy'
import { sessionFilePath } from '@shared/session-resources'
import {
  MEDIA_MAX_INPUT_BYTES,
  MEDIA_MAX_OUTPUT_BYTES,
  MEDIA_MAX_SECONDS,
  mediaOutputTypes,
  sessionMediaRequest,
  type MediaFormat,
  type MediaSource,
  type SessionMediaRequest,
} from '@shared/session-media'
import { vaultRuntimeFor } from '@/packages/vault/runtime'
import platform from '@/platform'
import { isApplicationLockPending } from '@/components/security/AppGate'
import { sessionFiles } from './files'
import { listSessionResources, readSessionResource } from './service'
import { mediaRuntimeStatus } from './media-cache'
import { sessionMediaExecution } from './media-execution'

async function assertMediaAccess(id: string) {
  const { keys, projects } = vaultRuntimeFor(platform)
  if (!keys.isBackgroundLockActive()) {
    if (isApplicationLockPending()) throw Error('Unlock Chatbox to use local media tools')
    await projects.assertApp()
  }
  await projects.assertSession(id)
  const settings = await sessionFiles.index(id, true)
  if (!settings.mediaEnabled || settings.toolsEnabled === false)
    throw Error('Local media tools are disabled for this chat')
}
export async function executeSessionMedia(id: string, request: SessionMediaRequest, signal: AbortSignal) {
  await assertMediaAccess(id)
  signal.throwIfAborted()
  const { operation, inputs, soundtrack, output, start, end } = request
  const path = sessionFilePath(output)
  assertRagSourcePath(path)
  if (path.split('/').some((part) => part.toLowerCase() === '.chatbox'))
    throw Error('Choose a normal session output path')
  const format = path.split('.').pop()?.toLowerCase() as MediaFormat
  if (!Object.hasOwn(mediaOutputTypes, format)) throw Error('Use an MP4, WebM, WAV or MP3 output path')
  const isAudio = format === 'wav' || format === 'mp3'
  if (operation === 'extract_audio' && !isAudio) throw Error('Audio extraction requires WAV or MP3 output')
  if (operation === 'assemble' && isAudio) throw Error('Assembling video requires MP4 or WebM output')
  if (operation !== 'assemble' && (inputs.length !== 1 || soundtrack))
    throw Error('Only video assembly accepts several clips or a soundtrack')
  if (operation === 'trim') {
    if (start === undefined || end === undefined || end <= start || end - start > MEDIA_MAX_SECONDS)
      throw Error('Provide a valid trim range up to 45 seconds')
  } else if (start !== undefined || end !== undefined) throw Error('Use start and end only for trim')
  if (inputs.includes(path) || soundtrack === path) throw Error('Choose a new file for the output')
  const installed = (await mediaRuntimeStatus()).filter((row) => row.installed).map((row) => row.engine)
  const engine =
    request.engine === 'auto'
      ? operation === 'assemble' || !installed.includes('mediabunny')
        ? 'ffmpeg'
        : 'mediabunny'
      : request.engine
  if (!installed.includes(engine)) throw Error('Download this media engine in workspace settings first')
  if (operation === 'assemble' && engine !== 'ffmpeg') throw Error('Video assembly requires FFmpeg')
  const listed = (await listSessionResources(id, signal)).items
  if (listed.some((item) => item.path === path)) throw Error('A file already exists at this output path')
  let total = 0
  const held: MediaSource[] = []
  const read = async (relative: string, expected?: MediaSource['type']): Promise<MediaSource> => {
    sessionFilePath(relative)
    assertRagSourcePath(relative)
    signal.throwIfAborted()
    const item = listed.find((row) => row.path === relative)
    const type = item?.mime.startsWith('video/') ? 'video' : item?.mime.startsWith('audio/') ? 'audio' : undefined
    if (!item || !type || (expected && type !== expected))
      throw Error('Choose an accessible audio or video file listed by session_file')
    const remaining = MEDIA_MAX_INPUT_BYTES - total
    if (remaining <= 0 || (item.bytes !== undefined && item.bytes > remaining))
      throw Error('Local media inputs exceed the combined 24 MB limit')
    const { bytes } = await readSessionResource(id, item, remaining)
    if (!bytes.length || bytes.length > remaining) {
      bytes.fill(0)
      throw Error('Local media inputs are empty or exceed the combined 24 MB limit')
    }
    total += bytes.length
    const source: MediaSource = { type, bytes: new Uint8Array(bytes) }
    bytes.fill(0)
    held.push(source)
    return source
  }
  try {
    const sources: MediaSource[] = []
    for (const input of inputs) sources.push(await read(input, operation === 'assemble' ? 'video' : undefined))
    const music = soundtrack ? await read(soundtrack, 'audio') : undefined
    await assertMediaAccess(id)
    const bytes = await sessionMediaExecution.execute(
      id,
      {
        engine,
        sources,
        soundtrack: music,
        operation,
        format,
        start,
        end,
        maxOutput: MEDIA_MAX_OUTPUT_BYTES,
        maxSeconds: MEDIA_MAX_SECONDS,
      },
      signal
    )
    try {
      await assertMediaAccess(id)
      signal.throwIfAborted()
      let file = await sessionFiles.write(id, path, bytes, { mime: mediaOutputTypes[format], expectedVersion: null })
      if (request.deliverable) file = await sessionFiles.deliver(id, file.path)
      return {
        id: file.id,
        path: file.path,
        mime: file.mime,
        bytes: file.bytes,
        deliverable: !!file.deliverable,
        engine,
      }
    } finally {
      bytes.fill(0)
    }
  } finally {
    for (const source of held) if (source.bytes.byteLength) source.bytes.fill(0)
  }
}
export async function buildSessionMediaTools(id: string): Promise<ToolSet> {
  const engines = (await mediaRuntimeStatus().catch(() => [])).filter((row) => row.installed).map((row) => row.engine)
  if (!engines.length) return {}
  return {
    session_media: tool({
      description:
        'Process existing audio or video locally and save a new session artifact. First call session_file list to find exact paths, including completed Venice generations. Installed engines: ' +
        engines.join(', ') +
        '. assemble uses FFmpeg to concatenate 1–4 video clips in order, discards their original audio, and optionally loops or trims a separate soundtrack to match. Use an MP4 or WebM output. convert and trim accept one source. extract_audio saves WAV or MP3. Use start/end in seconds for trim. Output is capped at 45 seconds and 10 MiB. Inputs total up to 24 MiB. Set deliverable:true for the final file to make it available in the session explorer and library.',
      inputSchema: sessionMediaRequest,
      execute: (request, ctx) => executeSessionMedia(id, request, ctx.abortSignal ?? new AbortController().signal),
    }),
  }
}
