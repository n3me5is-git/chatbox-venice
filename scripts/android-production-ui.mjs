import {createServer} from 'node:http'
import {build} from 'esbuild'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdir,writeFile} from 'node:fs/promises'
const output='test-results/android-production-ui',app='io.github.n3me5is.chatboxvenice'
await mkdir(output,{recursive:true})
await build({stdin:{contents:"export {createDefaultSettings} from './packages/chatbox-core/src/domain/settings/settings-defaults'; export {encodePersistedSettings} from './packages/chatbox-core/src/domain/settings/settings-migrations'",resolveDir:process.cwd()},outfile:output+'/defaults.mjs',bundle:true,platform:'node',format:'esm'})
const {createDefaultSettings,encodePersistedSettings}=await import(pathToFileURL(resolve(output+'/defaults.mjs')))
const fixtureDefaults=encodePersistedSettings({...createDefaultSettings(),languageInited:true})
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',timeout:30000}).trim(),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
assert.equal(adb('shell','getprop','ro.kernel.qemu'),'1','This destructive fixture is for disposable emulators only')
adb('install','-r','android/app/build/outputs/apk/debug/app-debug.apk')
adb('shell','pm','grant',app,'android.permission.POST_NOTIFICATIONS')
adb('reverse', 'tcp:4176', 'tcp:4176')
adb('shell','am','start','-n',app+'/.MainActivity')
let socket,serial=0,pending=new Map(),cdp,evaluate,embeddingRequest,started,requestAt
const fixtureRequests=[]
const audioFixture = Buffer.alloc(2044)
Buffer.from('52494646f407000057415645666d74201000000001000100401f0000803e00000200100064617461d0070000', 'hex').copy(audioFixture)
let audioQueueRequest
const toolPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGP4n8bQQAlmGDVg1IBRA4aLAQBXVuUQatgPMQAAAABJRU5ErkJggg==', 'base64')
const scrollableDetails = Object.fromEntries(Array.from({ length: 28 }, (_, index) =>
  ['limit_' + (index + 1), { min: index, max: index + 10 }]))
const chatModels = Array.from({ length: 24 }, (_, index) => {
  const number = String(index + 1).padStart(2, '0')
  return { id: 'fixture-chat-' + number, type: 'text', model_spec: {
    name: 'Fixture Chat ' + number, privacy: 'private', constraints: scrollableDetails,
  } }
})
const fixtureModels = { data: [
  ...chatModels,
  { id: 'fixture-embedding', type: 'embedding', model_spec: { name: 'Fixture embedding', privacy: 'private' } },
  { id: 'fixture-image', type: 'image', model_spec: { name: 'Fixture Image', privacy: 'private', uncensored: false, constraints: { supportsNegativePrompt: true, ...scrollableDetails } } },
  { id: 'fixture-image-edit', type: 'inpaint', model_spec: { name: 'Fixture Image Edit', privacy: 'private', uncensored: false, constraints: { maxInputImages: 1 } } },
  { id: 'fixture-multi-edit', type: 'inpaint', model_spec: { name: 'Fixture Multi Edit', privacy: 'anonymized', uncensored: false, constraints: { maxInputImages: 3 } } },
  { id: 'seed-audio-1-0', type: 'music', model_spec: { name: 'Seed Audio 1.0', constraints: scrollableDetails, supports_reference_audios: true, max_reference_audios: 3, voices: ['Describe in prompt', 'Tim'] } },
  { id: 'tts-elevenlabs-v4', type: 'tts', model_spec: { name: 'ElevenLabs V4', voices: ['Rachel'], supports_custom_voice_id: true } },
] }
const server = createServer(async (request, response) => {
  fixtureRequests.push({ method: request.method, path: request.url })
  response.setHeader('Access-Control-Allow-Origin', '*')
  response.setHeader('Access-Control-Allow-Private-Network', 'true')
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  response.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] || 'Authorization, Content-Type')
  if (request.method === 'OPTIONS') { response.writeHead(204).end(); return }
  let body = ''
  for await (const chunk of request) {
    body += chunk
    if (body.length > 1024 * 1024) { response.writeHead(413).end(); return }
  }
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  response.setHeader('Content-Type', 'application/json')
  if (path.endsWith('/embeddings')) {
    embeddingRequest = { response, body: JSON.parse(body) }
    requestAt = Date.now()
  } else if (path.endsWith('/api_keys/rate_limits')) {
    response.end(JSON.stringify({ data: { balances: { USD: 0, DIEM: 1.25, BUNDLED_CREDITS: 5 } } }))
  } else if (path.endsWith('/image/background-remove')) {
    response.setHeader('Content-Type', 'image/png')
    response.end(toolPng)
  } else if (path.endsWith('/audio/queue')) {
    audioQueueRequest = JSON.parse(body)
    response.end(JSON.stringify({ model: 'seed-audio-1-0', queue_id: 'android-reference-job', status: 'QUEUED' }))
  } else if (path.endsWith('/audio/retrieve')) {
    response.setHeader('Content-Type', 'audio/wav')
    response.end(audioFixture)
  } else if (path.endsWith('/audio/complete')) {
    response.end(JSON.stringify({ success: true }))
  } else {
    // Also exercise compatible gateways that return the unfiltered list for the TTS query.
    response.end(JSON.stringify(fixtureModels))
  }
})
await new Promise(resolve => server.listen(4176, '127.0.0.1', resolve))
const report={device:'Android emulator API35',actualProductionApp:true,syntheticProvider:true,cloudModelCalls:0,fixtureRequests,networkErrors:[]},errors=[]
async function wait(check,message,timeout=60000){const end=Date.now()+timeout;while(Date.now()<end){try{const value=await check();if(value)return value}catch{}await delay(150)}throw Error(message)}
const snap=async name=>{if(evaluate)await evaluate(`document.visibilityState==='visible'?Promise.race([new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),new Promise(resolve=>setTimeout(resolve,500))]):true`);await delay(150);await writeFile(output+'/'+name+'.png',execFileSync('adb',['exec-out','screencap','-p'],{timeout:30000}))}
try{
 const connect=async()=>{
 const pid=await wait(()=>adb('shell','pidof',app),'App process did not start')
 adb('forward','tcp:9223','localabstract:webview_devtools_remote_'+pid)
 const target=await wait(async()=>{const rows=await(await fetch('http://127.0.0.1:9223/json')).json();return rows.find(row=>row.type==='page')},'Production WebView debugger unavailable')
 socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject})
 cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method))},25000);pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}});socket.send(JSON.stringify({id,method,params}))})
 socket.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const task=pending.get(message.id);if(task){pending.delete(message.id);message.error?task.reject(Error(message.error.message)):task.resolve(message.result)}}
  if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text)
  if(message.method==='Network.loadingFailed')report.networkErrors.push({error:message.params.errorText,blockedReason:message.params.blockedReason,cors:message.params.corsErrorStatus})
  if(message.method==='Runtime.consoleAPICalled'&&message.params.type==='error'){errors.push(message.params.args.map(arg=>arg.value||arg.description||arg.type).join(' '));for(const arg of message.params.args)if(arg.objectId)void cdp('Runtime.callFunctionOn',{objectId:arg.objectId,functionDeclaration:'function(){try{return this instanceof Error?this.stack:JSON.stringify(this)}catch{return String(this)}}',returnByValue:true}).then(result=>errors.push(String(result.result.value).slice(0,3000))).catch(()=>{})}
  if(message.method==='Fetch.requestPaused'){const {requestId,request}=message.params;if(request.url.includes('fixture.invalid')){
    if(request.url.includes('/embeddings')){embeddingRequest={requestId,body:JSON.parse(request.postData)};requestAt=Date.now()}
    else void cdp('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify({data:[{id:'fixture-embedding',type:'embedding',model_spec:{name:'Fixture embedding',privacy:'private'}}]})).toString('base64')})
   }else void cdp('Fetch.continueRequest',{requestId})}
 }
 evaluate=async expression=>{const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value}
 await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Network.enable')
 }
 await connect()
 await wait(()=>evaluate(`!!window.Capacitor?.nativePromise&&!!document.getElementById('root')?.children.length&&!document.querySelector('.startup-error')`),'Production renderer did not initialize',90000)
 await wait(()=>evaluate(`window.Capacitor.nativePromise('CapacitorSQLite','query',{database:'chatbox.db',statement:"SELECT value FROM key_value WHERE key='settings'",values:[]}).then(rows=>JSON.parse(rows.values?.[0]?.value||'null')?.languageInited===true)`),'First-launch language initialization did not settle')
 await delay(1500)
 // Seed only this disposable app's real SQLite settings, never production source/test hooks.
 await evaluate(`(async()=>{const call=(method,args)=>window.Capacitor.nativePromise('CapacitorSQLite',method,args);const rows=await call('query',{database:'chatbox.db',statement:"SELECT value FROM key_value WHERE key='settings'",values:[]});const settings={...${JSON.stringify(fixtureDefaults)},...JSON.parse(rows.values?.[0]?.value||'null')};Object.assign(settings,{language:'it-IT',languageInited:true,theme:0,defaultEmbeddingModel:{provider:'venice',model:'fixture-embedding'},defaultChatModel:{provider:'venice',model:'fixture-chat-01'},hideChatboxProviders:true});settings.providers={...settings.providers,venice:{apiKey:'SYNTHETIC-UI-FIXTURE',apiHost:'http://127.0.0.1:4176/api/v1',models:[{modelId:'fixture-embedding',type:'embedding'},...${JSON.stringify(chatModels.map(model => ({ modelId: model.id, type: 'chat', nickname: model.model_spec.name, vendorMetadata: { ...model.model_spec, veniceType: 'text' } }))) }],venice:{enabled:true,audioEnabled:true,showOtherModels:true}}};await call('run',{database:'chatbox.db',statement:"INSERT OR REPLACE INTO key_value(key,value) VALUES ('settings',?)",values:[JSON.stringify(settings)]});})()`)
 report.seededSettings=await evaluate(`(async()=>{const call=(method,args)=>window.Capacitor.nativePromise('CapacitorSQLite',method,args);const rows=await call('query',{database:'chatbox.db',statement:"SELECT value FROM key_value WHERE key='settings'",values:[]});return JSON.parse(rows.values?.[0]?.value||'null')})().then(s=>({language:s?.language,initialized:s?.languageInited,embedding:s?.defaultEmbeddingModel,syntheticProvider:s?.providers?.venice?.apiKey==='SYNTHETIC-UI-FIXTURE'}))`);assert.equal(report.seededSettings.language,'it-IT')
 socket.close();adb('shell','am','force-stop',app);adb('shell','am','start','-n',app+'/.MainActivity');await connect()
 await wait(()=>evaluate(`!!document.querySelector('.startup-error')||document.readyState==='complete'&&document.body.innerText.length>30`),'App did not restart')
 assert.equal(await evaluate(`!!document.querySelector('.startup-error')`),false,'Production app startup failed: '+errors.join(' | '))
 await delay(2500);report.restartedSettings=await evaluate(`(async()=>{const call=(method,args)=>window.Capacitor.nativePromise('CapacitorSQLite',method,args);const rows=await call('query',{database:'chatbox.db',statement:"SELECT value FROM key_value WHERE key='settings'",values:[]});return JSON.parse(rows.values?.[0]?.value||'null')})().then(s=>({language:s?.language,initialized:s?.languageInited,embedding:s?.defaultEmbeddingModel,syntheticProvider:s?.providers?.venice?.apiKey==='SYNTHETIC-UI-FIXTURE'}))`);assert.equal(report.restartedSettings.language,'it-IT','Persisted fixture settings changed on restart');await evaluate(`location.hash='/settings/knowledge-base'`)
 await wait(()=>evaluate(`!![...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Nuova raccolta')`),'Actual native KB did not open',90000)
 const buttons=await evaluate(`['Nuova raccolta','Apri collezione da cartella'].map(text=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===text);if(!e)return null;const r=e.getBoundingClientRect();return {text,x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}})`)
 assert.ok(buttons.every(Boolean),'Native folder action must actually be present');const width=await evaluate('innerWidth');assert.ok(buttons.every(b=>b.width>=width-48&&b.height>=44),'Native actions are not readable full-width controls');assert.ok(buttons[1].y>=buttons[0].bottom+4,'Native buttons overlap');report.buttons=buttons;report.viewport=await evaluate('({width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme})');await snap('native-knowledge-it-dark')
 const clickExpression=async expression=>{report.lastClick=expression;let box,previous;const end=Date.now()+10000;while(Date.now()<end){const value=await evaluate(`(async()=>{const e=${expression};if(!e||e.disabled)return null;e.scrollIntoView({block:'center',behavior:'instant'});await Promise.race([new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),new Promise(resolve=>setTimeout(resolve,300))]);const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);if(!r.width||!r.height||y<0||y>=innerHeight||!(hit===e||e.contains(hit)))return null;return{x,y}})()`);if(value&&previous&&Math.abs(value.x-previous.x)<.5&&Math.abs(value.y-previous.y)<.5){box=value;break}previous=value;await delay(60)}if(!box)throw Error('Native control missing, disabled or obscured: '+expression);await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[box]});await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
 const click=text=>clickExpression(`[...document.querySelectorAll('button')].findLast(e=>e.textContent.trim()===${JSON.stringify(text)})`)
 await click('Nuova raccolta');await wait(()=>evaluate(`!!document.querySelector('[role="dialog"] input')`),'Collection setup did not open')
 report.formInputs=await evaluate(`[...document.querySelectorAll('[role="dialog"] input')].map(e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {id:e.id,type:e.type,width:r.width,height:r.height,x:r.x,y:r.y,visibility:getComputedStyle(e).visibility,hit:hit?.tagName,hitClass:hit?.className,label:document.querySelector('label[for="'+CSS.escape(e.id)+'"]')?.textContent}})`)
 await clickExpression(`[...document.querySelectorAll('[role="dialog"] label')].findLast(e=>e.textContent.trim()==='Nome della raccolta')`)
 await wait(()=>evaluate(`document.activeElement?.tagName==='INPUT'&&document.activeElement.type==='text'`),'Native text input did not gain focus')
 // WebView's CDP insertText acknowledges the command without entering text on
 // some Android system images. Send actual Android input events to its focused field.
 adb('shell','input','text','NativePDFFixture')
 await wait(()=>evaluate(`[...document.querySelectorAll('[role="dialog"] input')].some(e=>e.type==='text'&&e.value==='NativePDFFixture')`),'Native text input did not receive typing')
 await evaluate(`document.activeElement?.blur();window.Capacitor.nativePromise('Keyboard','hide',{}).catch(()=>{})`)
 await clickExpression(`[...document.querySelectorAll('[role="dialog"] .mantine-Checkbox-label')].find(e=>e.textContent.startsWith('Consento ai provider selezionati per embedding/OCR/STT'))`)
 await wait(()=>evaluate(`[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Crea raccolta'&&!e.disabled)`),'Native collection consent/name did not enable submission')
 await snap('native-create-ready')
 await click('Crea raccolta');await wait(()=>evaluate(`!!document.querySelector('[data-testid="collection-documents"]')`),'Native encrypted collection was not created')
 // A minimal valid single-page PDF. DOM file injection exercises the actual upload handler/vault.
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 560] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],text='BT /F1 20 Tf 40 500 Td (Native PDF fixture) Tj ET';objects.push('<< /Length '+text.length+' >>\nstream\n'+text+'\nendstream');let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((object,i)=>{offsets.push(pdf.length);pdf+=(i+1)+' 0 obj\n'+object+'\nendobj\n'});const xref=pdf.length;pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF'
 await evaluate(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(pdf)}],'native-fixture.pdf',{type:'application/pdf'}));const input=document.querySelector('[data-testid="collection-documents"] input[type="file"]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
 await wait(()=>evaluate(`document.body.innerText.includes('native-fixture.pdf')`),'Native source import failed')
 await click('Leggi documento');await wait(()=>evaluate(`!!document.querySelector('[data-testid="pdf-document-viewer"] canvas')&&document.querySelector('[data-testid="pdf-document-viewer"] canvas').width>100&&document.querySelector('[data-testid="pdf-document-viewer"]').getAttribute('aria-busy')==='false'`),'Actual Android PDF did not render')
 assert.ok(await evaluate(`(()=>{const c=document.querySelector('[data-testid="pdf-document-viewer"] canvas'),p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return p.some((v,i)=>i%4!==3&&v<100&&p[i-i%4+3]===255)})()`),'PDF canvas has no dark content');await snap('native-pdf-source');report.originalPdfRendered=true
 await evaluate(`[...document.querySelectorAll('[role="dialog"]')].at(-1).querySelector('.mantine-CloseButton-root').click()`)
 started=Date.now();await click('Indicizza ora');await wait(()=>embeddingRequest,'Actual index did not request embeddings')
 report.localPreparationMs=requestAt-started;assert.equal(embeddingRequest.body.model,'fixture-embedding');report.embeddingBatchSize=embeddingRequest.body.input.length
 const foreground=await evaluate(`window.Capacitor.nativePromise('KnowledgeIndexingBackground','status',{}).then(v=>v.active)`);assert.equal(foreground,true,'Indexing foreground service did not start')
 adb('shell','input','keyevent','3');await delay(1500)
 assert.equal(await evaluate(`window.Capacitor.nativePromise('KnowledgeIndexingBackground','status',{}).then(v=>v.active)`),true,'Foreground service stopped on HOME')
 embeddingRequest.response.end(JSON.stringify({data:embeddingRequest.body.input.map((_,index)=>({index,embedding:[1,0]})),usage:{total_tokens:20}}))
 await wait(()=>evaluate(`window.Capacitor.nativePromise('KnowledgeIndexingBackground','status',{}).then(v=>!v.active)`),'Foreground indexing did not finish while the app was hidden')
 adb('shell','am','start','-n',app+'/.MainActivity');await wait(()=>evaluate(`!!document.querySelector('[data-testid="indexing-status"]')&&document.querySelector('[data-testid="indexing-status"]').innerText.includes('Indicizzato')`),'Completed background index was not published');await snap('native-indexing-completed');report.backgroundIndexingCompleted=true;report.actualKeystoreAndSQLite=true
 const imageModelButton = 'document.querySelector(\'[aria-label="Modello immagine"]\')'
 const imageModelList = 'document.querySelector(\'[data-model-scroll="image"]\')'
 const chosenImageModel = () => evaluate('(' + imageModelButton + ')?.textContent.trim()')
 const waitForVisible = async (expression, message) => {
   let previous
   await wait(async () => {
     const box = await evaluate('(()=>{const e=' + expression + ';if(!e)return null;const {x,y,width,height,bottom}=e.getBoundingClientRect();return {x,y,width,height,visible:y>=0&&bottom<=innerHeight+1}})()')
     const stable = box?.visible && box.height > 0 && previous && Math.abs(box.y - previous.y) < 0.5
     previous = box
     return stable
   }, message)
 }
 const addImage = async (red) => evaluate('(async()=>{const canvas=document.createElement("canvas");canvas.width=16;canvas.height=16;const ctx=canvas.getContext("2d");ctx.fillStyle="rgb("+'
   + red + '+",0,0)";ctx.fillRect(0,0,16,16);const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));const transfer=new DataTransfer();transfer.items.add(new File([png],"ref-"+'
   + red + '+".png",{type:"image/png"}));const input=document.querySelector(\'input[type="file"][accept="image/*"]\');input.files=transfer.files;input.dispatchEvent(new Event("change",{bubbles:true}));})()')
 const displaySize = adb('shell', 'wm', 'size').match(/(?:Override|Physical) size: (\d+)x(\d+)/g)?.at(-1)?.match(/(\d+)x(\d+)$/)
 assert.ok(displaySize, 'Android display size is unavailable')
 const [, displayWidth, displayHeight] = displaySize.map(Number)
 const swipeUp = () => {
   const x = String(Math.round(displayWidth * .85))
   adb('shell', 'input', 'swipe', x, String(Math.round(displayHeight * .8)), x, String(Math.round(displayHeight * .45)), '460')
 }
 const checkModelDetails = async (id, screenshot, picker) => {
   const drawer = "document.querySelector('[data-venice-model-details=" + JSON.stringify(id) + "]')?.closest('.mantine-Drawer-content')"
   const body = '(' + drawer + ')?.querySelector(".mantine-Drawer-body")'
   const header = '(' + drawer + ')?.querySelector(".mantine-Drawer-header")'
   await waitForVisible(header, 'The Android model details title did not fit in the viewport')
   const headerTop = () => evaluate('(' + header + ').getBoundingClientRect().top')
   const before = await headerTop()
   const pickerScroll = await evaluate('(' + picker + ').scrollTop')
   swipeUp()
   await wait(() => evaluate('(' + body + ')?.scrollTop > 100'), 'Android swipe did not scroll the model details for ' + id)
   assert.ok(Math.abs((await headerTop()) - before) < 1, 'The sheet moved instead of scrolling its body')
   await snap(screenshot)
   adb('shell', 'input', 'keyevent', '4')
   await wait(() => evaluate('!(' + drawer + ')'), 'Android Back did not close the model details')
   assert.equal(await evaluate('(' + picker + ')?.scrollTop'), pickerScroll, 'The picker lost its position')
 }
 report.stage = 'Chat model details'
 await evaluate("location.hash='/'")
 const chatTrigger = "document.querySelector('[data-testid=model-selector-trigger]')"
 const chatPicker = "document.querySelector('[data-chat-model-scroll]')"
 const chatSearch = "document.querySelector('[data-testid=model-search-input]')"
 await clickExpression(chatTrigger)
 await clickExpression(chatSearch)
 adb('shell', 'input', 'text', 'Fixture%sChat')
 await wait(() => evaluate('(' + chatSearch + ').value === "Fixture Chat"'), 'Android chat model search did not receive typing')
 const lastChatModelDetails = '[...(' + chatPicker + ').querySelectorAll("[data-testid=model-option]")].find(row=>row.textContent.includes("Fixture Chat 24"))?.querySelector(\'button[aria-label="Dettagli modello"]\')'
 await clickExpression(lastChatModelDetails)
 const chatPickerPosition = await evaluate('(' + chatPicker + ').scrollTop')
 assert.ok(chatPickerPosition > 100, 'The fixture did not scroll the chat model list')
 await click('Scheda e opzioni del modello')
 await checkModelDetails('fixture-chat-24', 'native-chat-model-details', chatPicker)
 adb('shell', 'input', 'keyevent', '4')
 await wait(() => evaluate("![...document.querySelectorAll('button')].some(e=>e.offsetHeight&&e.textContent.trim()==='Scheda e opzioni del modello')"), 'Back did not close the chat model summary')
 assert.equal(await evaluate('(' + chatPicker + ').scrollTop'), chatPickerPosition, 'Closing the chat model summary reset the list')
 assert.equal(await evaluate('(' + chatSearch + ').value'), 'Fixture Chat', 'Closing the chat details cleared the search')
 adb('shell', 'input', 'keyevent', '4')
 await wait(() => evaluate('!(' + chatPicker + ')'), 'Android Back did not close the restored chat model picker')
 report.stage = 'Image model details'
 for (const [route, label] of [['/image-creator', 'creator'], ['/venice', 'studio']]) {
   await evaluate('location.hash=' + JSON.stringify(route))
   await wait(() => evaluate('!!(' + imageModelButton + ')'), 'Image composer did not open on Android')
   await waitForVisible(imageModelButton, 'The Android model picker was clipped before scrolling')
   await clickExpression(imageModelButton)
   await wait(() => evaluate('(' + imageModelList + ')?.textContent.includes("Fixture Image")'), 'Synthetic image catalog did not load')
   const imageRow = '[...(' + imageModelList + ').querySelectorAll("button")].find(e=>[...e.querySelectorAll("p")].some(p=>p.textContent==="Fixture Image"))'
   if (label === 'studio') {
     const search = '(' + imageModelList + ').closest(".mantine-Drawer-body").querySelector("input")'
     await clickExpression(search)
     adb('shell', 'input', 'text', 'Fixture%sImage')
     await wait(() => evaluate('(' + search + ').value === "Fixture Image"'), 'Android image model search did not receive typing')
     await clickExpression('(' + imageRow + ').parentElement.querySelector("button[aria-label]")')
     await checkModelDetails('fixture-image', 'native-studio-image-model-details', imageModelList)
     assert.equal(await evaluate('(' + search + ').value'), 'Fixture Image', 'Closing details cleared the search')
   } else {
     await clickExpression('(' + imageRow + ').parentElement.querySelector("button[aria-label]")')
     await checkModelDetails('fixture-image', 'native-image-creator-model-details', imageModelList)
   }
   await clickExpression(imageRow)
   await wait(async () => await chosenImageModel() === 'Fixture Image', 'The Android composer did not select the image model')
   await click('Aggiungi prompt negativo')
   await wait(() => evaluate('[...document.querySelectorAll("label")].some(e=>e.textContent==="Elementi da evitare")'), 'Negative prompt did not expand')
   const scroll = "document.querySelector('[data-image-creator-scroll]')"
   await wait(() => evaluate(`(${scroll})?.scrollHeight > (${scroll})?.clientHeight`), 'Expanded image controls did not have a scrollable viewport')
   await evaluate(`(${scroll}).scrollTop = 0`)
   const beforeScroll = await evaluate(`(${imageModelButton}).getBoundingClientRect().top`)
   // Dispatch through Android so the WebView receives a timed gesture through the real touch pipeline.
   swipeUp()
   await wait(() => evaluate(`(${scroll}).scrollTop > 0`), 'A vertical swipe did not move the image content')
   assert.equal(await evaluate(`(${imageModelButton}).getBoundingClientRect().top`), beforeScroll, 'The model selector moved with the form')
   await addImage(120)
   await wait(async () => await chosenImageModel() === 'Fixture Image Edit', 'Same-family edit variant was not selected in Android')
   assert.equal(await evaluate('document.body.innerText.includes("Conferma un modello immagine compatibile")'), false)
   await addImage(200)
   await wait(() => evaluate('document.body.innerText.includes("Conferma un modello immagine compatibile")'), 'The Android composer did not request fallback confirmation')
   await waitForVisible('[...document.querySelectorAll(\'[role="dialog"]\')].find(e=>e.textContent.includes("Conferma un modello immagine compatibile"))', 'Fallback confirmation did not fit in the Android viewport')
   await snap('native-image-' + label + '-confirmation')
   await click('OK')
   await wait(async () => await chosenImageModel() === 'Fixture Multi Edit', 'Fallback did not become the primary selection')
   await clickExpression(imageModelButton)
   await wait(() => evaluate('(' + imageModelList + ')?.textContent.includes("Fixture Multi Edit")'), 'Filtered Android picker did not open')
   assert.equal(await evaluate('(' + imageModelList + ').textContent.includes("Fixture Image Edit")'), false, 'Android picker included a model that accepts only one attachment')
   assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'Android composer overflowed horizontally')
   await waitForVisible(imageModelList, 'Filtered image models did not fit in the Android viewport')
   await snap('native-image-' + label + '-filtered')
   adb('shell','input','keyevent','4')
   await wait(() => evaluate('!(' + imageModelList + ')'), 'Android Back did not close the model picker')
   assert.equal(await chosenImageModel(), 'Fixture Multi Edit', 'Android Back left the composer')
 }
 assert.ok(fixtureRequests.every(request=>!request.path.includes('/image/generate')&&!request.path.includes('/image/edit')), 'An image was generated during the Android UI test')
 report.imageReferencePicker = ['native image creator', 'Venice Studio']
 await wait(() => evaluate('document.body.innerText.includes("1,25 DIEM") && document.body.innerText.includes("Crediti: 5")'), 'Studio did not show the two distinct balances in Italian')
 report.veniceBalances = true
 await clickExpression('[...document.querySelectorAll("label")].find(e=>e.textContent.trim()==="Voce")')
 await wait(() => evaluate('!!document.querySelector(\'input[type="file"][accept="audio/*"]\') || [...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Carica modelli")'), 'Voice composer did not open')
 if (await evaluate('[...document.querySelectorAll("button")].some(e=>e.textContent.trim()==="Carica modelli")')) await click('Carica modelli')
 const labeled = label => `document.getElementById([...document.querySelectorAll('label')].findLast(e=>e.textContent.trim()===${JSON.stringify(label)})?.htmlFor)`
 const option = label => `[...document.querySelectorAll('[role="option"]')].findLast(e=>e.offsetHeight&&e.textContent.includes(${JSON.stringify(label)}))`
 const referenceInput = 'document.querySelector(\'input[type="file"][accept="audio/*"]\')'
 const voicePicker = "document.querySelector('[data-model-scroll=venice]')"
 await clickExpression(labeled('Modello'))
 await wait(() => evaluate('!!(' + voicePicker + ')'), 'The Android voice model picker did not open')
 await clickExpression('(' + option('Seed Audio 1.0') + ').querySelector("button[aria-label]")')
 await checkModelDetails('seed-audio-1-0', 'native-studio-voice-model-details', voicePicker)
 await clickExpression(option('Seed Audio 1.0'))
 report.modelDetailsScroll = ['chat with search and scroll restoration', 'image creator', 'Studio images with search', 'Studio voice']
 await wait(() => evaluate('!!(' + referenceInput + ')'), 'Seed Audio reference input did not appear')
 await clickExpression('(' + referenceInput + ').parentElement.querySelector("button")')
 await wait(() => evaluate('document.body.innerText.includes("Da questo dispositivo") && document.body.innerText.includes("Dalla libreria locale")'), 'Android did not offer both audio upload sources')
 adb('shell', 'input', 'keyevent', '4')
 await wait(() => evaluate('!document.body.innerText.includes("Da questo dispositivo")'), 'Android Back did not close the audio chooser')
 await evaluate(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(audioFixture.toString('base64'))}), c=>c.charCodeAt(0))],'android-reference.wav',{type:'audio/wav'}));const input=${referenceInput};input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
 await wait(() => evaluate('document.body.innerText.includes("android-reference.wav")'), 'The attached audio did not appear')
 await clickExpression('document.querySelector("textarea")')
 adb('shell', 'input', 'text', '@Audio1%sNative%sreference')
 await wait(() => evaluate('document.querySelector("textarea").value.includes("@Audio1")'), 'Android did not enter the reference prompt')
 await evaluate(`document.activeElement?.blur();window.Capacitor.nativePromise('Keyboard','hide',{}).catch(()=>{})`)
 await snap('native-studio-audio-reference-it')
 await click('Genera voce')
 await wait(() => audioQueueRequest, 'The Android reference never reached the media service')
 assert.equal(audioQueueRequest.model, 'seed-audio-1-0')
 assert.match(audioQueueRequest.prompt, /@Audio1/)
 assert.deepEqual(audioQueueRequest.reference_audio_urls, ['data:audio/wav;base64,' + audioFixture.toString('base64')])
 assert.equal(audioQueueRequest.voice, undefined)
 await wait(() => fixtureRequests.some(request => request.path.endsWith('/audio/complete')), 'The simulated reference generation did not finish')
 report.audioReferenceGeneration = true
 report.stage='Studio history'
 await click('Cronologia')
 await wait(() => evaluate('[...document.querySelectorAll(\'[role="dialog"]\')].some(e=>e.innerText.includes("@Audio1 Native reference"))'), 'The Android voice history did not show the generation')
 adb('shell', 'input', 'keyevent', '4')
 await wait(() => evaluate('![...document.querySelectorAll(\'[role="dialog"]\')].some(e=>e.innerText.includes("@Audio1 Native reference"))'), 'Back did not close the voice history')
 const studioTab = label => '[...document.querySelectorAll("label")].find(e=>e.textContent.trim()===' + JSON.stringify(label) + ')'
 report.stage='Image tool generation and history'
 await clickExpression(studioTab('Strumenti immagine'))
 await evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d');ctx.fillStyle='#ff6600';ctx.fillRect(0,0,32,32);const png=await new Promise(r=>canvas.toBlob(r));const transfer=new DataTransfer();transfer.items.add(new File([png],'android-background.png',{type:'image/png'}));const input=document.querySelector('input[type="file"]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
 await click('Conferma e rimuovi sfondo')
 const toolCard = 'document.querySelector("[data-image-tool-result]")'
 await wait(() => evaluate('!!(' + toolCard + ')'), 'Android did not show a compact processed-image result')
 await wait(() => evaluate('(' + toolCard + ')?.querySelector("img")?.naturalWidth > 0'), 'Android did not show the processed image thumbnail')
 assert.equal(await evaluate('(' + toolCard + ').getBoundingClientRect().height < 180'), true, 'The Android processing result is too large')
 await waitForVisible(toolCard, 'The Android image tool result did not scroll into view')
 await snap('native-image-tool-result')
 const activeHistory = `[...document.querySelectorAll('[role="dialog"]')].find(e=>e.getClientRects().length&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&e.querySelector('[role="heading"],h2')?.textContent.trim()==='Cronologia')`
 for (const [tab, historyLabel] of [['Immagini', 'Cronologia'], ['Strumenti immagine', 'Cronologia']]) {
   await clickExpression(studioTab(tab))
   await clickExpression(`[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(historyLabel)}||e.textContent.trim()===${JSON.stringify(historyLabel)})`)
   await wait(() => evaluate('!!(' + activeHistory + ')'), 'Android history did not open')
   if (tab === 'Immagini') {
     assert.equal(await evaluate('!!document.querySelector(\'[aria-label="Anteprima: Rimuovi sfondo"]\')'), false, 'The normal image history included a tool result')
     adb('shell','input','keyevent','4')
     await wait(() => evaluate('!(' + activeHistory + ')'), 'Back did not close image history')
   }
 }
 const toolRow = 'document.querySelector("[data-creation-history-item]")'
 await wait(() => evaluate('(' + toolRow + ')?.querySelector("img")?.naturalWidth > 0'), 'Android tool history did not load the thumbnail')
 await clickExpression('(' + toolRow + ').querySelector(\'[aria-label="Azioni sulla creazione"]\')')
 await wait(() => evaluate('[...document.querySelectorAll(\'[role="menuitem"]\')].some(e=>e.textContent.trim()==="Elimina dal dispositivo")'), 'Android history actions did not open')
 await snap('native-image-tool-history')
 adb('shell', 'input', 'keyevent', '4')
 await wait(() => evaluate('!!(' + activeHistory + ')&&!!(' + toolRow + ')&&(' + toolRow + ').querySelector(\'[aria-label="Azioni sulla creazione"]\').getAttribute("aria-expanded")!=="true"'), 'Back did not close actions while leaving history open')
 const imageActions = '(' + toolRow + ').querySelector(\'[aria-label="Azioni sulla creazione"]\')'
 const deleteAction = '[...document.querySelectorAll(\'[role="menuitem"]\')].find(e=>e.textContent.trim()==="Elimina dal dispositivo")'
 await clickExpression(imageActions)
 await clickExpression(deleteAction)
 const visibleDialog = `[...document.querySelectorAll('[role="dialog"]')].findLast(e=>e.getClientRects().length&&e.checkVisibility({opacityProperty:true,visibilityProperty:true}))`
 await clickExpression('[...(' + visibleDialog + ').querySelectorAll("button")].find(e=>e.textContent.trim()==="Annulla")')
 assert.equal(await evaluate('!!(' + toolRow + ')'), true, 'Cancel deleted the Android tool result')
 await clickExpression(imageActions)
 await clickExpression(deleteAction)
 await clickExpression('[...(' + visibleDialog + ').querySelectorAll("button")].find(e=>e.textContent.trim()==="Elimina")')
 await wait(() => evaluate('!!(' + activeHistory + ')&&!(' + toolRow + ')'), 'Android deletion did not remove the row in place')
 report.studioHistory = { voice: true, imageToolThumbnail: true, categoryIsolation: true, nativeBack: true, deleteInPlace: true }
 report.stage = 'ElevenLabs voice picker'
 adb('shell', 'input', 'keyevent', '4')
 await wait(() => evaluate('!(' + activeHistory + ')'), 'Android Back did not close the tool history')
 await clickExpression(studioTab('Voce'))
 await clickExpression(labeled('Modello'))
 await clickExpression(option('ElevenLabs V4'))
 await evaluate(`(() => {
   const original = window.fetch.bind(window);
   window.fetch = (input, init) => {
     const url = new URL(input instanceof Request ? input.url : String(input), location.href);
     if (url.origin !== 'https://api.apimodels.app') return original(input, init);
     if (url.pathname.endsWith('/manifest')) return Promise.resolve(Response.json({data:{providers:{elevenlabs:{by_language:{it:2,en:1,es:1}}}}}));
     return Promise.resolve(Response.json({data:{total:2,items:[
       {id:'voiceFixture00000001',name:'Italian lead',languages:['it','es'],description:'Voce di prova.',uses:10},
       {id:'voiceFixture00000002',name:'English lead',languages:['en','it']},
     ]}}));
   };
 })()`)
 await click('Esplora le voci ElevenLabs')
 const voiceViewport = await evaluate('window.visualViewport.height')
 const voiceDialog = `[...document.querySelectorAll('[role="dialog"]')].findLast(e=>e.textContent.includes('Libreria voci ElevenLabs'))`
 const voiceCount = text => evaluate(`(${voiceDialog})?.querySelector('[role="status"]')?.textContent.includes(${JSON.stringify(text)})`)
 await clickExpression(labeled('Lingua della voce'))
 await clickExpression(option('Italiano'))
 await wait(() => voiceCount('1 voce trovata'), 'The Android first-language filter did not report the filtered count')
 const primary = labeled('Solo voci con questa lingua al primo posto')
 assert.equal(await evaluate(`(${primary}).checked`), true)
 await clickExpression(primary)
 await wait(() => voiceCount('2 voci trovate'), 'The Android language checkbox did not broaden the results')
 await clickExpression(primary)
 await clickExpression(labeled('Presente anche in'))
 await clickExpression(option('Spagnolo'))
 await wait(() => voiceCount('1 voce trovata'), 'The Android second-language filter did not keep the matching voice')
 await wait(() => evaluate(`document.activeElement !== (${labeled('Presente anche in')}) && window.visualViewport.height >= ${voiceViewport - 24}`), 'The keyboard did not close after selecting a language')
 await evaluate(`(${voiceDialog}).querySelector('[role="status"]').scrollIntoView({block:'center',behavior:'instant'})`)
 await snap('native-studio-voice-library-it')
 await click('Usa questa voce')
 await wait(() => evaluate(`!(${voiceDialog}) && [...document.querySelectorAll('input')].some(e=>e.value==='voiceFixture00000001')`), 'The Android picker did not transfer the selected voice ID')
 report.voiceLibrary = { firstLanguage: true, secondLanguage: true, exactCount: true, applyVoiceId: true, italian: true }
 report.passed=true
}catch(error){report.passed=false;report.error=String(error);try{if(cdp)await snap('failure');if(evaluate)report.body=await evaluate('document.body.innerText');report.logcat=adb('logcat','-d','-t','300').slice(-30000)}catch{}throw error}finally{report.browserErrors=errors;await writeFile(output+'/report.json',JSON.stringify(report,null,2));socket?.close();if(embeddingRequest?.response&&!embeddingRequest.response.writableEnded)embeddingRequest.response.end('{}');server.close()}
