import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { buildSessionMediaFrame, limitMediaWasmMemory, SESSION_MEDIA_CHANNEL } from '../src/shared/session-media-frame.ts'
import { mediaAssets } from '../src/shared/media-runtime-assets.ts'

const scratch = await mkdtemp(path.join(tmpdir(), 'chatbox-session-media-'))
const require = createRequire(import.meta.url)
const fixtures = process.env.CHATBOX_MEDIA_FIXTURES
const maxOutput = 10 * 1024 * 1024
const entries = new Map()
const outputs = new Map()
let chrome
let socket
let server
try {
  for (const [engine, assets] of Object.entries(mediaAssets)) {
    for (const [key, asset] of Object.entries(assets)) {
      const file = engine === 'mediabunny' ? 'mediabunny.cjs' : 'ffmpeg-core.' + (key === 'script' ? 'js' : 'wasm')
      const bytes = fixtures ? await readFile(path.join(fixtures,file)) : await (async () => {
        const response = await fetch(asset.url, {redirect:'error',signal:AbortSignal.timeout(90_000)})
        assert(response.ok, 'Pinned media asset returned HTTP '+response.status)
        return Buffer.from(await response.arrayBuffer())
      })()
      assert.equal(bytes.length, asset.bytes)
      assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256)
      entries.set('/'+engine+'-'+key,bytes)
      if (engine === 'ffmpeg' && key === 'script') await writeFile(path.join(scratch,file),bytes)
    }
  }
  const createCore = require(path.join(scratch,'ffmpeg-core.js'))
  // The pinned browser core reads its worker location even with WASM bytes supplied.
  globalThis.self = {location:{href:'https://chatbox-test.invalid/ffmpeg-core.js'}}
  const core = await createCore({wasmBinary:limitMediaWasmMemory(new Uint8Array(entries.get('/ffmpeg-wasm')))})
  let messages = ''
  core.setLogger(({message})=>{messages += message+'\n'})
  function clip(name,pattern) {
    core.exec('-hide_banner','-loglevel','error','-y','-f','lavfi','-i',pattern,
      '-t','5','-threads','1','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',name)
    assert.equal(core.ret,0,messages);core.reset()
    return Buffer.from(core.FS.readFile(name))
  }
  core.exec('-hide_banner','-loglevel','error','-y','-f','lavfi','-i','sine=frequency=520:sample_rate=44100',
    '-t','2','-c:a','pcm_s16le','tone.wav')
  assert.equal(core.ret,0,messages);core.reset()
  entries.set('/tone',Buffer.from(core.FS.readFile('tone.wav')))
  const live = Boolean(process.env.CHATBOX_MEDIA_LIVE_FIXTURES && fixtures)
  entries.set('/first', live ? await readFile(path.join(fixtures,'01-lighthouse.mp4'))
    : clip('first.mp4','testsrc2=size=480x270:rate=24'))
  const secondPath = process.env.CHATBOX_MEDIA_SYNTHETIC_CLIP
  let synthetic = secondPath ? await readFile(secondPath).catch(error => {
    if (error.code !== 'ENOENT') throw error
  }) : undefined
  if (!synthetic) {
    synthetic = clip('second.mp4','smptebars=size=480x270:rate=24')
    if (secondPath) await writeFile(secondPath,synthetic)
  }
  entries.set('/second', synthetic)
  entries.set('/music', live ? await readFile(path.join(fixtures,'03-soundtrack.m4a')) : entries.get('/tone'))

  server = createServer(async (req,res)=>{
    if (req.url==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><title>Local media smoke test</title>')
    const input=entries.get(req.url)
    if(input && req.method==='GET')return res.writeHead(200,{'Content-Type':'application/octet-stream'}).end(input)
    if((req.url==='/assembled'||req.url==='/trimmed')&&req.method==='POST'){
      let size=0;const chunks=[]
      for await(const chunk of req){size+=chunk.length;if(size>maxOutput){res.writeHead(413).end();return}chunks.push(chunk)}
      outputs.set(req.url,Buffer.concat(chunks));return res.writeHead(204).end()
    }
    res.writeHead(404).end()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url = 'http://127.0.0.1:'+server.address().port
  const profile = path.join(scratch,'browser')
  const browser = process.env.CHROME_PATH || '/usr/bin/google-chrome'
  chrome = spawn(browser,['--headless=new','--disable-gpu','--disable-dev-shm-usage','--no-sandbox','--remote-debugging-port=0',
    '--remote-allow-origins=*','--user-data-dir='+profile,url],{windowsHide:true,stdio:'ignore'})
  let browserError
  chrome.once('error',error=>{browserError=error})
  let debuggerUrl
  for(let i=0;i<120&&!debuggerUrl;i++){
    if(browserError)throw browserError
    try {
      const [port]=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')
      const targets=await (await fetch('http://127.0.0.1:'+port.trim()+'/json/list')).json()
      debuggerUrl=targets.find(target=>target.type==='page' && target.url===url+'/')?.webSocketDebuggerUrl
    }catch{}
    if(!debuggerUrl)await delay(250)
  }
  assert(debuggerUrl,'Browser did not start')
  socket=new WebSocket(debuggerUrl)
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
  let sequence=0
  async function evaluate(expression) {
    const id=++sequence
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Browser media integration timeout')),120_000)
      const receive=event=>{
        const packet=JSON.parse(event.data)
        if(packet.id!==id)return
        clearTimeout(timer);socket.removeEventListener('message',receive)
        if(packet.error||packet.result.exceptionDetails)reject(Error(packet.error?.message||packet.result.exceptionDetails.exception?.description||packet.result.exceptionDetails.text))
        else resolve(packet.result.result.value)
      }
      socket.addEventListener('message',receive)
      socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))
    })
  }
  async function browserRender(options) {
    const {id,token,html,engine,operation,format,inputs,soundtrack,resultPath,start,end,channel}=options
    const bytes=async url=>new Uint8Array(await (await fetch(url)).arrayBuffer())
    const sources=await Promise.all(inputs.map(async input=>({type:input==='/tone'?'audio':'video',bytes:await bytes(input)})))
    const background=soundtrack?{type:'audio',bytes:await bytes(soundtrack)}:undefined
    const script=await bytes('/'+engine+'-script'),wasm=engine==='ffmpeg'?await bytes('/ffmpeg-wasm'):undefined
    const request={engine,operation,format,start,end,sources,soundtrack:background,assets:{script,wasm},maxSeconds:45,maxOutput:10*1024*1024}
    const frame=document.createElement('iframe')
    frame.sandbox='allow-scripts'
    frame.srcdoc=html
    let listener
    try {
      const result=await new Promise(resolve=>{
        listener=event=>{
          if(event.source!==frame.contentWindow||event.origin!=='null'||event.data?.id!==id||event.data.token!==token||event.data.channel!==channel)return
          if(event.data.ready)frame.contentWindow.postMessage({id,token,request},'*',[
            script.buffer,...(wasm?[wasm.buffer]:[]),...sources.map(source=>source.bytes.buffer),...(background?[background.bytes.buffer]:[]),
          ])
          else if(event.data.result)resolve(event.data.result)
        }
        window.addEventListener('message',listener)
        document.body.append(frame)
      })
      if(result.error)throw Error(result.error)
      if(!(result.bytes instanceof Uint8Array))throw Error('Missing media bytes')
      const saved=await fetch(resultPath,{method:'POST',body:result.bytes})
      if(!saved.ok)throw Error('Media output could not be saved')
      return result.bytes.length
    }finally{window.removeEventListener('message',listener);frame.remove()}
  }
  async function run(options){
    const id=randomUUID(),token=randomUUID(),html=buildSessionMediaFrame(id,token)
    return evaluate('('+browserRender.toString()+')('+JSON.stringify({id,token,html,channel:SESSION_MEDIA_CHANNEL,...options})+')')
  }
  // DevTools lists a pending navigation before its document is committed.
  let ready = false
  for (let attempt = 0; attempt < 80 && !ready; attempt++) {
    try {
      ready = await evaluate(`location.href === ${JSON.stringify(url + '/')} && document.body !== null`)
    } catch {}
    if (!ready) await delay(250)
  }
  assert(ready, 'Browser test document did not load')
  const rendered = await run({ engine:'ffmpeg',operation:'assemble',format:'mp4',inputs:['/first','/second'],soundtrack:'/music',resultPath:'/assembled' })
  const trimmed = await run({ engine:'mediabunny',operation:'trim',format:'wav',inputs:['/tone'],start:0.25,end:0.75,resultPath:'/trimmed' })
  assert.equal(rendered,outputs.get('/assembled').length)
  assert.equal(trimmed,outputs.get('/trimmed').length)
  assert.equal(outputs.get('/trimmed').subarray(0,4).toString(),'RIFF')
  core.FS.writeFile('result.mp4',outputs.get('/assembled'))
  messages=''
  core.ffprobe('-v','error','-show_entries','stream=codec_type,codec_name,duration:format=duration','-of','json','result.mp4')
  const report=JSON.parse(messages.trim())
  assert.deepEqual(report.streams.map(track=>track.codec_name),['h264','aac'])
  assert(Math.abs(Number(report.format.duration)-10)<0.6, 'The assembled video should contain both five-second clips')
  if(process.env.CHATBOX_MEDIA_EXAMPLE) await writeFile(process.env.CHATBOX_MEDIA_EXAMPLE,outputs.get('/assembled'))
  console.log(JSON.stringify({fixture:live?'Venice video and music plus a synthetic second clip':'synthetic', mp4Bytes:rendered, wavBytes:trimmed,...report}))
} finally {
  socket?.close(); server?.close()
  if(chrome&&chrome.exitCode===null){
    const closed=new Promise(resolve=>chrome.once('close',resolve))
    chrome.kill()
    await Promise.race([closed,delay(3000)])
  }
  const actual=await realpath(scratch),base=await realpath(tmpdir())
  assert.equal(path.dirname(actual),base)
  assert(path.basename(actual).startsWith('chatbox-session-media-'))
  await rm(actual,{recursive:true,force:true,maxRetries:5,retryDelay:400})
}

