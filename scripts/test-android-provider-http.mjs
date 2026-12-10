import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'

const app = 'io.github.n3me5is.chatboxvenice'
const port = 4178
const renderer = 'release/app/dist/renderer'
const mode = process.argv[2]

if (mode === '--prepare') {
  await mkdir(renderer, { recursive: true })
  await writeFile(
    renderer + '/index.html',
    '<!doctype html><meta charset="utf-8"><title>Android native provider test</title><script src="/provider-http-test.js" defer></script>'
  )
  await build({
    stdin: {
      contents: "import { apiRequest } from './src/renderer/utils/request'; window.testProviderHttp = apiRequest",
      resolveDir: process.cwd(),
    },
    outfile: renderer + '/provider-http-test.js',
    bundle: true,
    define: { 'import.meta.env.VITE_BACKGROUND_STREAM_PROTOTYPE': 'undefined' },
    plugins: [{
      name: 'fixture-platform',
      setup(builder) {
        builder.onResolve({ filter: /^@\/platform$/ }, () => ({ path: 'android', namespace: 'fixture' }))
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: "export default {type:'mobile'}" }))
      },
    }],
  })
} else if (mode === '--run') {
  const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 30_000 }).trim()
  assert.equal(adb('shell', 'getprop', 'ro.kernel.qemu'), '1', 'Use a disposable emulator')
  const seen = []
  const payload = Buffer.from([0, 1, 200, 255])
  let backgroundResponse
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ path: req.url, body, authorization: req.headers.authorization, contentType: req.headers['content-type'] })
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"data":[{"id":"local-model"}]}')
    } else if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: first\n\n')
      await delay(800)
      res.end('data: second\n\n')
    } else if (req.url === '/audio') {
      res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(payload)
    } else if (req.url === '/background-stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: first\n\n')
      backgroundResponse = res
    } else if (req.url === '/background-completed') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
    } else if (req.url === '/redirect') {
      res.writeHead(307, { Location: `http://10.0.2.2:${port}/must-not-follow` }).end('redirect')
    } else {
      res.writeHead(404).end()
    }
  })
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve))
  let socket
  try {
    adb('reverse', `tcp:${port}`, `tcp:${port}`)
    adb('shell', 'am', 'start', '-n', app + '/.MainActivity')
    let target
    for (let attempt = 0; attempt < 120 && !target; attempt++) {
      try {
        const pid = adb('shell', 'pidof', app)
        if (pid) adb('forward', 'tcp:9226', 'localabstract:webview_devtools_remote_' + pid)
        const pages = await (await fetch('http://127.0.0.1:9226/json/list')).json()
        target = pages.find(page => page.type === 'page' && page.url.startsWith('https://localhost'))
      } catch {
        // The WebView debugger becomes available after app launch.
      }
      if (!target) await delay(250)
    }
    assert.ok(target, 'Android WebView debugger did not start')
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
    })
    let sequence = 0
    const evaluate = expression => new Promise((resolve, reject) => {
      const id = ++sequence
      const timeout = setTimeout(() => {
        socket.removeEventListener('message', receive)
        reject(Error('Android WebView request timed out'))
      }, 30_000)
      function receive(event) {
        const data = JSON.parse(event.data)
        if (data.id !== id) return
        clearTimeout(timeout)
        socket.removeEventListener('message', receive)
        if (data.error || data.result.exceptionDetails) {
          reject(Error(data.error?.message ?? data.result.exceptionDetails.exception?.description ?? 'WebView error'))
        } else {
          resolve(data.result.result.value)
        }
      }
      socket.addEventListener('message', receive)
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
    let ready = false
    for (let attempt = 0; attempt < 60 && !ready; attempt++) {
      ready = await evaluate("Boolean(window.testProviderHttp && window.Capacitor?.getPlatform() === 'android')")
      if (!ready) await delay(250)
    }
    assert.ok(ready, 'Production-equivalent Android HTTP fixture did not initialize')
    const send = async (target, method, data) => evaluate(`(async () => {
      const api = window.testProviderHttp
      try {
        const headers = { Authorization: 'Bearer fixture' }
        const body = ${JSON.stringify(data) ?? 'undefined'}
        const response = ${method === 'GET'
          ? `await api.get(${JSON.stringify(target)}, headers)`
          : `await api.post(${JSON.stringify(target)}, headers, JSON.stringify(body))`}
        return { status: response.status, text: await response.text() }
      } catch (error) {
        return { error: error.message }
      }
    })()`)
    for (const host of ['127.0.0.1', '10.0.2.2']) {
      const catalog = await send(`http://${host}:${port}/v1/models`, 'GET')
      assert.equal(catalog.status, 200, JSON.stringify(catalog))
      assert.equal(JSON.parse(catalog.text).data[0].id, 'local-model')
    }
    const local = JSON.stringify(`http://10.0.2.2:${port}`)
    const result = await evaluate(`(async () => {
      const api = window.testProviderHttp
      const response = await api.post(${local} + '/v1/chat/completions', {}, '{"stream":true}')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const first = decoder.decode((await reader.read()).value)
      let rest = ''
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value)
      const form = new FormData()
      form.append('file', new Blob(['fixture upload']), 'audio.wav')
      const bytes = await (await api.post(${local} + '/audio', {}, form)).arrayBuffer()
      return {first, rest, bytes: Array.from(new Uint8Array(bytes))}
    })()`)
    assert.match(result.first, /first/)
    assert.doesNotMatch(result.first, /second/)
    assert.match(result.rest, /second/)
    assert.deepEqual(result.bytes, [...payload])
    assert.match(seen.find(call => call.path === '/audio').contentType, /^multipart\/form-data; boundary=/)
    assert.match(seen.find(call => call.path === '/audio').body, /fixture upload/)
    assert.ok(seen.some(call => call.path === '/v1/models' && call.authorization === 'Bearer fixture'))
    assert.match((await send('http://203.0.113.42/v1/models', 'GET')).error, /Use HTTPS/)
    assert.match((await send(`http://127.0.0.1:${port}/redirect`, 'GET')).error, /final API URL/)
    assert.match((await send(`http://127.0.0.1:${port}/redirect`, 'POST', { stream: true })).error, /final API URL/)
    assert.ok(!seen.some(call => call.path === '/must-not-follow'), 'Native transport followed a redirect')
    assert.ok(!seen.some(call => call.path === '/v1/models' && call.authorization !== 'Bearer fixture'))
    await evaluate(`(async () => {
      const call = (method, options) => window.Capacitor.nativePromise('GenerationBackground', method, options)
      await call('start', { title: 'Generation fixture', text: 'Working' })
      window.backgroundProgress = { first: false, error: null }
      void (async () => {
        try {
          const api = window.testProviderHttp
          const response = await api.post(${local} + '/background-stream', {}, '{"stream":true}')
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          const first = decoder.decode((await reader.read()).value)
          window.backgroundProgress.first = first.includes('first')
          let rest = ''
          for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value)
          await api.post(${local} + '/background-completed', {}, JSON.stringify({ rest, hidden: document.hidden }))
        } catch (error) {
          window.backgroundProgress.error = error.message
        } finally {
          await call('stop', {})
        }
      })()
      return true
    })()`)
    for (let i = 0; i < 80 && !await evaluate('window.backgroundProgress.first'); i++) await delay(100)
    assert.equal(await evaluate('window.backgroundProgress.first'), true)
    assert.match(adb('shell', 'dumpsys', 'activity', 'services', app), /GenerationBackgroundService/)
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
    await delay(1200)
    backgroundResponse.end('data: second\n\n')
    for (let i = 0; i < 120 && !seen.some(call => call.path === '/background-completed'); i++) await delay(100)
    const completion = seen.filter(call => call.path === '/background-completed')
    assert.equal(completion.length, 1, 'Android did not receive and process the final chunk while backgrounded')
    assert.deepEqual(JSON.parse(completion[0].body), { rest: 'data: second\n\n', hidden: true })
    for (let i = 0; i < 15 && adb('shell', 'dumpsys', 'activity', 'services', app).includes('GenerationBackgroundService'); i++) await delay(100)
    assert.doesNotMatch(adb('shell', 'dumpsys', 'activity', 'services', app), /GenerationBackgroundService/)
    adb('shell', 'am', 'start', '-n', app + '/.MainActivity')
    console.log('Android native HTTP passed: loopback, LAN, incremental SSE, multipart, binary, and blocked public/redirect targets.')
  } finally {
    socket?.close()
    server.close()
    adb('forward', '--remove', 'tcp:9226')
    adb('reverse', '--remove', `tcp:${port}`)
  }
} else {
  throw Error('Expected --prepare or --run')
}
