import {runMobilePages} from './run-mobile-pages.mjs'
import {auditPages} from './audit-pages.mjs'
import {runKnowledgeFileLimits} from './run-knowledge-file-limits.mjs'
import {runAgentMobileReview} from './run-agent-mobile-review.mjs'
import {runLocalOcr} from './run-local-ocr.mjs'
import {runSessionRag} from './run-session-rag.mjs'
import {runKnowledgeCollections} from './run-knowledge-collections.mjs'
import {runImageReview} from './run-image-review.mjs'
import {runPrivacyReview} from './run-privacy-review.mjs'
import {runSearchReview} from './run-search-review.mjs'
import {runMobileReview} from './run-mobile-review.mjs'
import {runModelPickerReview} from './run-model-picker-review.mjs'
import {runMediaArtifactsReview} from './run-media-artifacts-review.mjs'
import {runSessionWorkspace} from './run-session-workspace.mjs'
import {runSpeechReview} from './run-speech-review.mjs'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const output = path.resolve('test-results/venice-ui')
await mkdir(output, { recursive: true })
const profile = await mkdtemp(path.join(tmpdir(), 'venice-ui-'))
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'scripts/ui-simulation/vite.config.ts'], { stdio: ['ignore', 'pipe', 'pipe'] })
let serverLog = ''; vite.stdout.on('data', x => { serverLog += x }); vite.stderr.on('data', x => { serverLog += x })
const chrome = spawn(process.env.CHROME_PATH || '/usr/bin/google-chrome', ['--headless=new', '--disable-features=BackForwardCache', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=9222', '--remote-allow-origins=*', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
let chromeLog = ''; chrome.stderr.on('data', chunk => { chromeLog += chunk });
let browserError; chrome.on('error', error => { browserError = error }); vite.on('error', error => { browserError = error })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function wait(condition, message) {
  const deadline = Date.now() + (message.includes('Chromium') ? 60000 : 25000)
  while (Date.now() < deadline) { if (browserError) throw browserError; try { const value = await condition(); if (value) return value } catch {} await delay(100) }
  throw new Error(message + (message.includes('Chromium') ? ': ' + chromeLog.slice(-3000) : ''))
}
let lastAction;let cdp,evaluate;let touchMode = false; let socket; let serial = 0; const pending = new Map(); const exceptions = []; const requests = []
try {
  await wait(async () => (await fetch('http://127.0.0.1:4174/scripts/ui-simulation/')).ok, 'Simulation server did not start')
  const target = await wait(async () => (await (await fetch('http://127.0.0.1:9222/json/list')).json()).find(page => page.type === 'page'), 'Chromium did not start')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = message => {
    const event = JSON.parse(message.data)
    if (event.id) { const task = pending.get(event.id); if (task) { pending.delete(event.id); event.error ? task.reject(new Error(event.error.message)) : task.resolve(event.result) } }
    if (event.method === 'Runtime.exceptionThrown') exceptions.push(event.params.exceptionDetails.text + ': ' + (event.params.exceptionDetails.exception?.description || ''))
    if (event.method === 'Inspector.targetCrashed') exceptions.push('Browser renderer crashed')
    if (event.method === 'Page.javascriptDialogOpening') {exceptions.push('Unexpected browser dialog: '+event.params.type+': '+event.params.message);void cdp('Page.handleJavaScriptDialog',{accept:false})}
    if (event.method === 'Network.requestWillBeSent') requests.push(event.params.request.url)
  }
  cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, 20000); pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } }); socket.send(JSON.stringify({ id, method, params })) })
  evaluate = async expression => { const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text); return result.result.value }
  async function click(expression) {
    lastAction=expression
    // Commit edits and let focus/viewport changes settle before measuring a touch target.
    await evaluate(`new Promise(resolve => { if (document.activeElement?.closest('.mantine-NumberInput-root')) document.activeElement.blur(); requestAnimationFrame(() => requestAnimationFrame(resolve)) })`)
    let previous
    const box = await wait(async () => {
      const current = await evaluate(`(async() => { const e = ${expression}; if (!e) return null; e.scrollIntoView({block:'center',behavior:'instant'}); await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))); const r=e.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2; const hit=document.elementFromPoint(x,y); return {x,y,width:r.width,height:r.height,viewport:innerHeight,hit:hit===e||e.contains(hit)} })()`)
      if (!current || !current.width || !current.height || !current.hit || current.y < 0 || current.y >= current.viewport) return false
      const stable = previous && Math.abs(previous.x-current.x) < 0.5 && Math.abs(previous.y-current.y) < 0.5
      previous = current; return stable ? {x:current.x,y:current.y} : false
    }, 'Clickable element did not settle: ' + expression).catch(async error=>{await writeFile(path.join(output,'click-failure.png'),Buffer.from((await cdp('Page.captureScreenshot',{captureBeyondViewport:false})).data,'base64'));await writeFile(path.join(output,'click-failure.json'),JSON.stringify({error:String(error),lastAction,...await evaluate(`({body:document.body.innerText,options:[...document.querySelectorAll('[role="option"]')].map(e=>({text:e.textContent,rect:e.getBoundingClientRect().toJSON(),hit:document.elementFromPoint(e.getBoundingClientRect().x+10,e.getBoundingClientRect().y+10)?.outerHTML}))})`)},null,2));throw error})
    if (touchMode) { await cdp('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[box]}); await cdp('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]}) }
    else { await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 }); await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...box, button: 'left', clickCount: 1 }) }
  }
  const byText = text => `[...document.querySelectorAll('button')].findLast(e => e.textContent.trim() === ${JSON.stringify(text)})`
  const viewport = async (width, height, mobile) => {
    touchMode = mobile
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: mobile })
  }
  const switchTrack = label => `[...document.querySelectorAll('.mantine-Switch-root')].find(e=>e.querySelector('.mantine-Switch-label')?.textContent===${JSON.stringify(label)})?.querySelector('.mantine-Switch-track')`
  const byLabel = label => `document.getElementById([...document.querySelectorAll('label')].findLast(e => e.textContent === ${JSON.stringify(label)}).htmlFor)`
  const fill = async (label, value) => { await evaluate(`(${byLabel(label)}).focus()`); await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 }); await cdp('Input.insertText', { text: value }) }
  await cdp('Runtime.enable'); await cdp('Network.enable'); await cdp('Page.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false })
  await cdp('Page.navigate', { url: 'http://127.0.0.1:4174/scripts/ui-simulation/' })
  await wait(() => evaluate(`document.body.textContent.includes("Your first creation is waiting")`), 'Studio did not render')
  assert.equal(await evaluate('window.__simulationRequestCount || 0'), 0, 'Opening Studio must not contact Venice')
  await click(byText('Test desktop creation history'))
  const historyFixture = 'document.querySelector("[data-desktop-history-fixture]")'
  const desktopRow = '(' + historyFixture + ').querySelector("[data-creation-history-item]")'
  const separator = '(' + historyFixture + ').querySelector(\'[role="separator"]\')'
  const width = await evaluate('(' + historyFixture + ').querySelector("aside").clientWidth')
  await click(separator)
  const handle = await evaluate('(()=>{const r=(' + separator + ').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...handle,button:'left',buttons:1,clickCount:1})
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:handle.x-72,y:handle.y,button:'left',buttons:1})
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:handle.x-72,y:handle.y,button:'left',buttons:0,clickCount:1})
  await wait(()=>evaluate('(' + historyFixture + ').querySelector("aside").clientWidth>' + (width+55)), 'Desktop history did not resize')
  const historyAction = '(' + desktopRow + ').querySelector(\'[aria-label="Creation actions"]\')'
  const rowHeight = await evaluate('(' + desktopRow + ').getBoundingClientRect().height')
  await click(historyAction)
  const menuOpen = '(' + historyAction + ').getAttribute("aria-expanded")==="true"'
  await wait(()=>evaluate(menuOpen),'Desktop creation actions did not open')
  assert.equal(await evaluate('(' + desktopRow + ').getBoundingClientRect().height'),rowHeight)
  await click(historyAction)
  await wait(()=>evaluate('!(' + menuOpen + ')'),'Desktop creation actions did not close')
  const previewPoint = await evaluate('(()=>{const r=(' + desktopRow + ').querySelector("[aria-label^=Preview]").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()')
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...previewPoint,button:'right',clickCount:1})
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...previewPoint,button:'right',clickCount:1})
  await wait(()=>evaluate(menuOpen),'Right click did not open desktop creation actions')
  await click('[...document.querySelectorAll(\'[role="menuitem"]\')].find(e=>e.textContent.trim()==="Delete from device")')
  await click(byText('Cancel'))
  assert.ok(await evaluate('!!(' + desktopRow + ')'),'Cancel deleted the creation')
  await click(historyAction)
  await click('[...document.querySelectorAll(\'[role="menuitem"]\')].find(e=>e.textContent.trim()==="Delete from device")')
  await click(byText('Delete'))
  await wait(()=>evaluate('!(' + desktopRow + ')'),'Confirmed desktop deletion did not remove the creation')
  await click('(' + historyFixture + ').querySelector("[data-history-close]")')
  await wait(()=>evaluate('!(' + historyFixture + ')'),'Desktop history did not close')
  await click(byText("Load models")); await wait(() => evaluate('window.__simulationRequestCount === 2'), 'Catalog button did not work')
  await wait(() => evaluate(`!!document.querySelector('input[value="Kokoro"]')`), 'Model was not selected')
  await click(byLabel("Voice to use"))
  await click(`[...document.querySelectorAll('[role="option"]')].findLast(e => e.textContent.trim() === 'Nicola · Italian')`)
  await fill("Text to read", 'Local test without real APIs')
  await click(byText("Generate speech")); await wait(() => evaluate(`!!(${byText("Open preview")})`), 'Preview control did not appear'); await click(byText("Open preview")); await wait(() => evaluate(`!!document.querySelector('audio[aria-label="Generated audio"]')`), 'Generated audio did not appear')
  assert.equal(await evaluate('window.__simulationLastBody.voice'), 'im_nicola', 'Selected voice did not reach the request')
  await click(byText("Export")); await wait(() => evaluate('window.__simulationExport?.size > 0'), 'Export did not receive local audio')
  await evaluate('window.scrollTo(0,0)'); await writeFile(path.join(output, 'desktop.png'), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: true })).data, 'base64'))
  await cdp('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 1, mobile: true })
  touchMode = true; await cdp('Emulation.setTouchEmulationEnabled', {enabled:true}); await delay(250)
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'Mobile UI overflows horizontally')
  await writeFile(path.join(output, 'mobile.png'), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: true })).data, 'base64'))
  await fill("Text to read", 'SIMULATE_ERROR'); await click(byText("Generate speech"))
  await wait(() => evaluate(`document.body.textContent.includes('HTTP 429')`), 'API error was not shown')
  assert.equal(await evaluate('window.__simulationRequestCount'), 4, 'Failed generation must not be retried')
  await click(byLabel('Audio module enabled (simulation)'))
  assert.equal(await evaluate(`(${byText("Generate speech")}).disabled`), true, 'Disabled module still allows generation')
  await click(`[...document.querySelector('audio').closest('.mantine-Paper-root').querySelectorAll('button')].findLast(e => e.textContent.trim() === "Delete from device")`); await wait(() => evaluate(`!document.querySelector('audio')`), 'Local deletion did not remove media')
  await click(byText('Test image selection'))
  await wait(() => evaluate(`!!document.querySelector('input[placeholder]') && document.body.textContent.includes("Choose and confirm images")`), 'Image approval did not open')
  assert.equal(await evaluate(`(${byLabel("Venice image model")}).value`), '', 'HITL must choose an unspecified model')
  await click(byLabel("Venice image model")); await click(`[...document.querySelectorAll('[role="option"]')].findLast(e => e.textContent.includes('GPT Flare'))`)
  await click(byLabel("Aspect ratio")); await click(`[...document.querySelectorAll('[role="option"]')].findLast(e => e.textContent.trim() === '16:9')`)
  await click(byLabel("Content filter")); await click(`[...document.querySelectorAll('[role="option"]')].findLast(e => e.textContent.trim() === "Off")`)
  await click(byText("Parameters for this call")); await fill("Seed for this generation", '42')
  await evaluate(`window.__radioEvents=[]; ['pointerdown','pointerup','click','change'].forEach(type=>document.addEventListener(type,e=>window.__radioEvents.push({type,tag:e.target.tagName,html:e.target.outerHTML?.slice(0,500),name:e.target.name,value:e.target.value,checked:e.target.checked}),true))`)
  await click(`[...document.querySelectorAll('label')].findLast(e=>e.textContent==='Remember similar generations after approval')`)
  try { await wait(()=>evaluate(`[...document.querySelectorAll('input[type="radio"][value="similar"]')].at(-1)?.checked`),'Similar approval radio was not selected') }
  catch(error) { const diagnostic=await evaluate(`({events:window.__radioEvents,radios:[...document.querySelectorAll('input[type="radio"]')].map(e=>({id:e.id,name:e.name,value:e.value,checked:e.checked})),body:document.body.innerText})`); await writeFile(path.join(output,'radio-failure.json'),JSON.stringify(diagnostic,null,2)); throw new Error(error.message+': '+JSON.stringify(diagnostic)) }
  await delay(500)
  await writeFile(path.join(output, 'image-hitl-mobile.png'), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: false })).data, 'base64'))
  await evaluate(`window.__hitlEvents=[]; ['pointerdown','pointerup','click'].forEach(type => document.addEventListener(type, e => window.__hitlEvents.push({type,text:e.target.textContent?.slice(0,100),tag:e.target.tagName,x:e.clientX,y:e.clientY}),true))`)
  try { await click(byText("Confirm and generate")); await wait(() => evaluate('!!window.__simulationImageChoice'), 'HITL did not return the approved request') }
  catch (error) {
    await writeFile(path.join(output, 'image-hitl-failure.png'), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: false })).data, 'base64'))
    const diagnostic = await evaluate(`({events:window.__hitlEvents,body:document.body.innerText,active:document.activeElement?.outerHTML,buttons:[...document.querySelectorAll('button')].filter(e=>e.textContent.includes('Confirm and generate')).map(e=>({html:e.outerHTML,rect:e.getBoundingClientRect().toJSON()}))})`)
    await writeFile(path.join(output, 'image-hitl-diagnostic.json'), JSON.stringify(diagnostic,null,2)); throw new Error(error.message + ': ' + JSON.stringify(diagnostic))
  }
  assert.equal(await evaluate('window.__simulationImageChoice.modelId'), 'gpt-flare-image'); assert.equal(await evaluate('window.__simulationImageChoice.aspectRatio'), '16:9'); assert.equal(await evaluate('window.__simulationImageChoice.extraBody.seed'), 42); assert.equal(await evaluate('window.__simulationImageChoice.extraBody.safe_mode'), false)
  assert.equal(await evaluate('window.__simulationImageAutomatic'),false)
  await click(byText('Test image selection')); await wait(()=>evaluate('window.__simulationImageAutomatic === true'),'Similar image generation was not approved automatically')
  assert.equal(await evaluate('window.__simulationImageDialogs'),1); assert.equal(await evaluate('window.__simulationImageChoice.prompt'),'Another sunset with different colors'); assert.equal(await evaluate('window.__simulationImageChoice.extraBody.seed'),42)
  assert.equal(await evaluate('window.__simulationOtherChatMode'),'ask')
  await evaluate("window.__simulationSetLanguage('it-IT')"); await wait(()=>evaluate("document.body.textContent.includes('Azzera le approvazioni di questa chat')"),'Live Italian translation did not appear')
  await evaluate("window.__simulationSetLanguage('en')"); await click(byText('Reset approvals for this chat')); await click(byText('Test image selection'))
  await wait(()=>evaluate("document.body.textContent.includes('Choose and confirm images')"),'Reset did not restore human approval')
  await wait(()=>evaluate(`(${byLabel('Venice image model')}).value === ''`),'Reset did not clear the previous image model'); assert.equal(await evaluate(`(${byText('Confirm and generate')}).disabled`),true); await click(byText('Cancel'))
  assert.equal(await evaluate('window.__simulationRequestCount'), 4, 'The HITL fixture must not call paid APIs')
  // Real browser canvas composition, with no Venice requests.
  const pixels=await evaluate('window.__simulationCheckLocalMask()')
  assert.deepEqual(pixels.outside,[255,0,0,255],'A local mask changed pixels outside the edited region')
  assert.deepEqual(pixels.inside,[0,0,255,255],'The model edit was not composited inside the mask')
  await click(byText('Test image editing'));await wait(()=>evaluate("document.body.textContent.includes('Remix and edit image')"),'Image editor did not open')
  await click(`[...document.querySelectorAll('label')].findLast(e=>e.textContent==='Paint an edit area')`)
  await click(byLabel('Compatible image model'));await wait(()=>evaluate(`!![...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.includes('Compatible editor'))`),'Compatible model did not appear')
  await wait(()=>evaluate(`(()=>{const option=document.querySelector('[data-model-scroll="venice"] [data-model-id="edit"]');if(!option)return false;const r=option.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()`),'Compatible model is outside the mobile viewport')
  const editOptions=await evaluate(`(()=>{const list=[...document.querySelectorAll('[data-model-scroll="venice"]')].filter(e=>e.getClientRects().length).at(-1);return list?[...list.querySelectorAll('[role="option"]')].map(e=>e.dataset.modelId):[]})()`)
  assert.deepEqual(editOptions,['edit'],'The visible mask-editor list must contain only the compatible editing endpoint')
  await click(`[...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.includes('Compatible editor'))`)
  await click(`document.querySelector('canvas[aria-label="Edit mask and comment points"]')`)
  const stroke=await evaluate(`(()=>{const r=document.querySelector('canvas[aria-label="Edit mask and comment points"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[stroke]});await cdp('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:stroke.x,y:stroke.y+25}]});await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await click(`[...document.querySelectorAll('label')].findLast(e=>e.textContent==='Comment point')`)
  await wait(()=>evaluate(`[...document.querySelectorAll('input[value="point"]')].some(e=>e.checked)`),'The comment tool was not selected after painting')
  await click(`document.querySelector('canvas[aria-label="Edit mask and comment points"]')`)
  await fill('Comment for point 1','Make this blue');await fill('Images in this batch','2');await fill('Editing instructions','Change only the painted area')
  await evaluate(`(async()=>{const input=[...document.querySelectorAll('input[type="file"]')].find(e=>e.closest('.mantine-InputWrapper-root')?.textContent.includes('Additional reference images'));if(!input)throw Error('Missing multi-reference editor input');const files=new DataTransfer();for(const color of ['#00ff00','#0000ff']){const canvas=document.createElement('canvas');canvas.width=canvas.height=64;const context=canvas.getContext('2d');context.fillStyle=color;context.fillRect(0,0,64,64);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));files.items.add(new File([blob],color+'.png',{type:'image/png'}))}input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await wait(()=>evaluate(`document.body.textContent.includes('#0000ff.png')`),'Additional references were not selected')
  await writeFile(path.join(output,'image-editor-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot',{captureBeyondViewport:false})).data,'base64'))
  await click(byText('Confirm and generate edits'));await wait(()=>evaluate('!!window.__simulationEditParams'),'Editing was not confirmed')
  assert.equal(await evaluate('window.__simulationEditParams.localEdit.rect.height > window.__simulationEditParams.localEdit.rect.width'),true,'The mobile brush drag was not painted');assert.equal(await evaluate('window.__simulationEditParams.imageGenerateNum'),2);assert.equal(await evaluate('window.__simulationEditParams.localEdit.width'),64);assert.equal(await evaluate('window.__simulationEditParams.prompt.includes("Make this blue")'),true)
  assert.equal(await evaluate('window.__simulationEditParams.referenceImages.length'),3,'The editor dropped an additional reference image')
  await click(byText('Test privacy settings'));await fill('New PIN or passphrase','123456');await fill('Confirm PIN or passphrase','123456');await click(byText('Save unlock methods'))
  await wait(()=>evaluate("document.body.textContent.includes('Protection settings saved')"),'PIN setup failed')
  await click(byText('Simulate app key lock'));await wait(()=>evaluate(`[...document.querySelectorAll('label')].some(e=>e.textContent==='PIN or passphrase')`),'PIN unlock form is missing');await fill('PIN or passphrase','000000');await click(byText('Unlock'));await wait(()=>evaluate("document.body.textContent.includes('The PIN or device key could not unlock this area')"),'Wrong PIN was not rejected')
  await fill('PIN or passphrase','123456');await click(byText('Unlock'));await wait(()=>evaluate("document.body.textContent.includes('Change PIN or passphrase (optional)')"),'Correct PIN did not unlock')
  await click(switchTrack('Enable biometric or device unlock'));await click(byText('Save unlock methods'));await wait(()=>evaluate("document.body.textContent.includes('Protection settings saved')"),'Device unlock could not be enabled independently')
  await click(switchTrack('Enable PIN or passphrase'));await click(byText('Save unlock methods'));await wait(()=>evaluate(`!document.querySelector('input[autocomplete="new-password"]')`),'PIN did not disable')
  await click(byText('Simulate app key lock'));await wait(()=>evaluate(`!!(${byText('Use device unlock')})`),'Device unlock option is missing');assert.equal(await evaluate(`[...document.querySelectorAll('label')].some(e=>e.textContent==='PIN or passphrase')`),false)
  await writeFile(path.join(output,'security-unlock-mobile.png'),Buffer.from((await cdp('Page.captureScreenshot',{captureBeyondViewport:false})).data,'base64'))
  await click(byText('Use device unlock'));await wait(()=>evaluate(`!!(${byText('Save unlock methods')})`),'Simulated device unlock failed')
  await fill('Background lock delay','30');await wait(()=>evaluate(`(${byLabel('Background lock delay')}).value.startsWith('30')`),'Background lock input did not accept the value');await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await evaluate('document.activeElement.blur()')
  await wait(()=>evaluate(`window.__securitySettingsRead('background-lock-delay-seconds').then(value=>value===30)`),'Background lock delay did not persist')
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'),true,'Privacy settings overflow on mobile')
  assert.equal(await evaluate('window.__simulationRequestCount'),4,'Privacy and edit simulation made a real service request')
  await runMobileReview({click,evaluate,cdp,wait,byText,byLabel,fill,delay,output})
  await runModelPickerReview({click,evaluate,cdp,wait,byText,byLabel,fill,delay,output,viewport})
  await runSearchReview({click,evaluate,cdp,wait,byText,byLabel,output})
  await runPrivacyReview({click,evaluate,cdp,wait,byText,byLabel,output})
  await runImageReview({click,evaluate,wait,byText,byLabel,fill,cdp,output})
  await runSessionWorkspace({click,evaluate,wait,byText,byLabel,fill,cdp,output})
  await runSessionRag({click,evaluate,wait,byText,byLabel,fill,cdp,output})
  await runKnowledgeCollections({click,evaluate,wait,byText,byLabel,fill,cdp,output})
  await runSpeechReview({click,evaluate,wait,byText,byLabel,fill,cdp,delay,output})
  await runMediaArtifactsReview({click,evaluate,wait,byText,cdp,output})
  await runAgentMobileReview({click,evaluate,wait,fill,byText,cdp,output})
  await runLocalOcr({click,evaluate,wait,byText,fill,cdp,output})
  await runKnowledgeFileLimits({evaluate,output})
  await click(byLabel('Audio module enabled (simulation)'))
  for (const [width, height, mobile] of [[1440, 1100, false], [360, 800, true]]) {
    await viewport(width, height, mobile)
    await click(byLabel('Model'))
    await click(`[...document.querySelectorAll('[role="option"]')].findLast(e=>e.offsetHeight&&e.textContent.includes('Kokoro'))`)
    assert.equal(await evaluate(`!!document.querySelector('input[type="file"][accept="audio/*"]')`), false, 'Kokoro unexpectedly offered audio references')
    await click(byLabel('Model'))
    await click(`[...document.querySelectorAll('[role="option"]')].findLast(e=>e.offsetHeight&&e.textContent.includes('Seed Audio 1.0'))`)
    const upload = byLabel('Reference audio')
    await wait(() => evaluate(`!!(${upload})`), 'Reference audio input was missing for Seed Audio')
    await click(`(${upload}).parentElement.querySelector('button')`)
    await wait(() => evaluate(`!!(${byText('From this device')})&&!!(${byText('From local library')})`), 'Audio upload source choices did not open')
    await cdp('Page.setInterceptFileChooserDialog', { enabled: true })
    await click(byText('From this device'))
    await evaluate(`(()=>{const file=(${upload}),transfer=new DataTransfer();transfer.items.add(window.__studioReferenceFixture());file.files=transfer.files;file.dispatchEvent(new Event('change',{bubbles:true}));delete window.__studioReferencePayload})()`)
    await wait(() => evaluate(`!(${byText('From this device')}) && document.body.textContent.includes('reference.wav')`), 'The selected reference did not appear in Studio')
    assert.equal(await evaluate(`!!(${byText('Generate a short preview')})`), false, 'A generic voice preview must not ignore the attached references')
    const promptInput = byLabel('Text to read')
    const referencePrompt = 'Use @Audio1 as the reference for this short recording.'
    await click(promptInput)
    await evaluate(`(${promptInput}).select()`)
    await cdp('Input.insertText', { text: referencePrompt })
    await wait(() => evaluate(`(${promptInput}).value === ${JSON.stringify(referencePrompt)}`), 'Studio did not accept the reference prompt')
    await click(byText('Generate speech'))
    await wait(() => evaluate('window.__studioReferencePayload?.model === "seed-audio-1-0"'), 'Audio reference did not reach the queue request')
    const payload = await evaluate('window.__studioReferencePayload')
    assert.match(payload.prompt, /@Audio1/)
    assert.equal(payload.reference_audio_urls.length, 1)
    assert.match(payload.reference_audio_urls[0], /^data:audio\/wav;base64,UklGR/)
    assert.equal(payload.duration_seconds, undefined)
    assert.equal(payload.voice, undefined)
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
    await evaluate(`(${upload}).closest('.mantine-InputWrapper-root').scrollIntoView({block:'center',behavior:'instant'})`)
    await writeFile(path.join(output, `studio-audio-reference-${width}.png`), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: false })).data, 'base64'))
    await click(`(${upload}).parentElement.querySelector('button[aria-label="Clear selection"]')`)
    await cdp('Page.setInterceptFileChooserDialog', { enabled: false })
  }
  for (const [width, height, mobile] of [[1440, 1100, false], [360, 800, true]]) {
    await viewport(width, height, mobile)
    const option = text => `[...document.querySelectorAll('[role="option"]')].findLast(e=>e.offsetHeight&&e.textContent.trim().includes(${JSON.stringify(text)}))`
    const voiceDialog = `[...document.querySelectorAll('[role="dialog"]')].findLast(e=>e.textContent.includes('ElevenLabs voice library'))`
    const count = text => evaluate(`(${voiceDialog})?.querySelector('[role="status"]')?.textContent.includes(${JSON.stringify(text)})`)
    if (!await evaluate(`!!(${byText('Browse ElevenLabs voices')})`)) {
      await click(byLabel('Model'))
      await click(option('ElevenLabs V4'))
    }
    await click(byText('Browse ElevenLabs voices'))
    await click(byLabel('Voice language'))
    await click(option('Italian'))
    await wait(() => count('13 voices found'), 'First-language voice count did not match')
    assert.equal(await evaluate(`(${byLabel('Only voices with this language listed first')}).checked`), true)
    assert.equal(await evaluate(`(${voiceDialog}).textContent.includes('English voice')`), false)
    await click(byText('Next page'))
    await wait(() => count('13–13'), 'Final voice page did not agree with the total')
    await click(byLabel('Only voices with this language listed first'))
    await wait(() => count('14 voices found'), 'First-language setting could not be disabled')
    await click(byLabel('Only voices with this language listed first'))
    await click(byLabel('Also listed in'))
    await click(option('Spanish'))
    await wait(() => count('1 voice found'), 'Second-language filter did not reduce the count')
    await fill('Search voices', 'narrazione calda')
    await wait(() => evaluate(`window.__voiceSearchQuery === 'narration' && (${voiceDialog})?.textContent.includes('Italian voice 1')`), 'Natural-language voice query did not match')
    await click(byText('Play voice preview'))
    await wait(() => evaluate(`(${voiceDialog}).querySelector('audio')?.duration > 0`), 'Public voice preview did not decode')
    assert.equal(await evaluate(`(${voiceDialog}).scrollWidth <= (${voiceDialog}).clientWidth`), true)
    await writeFile(path.join(output, `studio-voice-picker-${width}.png`), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: false })).data, 'base64'))
    await click(byText('Use this voice'))
    await wait(() => evaluate(`(${byLabel('Custom voice ID')})?.value === 'voiceFixture00000001'`), 'Selected voice did not reach Studio')
  }
  await viewport(412, 915, true)
  const pages=auditPages(cdp,{exceptions,requests});try{await runMobilePages({cdp,evaluate,click,wait,output,openPage:pages.open,onStep:value=>{lastAction=value}})}finally{await pages.close()}
  assert.deepEqual(exceptions, [], 'Browser exceptions')
  const external = requests.filter(url => !/^(http:\/\/127\.0\.0\.1:4174\/|data:|blob:)/.test(url))
  assert.deepEqual(external, [], 'UI simulation made an unexpected external request')
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ passed: true, viewports: ['1440x1100', '412x915'], assertions: ['local OCR setup without implicit downloads', 'editable idle window', 'Vulkan selection within modal', 'local OCR Italian narrow-window layout', 'local OCR model selection', 'no automatic API calls', 'load catalog', 'choose a live model voice', 'generate audio', 'export local media', 'show error without retry', 'disable module', 'delete local media', 'no horizontal mobile overflow', 'image HITL selection', 'per-call moderation and seed approval', 'similar generation approval', 'chat approval isolation', 'approval reset', 'live language change', 'canvas mask preserves outside pixels', 'compatible edit model filtering', 'percent comment points', 'mobile mask brush drag', 'batch editing approval', 'PIN setup and wrong PIN rejection', 'independent PIN and device unlock settings', 'simulated device unlock', 'production project dropdown touch selection', 'Back closes dropdown before panel', 'catalog option privacy badges', 'Enter inserts newline without generation', 'readable model pricing', 'history long press actions', 'touch scroll of allowed settings', 'encrypted visual library preview', 'library category filtering', 'protect library item', 'protected library re-authentication', 'Back preserves route', 'chat privacy inheritance and isolation', 'explicit privacy downgrade consent', 'chat receipt compatibility consent', 'chat encrypted tool consent', 'incompatible privacy model warning', 'independent global and Venice pause toggles', 'separate engine selection', 'disabled profile greys Venice search', 'native tool privacy warning and cancel', 'encrypted tool transport consent', 'reference crop touch drag', 'crop alpha and pixel accuracy', 'original reference unchanged', 'explicit video quote and duration', 'secure receipt consent', 'image processing multipart request', 'processed image saved locally', 'browser Intel-root DCAP verification', 'tampered quote rejection in browser', 'TCB collateral signer restrictions', 'QE collateral signer restrictions', 'no browser exceptions', 'no external requests'], requests: await evaluate('window.__simulationRequestCount'), exceptions }, null, 2))
  console.log('Venice Studio browser simulation passed; desktop/mobile screenshots saved.')
} catch(error) {
  if(cdp&&evaluate){try{await writeFile(path.join(output,'failure.png'),Buffer.from((await cdp('Page.captureScreenshot',{captureBeyondViewport:false})).data,'base64'));await writeFile(path.join(output,'failure.json'),JSON.stringify({error:String(error),lastAction,...await evaluate(`({body:document.body.innerText,dialogs:[...document.querySelectorAll('[role="dialog"]')].map(e=>e.outerHTML.slice(0,10000))})`)},null,2))}catch{}}
  console.error(JSON.stringify({error:String(error),stack:error?.stack,lastAction,exceptions,chromeLog:chromeLog.slice(-4000),serverLog:serverLog.slice(-2000),requests:requests.slice(-30)},null,2)); throw error
} finally {
  socket?.close(); chrome.kill('SIGTERM'); vite.kill('SIGTERM'); await writeFile(path.join(output, 'vite.log'), serverLog); await writeFile(path.join(output, 'chrome.log'), chromeLog)
}
