import type { MediaRuntimePayload } from './session-media'

export const SESSION_MEDIA_CHANNEL = 'chatbox-session-media'

/** The pinned single-threaded FFmpeg module declares a 2 GiB maximum. Limit it to 256 MiB. */
export function limitMediaWasmMemory(bytes: Uint8Array<ArrayBuffer>) {
  let offset = 8
  const read = () => {
    let value = 0,
      shift = 0,
      byte: number
    do {
      if (offset >= bytes.length || shift > 28) throw Error('Invalid FFmpeg WASM module')
      byte = bytes[offset++]
      value += (byte & 127) * 2 ** shift
      shift += 7
    } while (byte & 128)
    return value
  }
  while (offset < bytes.length) {
    const section = bytes[offset++]
    const size = read(),
      end = offset + size
    if (end > bytes.length) throw Error('Invalid FFmpeg WASM section')
    if (section === 5) {
      if (read() !== 1 || read() !== 1 || read() !== 512) throw Error('Unexpected FFmpeg WASM memory declaration')
      const start = offset
      if (read() !== 32768 || offset - start !== 3 || offset !== end) throw Error('Unexpected FFmpeg WASM memory limit')
      bytes.set([0x80, 0xa0, 0x00], start)
      return bytes
    }
    offset = end
  }
  throw Error('FFmpeg WASM memory declaration is missing')
}

/** These arguments only contain bounded numbers, fixed names and selected operations. */
export function localFFmpegArguments(
  request: Pick<MediaRuntimePayload, 'operation' | 'format' | 'start' | 'end' | 'maxSeconds'>,
  inputCount: number,
  hasSoundtrack: boolean
) {
  const { operation, format, start, end, maxSeconds } = request
  const inputNames = Array.from({ length: inputCount }, (_, index) => 'input-' + index)
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-threads',
    '1',
    '-filter_threads',
    '1',
    '-filter_complex_threads',
    '1',
  ]
  if (operation === 'trim') args.push('-ss', String(start))
  for (const name of inputNames) args.push('-i', name)
  if (operation === 'assemble') {
    if (hasSoundtrack) args.push('-stream_loop', '-1', '-i', 'soundtrack')
    const chains = inputNames.map(
      (_, i) =>
        '[' +
        i +
        ':v:0]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p,setpts=PTS-STARTPTS[v' +
        i +
        ']'
    )
    chains.push(inputNames.map((_, i) => '[v' + i + ']').join('') + 'concat=n=' + inputCount + ':v=1:a=0[video]')
    args.push('-filter_complex', chains.join(';'), '-map', '[video]')
    if (hasSoundtrack) args.push('-map', inputCount + ':a:0', '-shortest')
  }
  const audioOnly = format === 'wav' || format === 'mp3'
  if (audioOnly)
    args.push('-vn', '-map', '0:a:0', '-c:a', format === 'wav' ? 'pcm_s16le' : 'libmp3lame', '-ar', '44100')
  else if (format === 'mp4') {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '25',
      '-maxrate',
      '1400k',
      '-bufsize',
      '2800k',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart'
    )
  } else {
    args.push(
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '6',
      '-b:v',
      '1200k',
      '-c:a',
      'libopus',
      '-b:a',
      '96k'
    )
  }
  if (!audioOnly && operation !== 'assemble')
    args.push('-vf', 'scale=w=min(640\\,iw):h=min(640\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2')
  args.push(
    '-t',
    String(operation === 'trim' ? Math.min(maxSeconds, (end ?? maxSeconds) - (start ?? 0)) : maxSeconds),
    'output.' + format
  )
  return args
}

/** Serialized into a classic worker. It receives only verified engine bytes and selected media. */
export async function processLocalMedia(
  request: MediaRuntimePayload,
  limitMemory: typeof limitMediaWasmMemory,
  ffmpegArgs: typeof localFFmpegArguments
) {
  const worker = globalThis as any
  const scriptURL = URL.createObjectURL(new Blob([request.assets.script], { type: 'text/javascript' }))
  let diagnostics = ''
  try {
    worker.importScripts(scriptURL)
    let bytes: Uint8Array<ArrayBuffer>
    if (request.engine === 'ffmpeg') {
      if (!request.assets.wasm) throw Error('FFmpeg runtime is not installed')
      const core = await worker.createFFmpegCore({
        mainScriptUrlOrBlob: scriptURL + '#' + btoa(JSON.stringify({ wasmURL: 'ffmpeg-core.wasm', workerURL: '' })),
        wasmBinary: limitMemory(request.assets.wasm),
      })
      core.setLogger(({ message }: { message: string }) => {
        diagnostics = (diagnostics + '\n' + message).slice(-1800)
      })
      request.sources.forEach((source, index) => core.FS.writeFile('input-' + index, source.bytes))
      if (request.soundtrack) core.FS.writeFile('soundtrack', request.soundtrack.bytes)
      core.setTimeout(110_000)
      core.exec(...ffmpegArgs(request, request.sources.length, !!request.soundtrack))
      if (core.ret !== 0) throw Error('FFmpeg could not process these media files')
      const name = 'output.' + request.format
      if (core.FS.stat(name).size > request.maxOutput)
        throw Error('The rendered media exceeds the 10 MB session file limit')
      bytes = new Uint8Array(core.FS.readFile(name))
    } else {
      const library = worker.Mediabunny
      if (!library) throw Error('Mediabunny runtime is not installed')
      const formats = {
        mp4: library.Mp4OutputFormat,
        webm: library.WebMOutputFormat,
        wav: library.WavOutputFormat,
        mp3: library.Mp3OutputFormat,
      }
      const Format = formats[request.format]
      const input = new library.Input({
        formats: library.ALL_FORMATS,
        source: new library.BlobSource(new Blob([request.sources[0].bytes])),
      })
      const target = new library.BufferTarget()
      const output = new library.Output({ format: new Format(), target })
      const end = request.operation === 'trim' ? request.end : undefined
      const start = request.operation === 'trim' ? request.start : undefined
      const audioOnly = request.format === 'wav' || request.format === 'mp3'
      const conversion = await library.Conversion.init({
        input,
        output,
        trim: { ...(start !== undefined ? { start } : {}), end: end ?? (start ?? 0) + request.maxSeconds },
        ...(audioOnly ? { video: { discard: true } } : { video: { width: 640, height: 360, fit: 'contain' } }),
      })
      if (
        !conversion.isValid ||
        conversion.discardedTracks.some((track: { reason: string }) => track.reason !== 'discarded_by_user')
      ) {
        throw Error('Mediabunny cannot convert all required tracks on this device. Try FFmpeg.')
      }
      await conversion.execute()
      bytes = new Uint8Array(target.buffer)
    }
    if (!bytes.length || bytes.length > request.maxOutput)
      throw Error('The rendered media is empty or exceeds the 10 MB session file limit')
    return { bytes }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { error: (message + (diagnostics ? '\n' + diagnostics : '')).slice(-2400) }
  } finally {
    URL.revokeObjectURL(scriptURL)
  }
}

export function buildSessionMediaFrame(id: string, token: string) {
  const source = [
    'const __name=x=>x;',
    'self.onmessage=async e=>{ const result=await (',
    processLocalMedia.toString(),
    ')(e.data,(',
    limitMediaWasmMemory.toString(),
    '),(',
    localFFmpegArguments.toString(),
    ')); self.postMessage(result,result.bytes?[result.bytes.buffer]:[]) };',
  ].join('')
  const worker = JSON.stringify(source).replace(/</g, '\\u003c')
  return (
    "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'\"><script>" +
    'const id=' +
    JSON.stringify(id) +
    ',token=' +
    JSON.stringify(token) +
    ',channel=' +
    JSON.stringify(SESSION_MEDIA_CHANNEL) +
    '; let started=false;' +
    'window.addEventListener("message",e=>{if(e.source!==parent||e.data?.id!==id||e.data?.token!==token||started)return; started=true;const r=e.data.request;' +
    'let w,url;const send=result=>{w?.terminate();if(url)URL.revokeObjectURL(url);parent.postMessage({id,token,channel,result},"*",result.bytes?[result.bytes.buffer]:[])};' +
    'try{url=URL.createObjectURL(new Blob([' +
    worker +
    '],{type:"text/javascript"}));w=new Worker(url);w.onmessage=e=>send(e.data);w.onerror=()=>send({error:"Local media worker failed"});' +
    'w.postMessage(r,[r.assets.script.buffer,...(r.assets.wasm?[r.assets.wasm.buffer]:[]),...r.sources.map(x=>x.bytes.buffer),...(r.soundtrack?[r.soundtrack.bytes.buffer]:[])])' +
    '}catch{send({error:"Local media worker could not start"})}});parent.postMessage({id,token,channel,ready:true},"*");</script>'
  )
}
