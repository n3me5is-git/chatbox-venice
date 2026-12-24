import {beforeEach,expect,it,vi} from 'vitest'
import {tool} from 'ai'
import {z} from 'zod'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {LocalMCPServer} from '../../../main/local-mcp/server'
import {defaultLocalMCPPermissions,LocalMCPApplicationSchema,type LocalMCPGrant,type LocalMCPTool} from '@shared/local-mcp'
import { MCP_DOWNLOAD_GRACE, MCP_UNCLAIMED_OUTPUT_AGE, MCP_WORKSPACE_IDLE } from './retention'
const state=vi.hoisted(()=>({settings:new Map<string,unknown>(),headers:new Map<string,any>(),live:[] as any[],locked:new Set<string>(),appLocked:false,count:0,call:vi.fn(),models:vi.fn(),dispose:vi.fn(),remove:vi.fn(),aliases:[] as string[],images:[] as any[],search:vi.fn(),media:[] as any[],isMediaActive:vi.fn(),discard:vi.fn(),transfer:vi.fn(),cleanupUploads:vi.fn()}))
vi.mock('@/platform',()=>({default:{type:'desktop',getImageGenerationStorage:()=>({initialize:async()=>{},getPage:async()=>({items:state.images,nextCursor:null})})}}))
vi.mock('@/stores/settingsStore',()=>({settingsStore:{getState:()=>({getSettings:()=>({defaultChatModel:{provider:'openai',model:'configured'}})})}}))
vi.mock('@/packages/vault/runtime',()=>({vaultRuntimeFor:()=>({db:{aliases:async()=>state.aliases,getSetting:async(key:string)=>state.settings.get(key),setSettingIfUnchanged:async(key:string,old:unknown,next:unknown)=>{if(state.settings.get(key)!==old)return false;state.settings.set(key,next);return true}},projects:{isApplicationLocked:async()=>state.appLocked,assertApp:async()=>{if(state.appLocked)throw Error('App locked')},assertStorage:async()=>{},assertSession:async(id:string)=>{if(state.locked.has(id))throw Error('Locked')}},assets:{remove:(key:string)=>state.remove(key)}})}))
vi.mock('@/app/renderer-application',()=>({rendererApplication:{sessions:{repository:{meta:{getAllIncludingHidden:async()=>[...state.headers.values()]}},getSessionHeader:async(id:string)=>state.headers.has(id)?{header:state.headers.get(id)}:null,createSession:async(input:any)=>{const header={...input,id:'created-'+(++state.count)};state.headers.set(header.id,header);return header},updateSessionHeader:async(id:string,patch:any)=>state.headers.set(id,{...state.headers.get(id),...patch}),setSessionSystemPrompt:vi.fn(),deleteSession:vi.fn(async(id:string)=>state.headers.delete(id))}}}))
vi.mock('./backend',()=>{
 const describe = async () => [{name:'app_model',inputSchema:{type:'object',properties:{provider:{type:'string'}},required:['provider'],additionalProperties:false}},{name:'session_file',inputSchema:{type:'object'}}]
 return {describeRouterTools:describe,localMCPTools:describe,handleSessionLocalMCP:(...args:any[])=>state.call(...args)}
})
vi.mock('./knowledge',()=>({applicationKnowledgeTools:async()=>({knowledge_document:tool({inputSchema:z.object({collectionId:z.number(),fileId:z.number()}).strict(),execute:async()=>({text:'Scoped knowledge source'})})})}))
vi.mock('./conversation',()=>({applicationConversationTool:()=>tool({inputSchema:z.object({}),execute:async()=>({sent:true})})}))
vi.mock('./studio',()=>({
  studioSourceFile: async (_grant: unknown, _id: string, path: string) => new File([path], 'clip.mp4', {type: 'video/mp4'}),
  dataURL: async (file: File) => 'data:' + file.type + ';base64,' + btoa(await file.text()),
  applicationStudioTool:()=>tool({inputSchema:z.object({action:z.enum(['catalog','describe','generate'])}),execute:async()=>({studio:true})}),
  applicationVoiceLibraryTool:()=>tool({inputSchema:z.object({action:z.enum(['search','preview'])}),execute:async()=>({voices:[]})}),
}))
vi.mock('./uploads',()=>({mcpUploadSchema:z.object({}),uploadMCPFile:vi.fn(),cleanupMCPUploads:state.cleanupUploads}))
vi.mock('./resource-transfer',()=>({transferMCPResource:state.transfer}))
vi.mock('@/packages/session-resources/files',()=>({sessionFiles:{}}))
vi.mock('@/packages/venice/service',()=>({veniceConfiguration:()=>({apiKey:'test-secret',options:{enabled:true}}),veniceMediaService:{list:async()=>state.media,removeVoice:vi.fn(),isActive:state.isMediaActive,discardTemporary:state.discard}}))
vi.mock('@/packages/web-search/venice',()=>({VeniceSearch:class {
  constructor(_key:string,_host:string|undefined,private readonly engine:string){}
  search(query:string,signal:AbortSignal){return state.search(this.engine,query,signal)}
}}))
vi.mock('@/stores/imageGenerationActions',()=>({getImageGenerationService:()=>({getSnapshot:()=>({currentGeneratingId:null}),getRecord:async(id:string)=>state.images.find(row=>row.id===id),deleteRecord:vi.fn(async(id:string)=>{state.images=state.images.filter(row=>row.id!==id)})})}))
vi.mock('@/packages/multi-agent/runtime',()=>({disposeTemporaryAgentRoot:(id:string)=>state.dispose(id),revokeExternalAgents:vi.fn(),multiAgentRuntime:{stopRoot:vi.fn(),runs:new Map()}}))
import {collectTemporaryMCPContexts,handleApplicationMCP} from './application'
const grant=(mode:'full'|'shadow'|'router',token='test-token'):LocalMCPGrant=>({running:true,sessionId:'application',endpointId:crypto.randomUUID(),application:LocalMCPApplicationSchema.parse({name:mode,mode,manageChats:true,providers:['venice']}),url:'http://127.0.0.1:3000/mcp',token,startedAt:1,permissions:{...defaultLocalMCPPermissions,writeFiles:true,models:true,venice:true}})
const call=(grant:LocalMCPGrant,name:string,args:Record<string,unknown>={})=>handleApplicationMCP({id:crypto.randomUUID(),operation:'call_tool',grant,name,arguments:args},new AbortController().signal)
beforeEach(()=>{state.settings.clear();state.headers.clear();state.live=[];state.locked.clear();state.appLocked=false;state.count=0;state.aliases=[];state.images=[];vi.clearAllMocks();state.dispose.mockResolvedValue([]);state.remove.mockImplementation(async(key:string)=>{state.aliases=state.aliases.filter(alias=>alias!==key)});state.call.mockResolvedValue({text:'Result'});vi.stubGlobal('window',{dispatchEvent:vi.fn(),electronAPI:{invoke:vi.fn(async(_channel,command,id)=>command==='list'?state.live:state.live.find(item=>item.endpointId===id)||{running:false})}})})
beforeEach(() => {
 state.media = []
 state.isMediaActive.mockReturnValue(false)
 state.cleanupUploads.mockResolvedValue(undefined)
 state.discard.mockImplementation(async(id:string)=>{ state.media = state.media.filter(row=>row.id!==id) })
})
it('confines shadows to their own contexts, rejects another endpoint and never lists locked names',async()=>{
  const a=grant('shadow','a'),b=grant('shadow','b');state.live=[a,b]
  state.headers.set('personal',{id:'personal',name:'Private business chat',settings:{}})
  const created=await call(a,'app_contexts',{action:'create',request_id:'create-one'}) as any
  expect(state.headers.get(created.sessionId)).toMatchObject({hidden:true,settings:{}})
  await expect(call(a,'app_contexts',{action:'get',sessionId:'personal'})).rejects.toThrow('only its own')
  await expect(call(b,'app_contexts',{action:'get',sessionId:created.sessionId})).rejects.toThrow('another MCP endpoint')
  const full=grant('full','full');state.live.push(full);state.locked.add('personal')
  expect(JSON.stringify(await call(full,'app_contexts',{action:'list'}))).not.toContain('Private business chat')
})
it('does not create duplicate contexts or execute paid tools twice after an identical retry',async()=>{
  const g=grant('shadow');state.live=[g]
  const first=await call(g,'app_contexts',{action:'create',request_id:'one'}) as any
  expect(await call(g,'app_contexts',{action:'create',request_id:'one'})).toEqual(first);expect(state.count).toBe(1)
  const input={sessionId:first.sessionId,name:'app_model',arguments:{provider:'venice'},request_id:'paid-one'}
  await call(g,'app_call',input);await call(g,'app_call',input);expect(state.call).toHaveBeenCalledTimes(1)
  await expect(call(g,'app_call',{...input,arguments:{provider:'openai'}})).rejects.toThrow('new request_id')
  await expect(call(g,'app_call',{...input,request_id:'other',name:'session_js'})).rejects.toThrow('permissions')
})
it('router exposes only model/Studio/transfer tools, rejects a chat API and keeps inputs isolated',async()=>{
  const g=grant('router');state.live=[g]
  const tools=await handleApplicationMCP({id:'list',operation:'list_tools',grant:g},new AbortController().signal) as any[]
  expect(tools.map(tool=>tool.name)).toContain('app_model');expect(tools.map(tool=>tool.name)).toContain('venice_studio')
  expect(tools.map(tool=>tool.name)).toContain('venice_voice_library');expect(tools.map(tool=>tool.name)).not.toContain('venice_raw')
  for(const name of ['app_contexts','app_conversation','app_call','session_file','agent_spawn','web_search'])expect(tools.map(tool=>tool.name)).not.toContain(name)
  await expect(call(g,'app_contexts',{action:'list'})).rejects.toThrow('permissions')
  await expect(call(g,'app_model',{provider:'venice'})).rejects.toThrow('arguments')
  await call(g,'app_model',{provider:'venice',request_id:'paid'})
  expect(state.call).toHaveBeenCalledWith(expect.objectContaining({arguments:{provider:'venice'},grant:expect.objectContaining({sessionId:'created-1'})}),expect.any(AbortSignal))
})
it('returns structured validation errors and request IDs without exposing credentials or media', async () => {
  const g = grant('router')
  g.application!.veniceRaw = true
  g.application!.automaticStudio = true
  state.live = [g]
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    detail: [{ loc:['body','video_url'], msg:'Invalid data:video/mp4;base64,AAAA', input:'private' }],
    request: { prompt:'private' }, error:'test-secret'
  }, { status:400,headers:{ 'x-request-id':'v-012' } }))
  try {
    const result = await call(g, 'venice_raw', {method:'POST',path:'/video/quote',body:{model:'future'},request_id:'quote-02'})
    expect(result).toMatchObject({status:400,requestId:'v-012',json:{ detail:[{loc:['body','video_url'],msg:'Invalid [media]'}] }})
    expect(JSON.stringify(result)).not.toMatch(/test-secret|private|AAAA/)
  } finally { send.mockRestore() }
})
it('maps raw workspace files only with permission and preserves ordered references', async () => {
  const g = grant('router')
  g.application!.veniceRaw = true
  g.application!.automaticStudio = true
  state.live = [g]
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ result: 'ok' }))
  const payload = { method: 'POST', endpoint: '/video/queue', request_id: 'scene-2', body: { model: 'future', custom: true },
    files: { video_url: 'source', reference_video_urls: ['a','b'] } }
  try {
    await call(g, 'venice_raw', payload)
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({ ...payload.body, video_url: 'data:video/mp4;base64,c291cmNl',
      reference_video_urls: ['data:video/mp4;base64,YQ==','data:video/mp4;base64,Yg=='] })
    await call(g, 'venice_raw', payload)
    g.permissions.readFiles = false
    await expect(call(g, 'venice_raw', { ...payload, request_id: 'blocked' })).rejects.toThrow('permission')
    expect(send).toHaveBeenCalledOnce()
  } finally { send.mockRestore() }
})
it('keeps voice lookup and authorized raw inference outside temporary workspaces', async () => {
  const g = grant('router')
  g.application!.veniceRaw = true
  const known = { method: 'GET', path: '/models', query: { type: 'video' } }
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ data: [] }))
  state.live = [g]
  try {
    await expect(call(g, 'venice_voice_library', { action: 'search' })).resolves.toEqual({ voices: [] })
    await expect(call(g, 'venice_raw', known)).resolves.toMatchObject({ ok: true, json: { data: [] } })
    await expect(call(g, 'venice_raw_transport')).resolves.toMatchObject({ baseUrl: 'http://127.0.0.1:3000/venice/api/v1',
      maxResponseBytes: 50 * 1024 * 1024, maxVideoJsonRequestBytes: 68 * 1024 * 1024 })
    await expect(call(g, 'authorize_venice_http')).rejects.toThrow('permissions')
    expect(fetch).toHaveBeenCalledOnce()
    expect(state.count).toBe(0)
    g.application!.veniceRaw = false
    await expect(call(g, 'venice_raw', known)).rejects.toThrow('permissions')
    await expect(call(g, 'venice_raw_transport')).rejects.toThrow('permissions')
    expect(fetch).toHaveBeenCalledOnce()
  } finally { fetch.mockRestore() }
})
it('keeps the full granted tool schema stable across lock, unlock and background approval', async () => {
 const g = { ...grant('router'), keepWhileLocked: true }
 state.live = [g]
 const request = (locked: boolean) => handleApplicationMCP({ id: 'list', operation: 'list_tools', grant: g, locked }, new AbortController().signal)
 const configured = await request(false) as any[]
 expect(configured.find(member=>member.name==='venice_studio').inputSchema.properties.action.enum).toContain('generate')
 state.appLocked = true
 expect(await request(true)).toEqual(configured)
 const callLocked = (action: string) => handleApplicationMCP({ id: 'studio', operation: 'call_tool', name: 'venice_studio', arguments: { action }, grant: g, locked: true }, new AbortController().signal)
 await expect(callLocked('generate')).rejects.toThrow('Unlock Chatbox')
 expect(await callLocked('catalog')).toEqual({ studio: true })
 const elevated = { ...g, allowOperationsWhileLocked: true }
 state.live = [elevated]
 expect(await handleApplicationMCP({ id: 'list', operation: 'list_tools', grant: elevated, locked: true }, new AbortController().signal)).toEqual(configured)
 expect(state.count).toBe(0)
 state.appLocked = false
 state.live = [g]
 expect(await request(false)).toEqual(configured)
 g.permissions.venice = false
 expect(await request(false)).not.toEqual(expect.arrayContaining([expect.objectContaining({name:'venice_studio'})]))
 await expect(call(g, 'venice_studio', { action: 'catalog' })).rejects.toThrow('permissions')
})
it('keeps the same MCP client usable across lock with background Studio access and refreshes grants after restart', async () => {
 const server = new LocalMCPServer({
   listTools: async (grant,signal) => await handleApplicationMCP({id:'list',operation:'list_tools',grant,locked:state.appLocked},signal) as LocalMCPTool[],
   callTool: (grant,name,args,callId,signal) => handleApplicationMCP({id:callId,operation:'call_tool',grant,name,arguments:args,locked:state.appLocked},signal),
   listResources: async () => [], readResource: async () => ({contents:[]}),
 })
 const config = {sessionId:'application',port:0,keepWhileLocked:true,allowOperationsWhileLocked:true,endpointId:crypto.randomUUID(),
   application:LocalMCPApplicationSchema.parse({name:'Locked Studio',mode:'router',automaticStudio:true}),
   permissions:{...defaultLocalMCPPermissions,venice:true}}
 const start = async (settings: typeof config) => {
   const running = await server.start(settings,'fixture-router-token')
   if (!running.running) throw Error('The fixture router did not start')
   state.live = [running]
   return running
 }
 const client = new Client({name:'studio-regression',version:'1.0'})
 const reconnected = new Client({name:'studio-regression',version:'1.0'})
 const transport = (url:string) => new StreamableHTTPClientTransport(new URL(url), {requestInit:{headers:{Authorization:'Bearer fixture-router-token',Connection:'close'}}})
 try {
   const running = await start(config)
   await client.connect(transport(running.url))
   const original = await client.listTools()
   state.appLocked = true
   expect(await client.listTools()).toEqual(original)
   const generated = await client.callTool({name:'venice_studio',arguments:{action:'generate'}})
   expect(generated.isError).not.toBe(true)
   expect(generated.content).toEqual([{type:'text',text:'{"studio":true}'}])
   state.appLocked = false
   await client.close()
   const updated = await start({...config,port:Number(new URL(running.url).port),permissions:{...config.permissions,venice:false}})
   await reconnected.connect(transport(updated.url))
   expect((await reconnected.listTools()).tools.map(tool=>tool.name)).not.toContain('venice_studio')
 } finally {
   await Promise.all([client.close(),reconnected.close()])
   await server.stop()
 }
})
it('revocation is checked before returning app data and unknown parameters cannot smuggle credentials',async()=>{
  const g=grant('shadow');state.live=[g]
  await expect(call(g,'app_contexts',{action:'create',request_id:'a',settings:{apiKey:'no'}})).rejects.toThrow('arguments')
  state.live=[];await expect(call(g,'app_contexts',{action:'list'})).rejects.toThrow('revoked');expect(state.count).toBe(0)
})
it('keeps only already granted sessions available to an app-wide endpoint with background access', async () => {
  const allowed = { ...grant('full'), keepWhileLocked: true, allowOperationsWhileLocked: true }
  const baseline = { ...grant('full', 'other'), keepWhileLocked: true }
  state.live = [allowed, baseline]
  state.appLocked = true
  state.headers.set('ordinary', { id: 'ordinary', name: 'Allowed document chat' })
  state.headers.set('protected', { id: 'protected', name: 'Hidden protected project' })
  state.locked.add('protected')
  const result = await handleApplicationMCP({ id: 'list', operation: 'call_tool', name: 'app_contexts', arguments: { action: 'list' }, grant: allowed, locked: true }, new AbortController().signal)
  expect(JSON.stringify(result)).toContain('Allowed document chat')
  expect(JSON.stringify(result)).not.toContain('Hidden protected project')
  await expect(call(baseline, 'app_contexts', { action: 'list' })).rejects.toThrow('App locked')
  await expect(call(allowed, 'app_contexts', { action: 'get', sessionId: 'protected' })).rejects.toThrow('Locked')
})

it('refuses cleanup while a paid operation is running, then removes only its own temporary context',async()=>{
  const g=grant('shadow','cleanup-race');state.live=[g]
  state.headers.set('personal',{id:'personal',name:'Keep me',settings:{}})
  const {sessionId}=await call(g,'app_contexts',{action:'create',request_id:'temporary'}) as any
  let finish!:(result:unknown)=>void;state.call.mockImplementation(()=>new Promise(resolve=>finish=resolve))
  const running=call(g,'app_call',{sessionId,name:'app_model',arguments:{provider:'venice'},request_id:'pending'})
  await vi.waitFor(()=>expect(state.call).toHaveBeenCalled())
  await expect(call(g,'app_cleanup',{sessionId})).rejects.toThrow('active workspace operations');expect(state.headers.has(sessionId)).toBe(true)
  finish({text:'Completed'});await running
  expect(await call(g,'app_cleanup',{sessionId})).toEqual({deleted:1});expect(state.headers.has(sessionId)).toBe(false);expect(state.headers.has('personal')).toBe(true)
})

it('does not create a router workspace merely to clean an already empty endpoint',async()=>{
 const g=grant('router','cleanup-empty');state.live=[g]
 expect(await call(g,'app_cleanup',{})).toEqual({deleted:0});expect(state.count).toBe(0)
})

it('routes three optional Venice search tools directly without creating a router workspace',async()=>{
  const g=grant('router','search')
  g.permissions.models=false;g.permissions.venice=false
  state.live=[g]
  const discover=async()=>(await handleApplicationMCP({id:'find',operation:'list_tools',grant:g},new AbortController().signal) as {name:string}[]).map(tool=>tool.name)
  expect(await discover()).not.toContain('venice_web_search_brave')
  await expect(call(g,'venice_web_search_brave',{query:'Source query'})).rejects.toThrow('permissions')
  g.application!.veniceSearch=true
  const items=[{title:'Example',link:'https://example.test/',snippet:'Source excerpt'}]
  state.search.mockResolvedValue({items})
  expect((await discover()).filter(name=>name.startsWith('venice_web_search_'))).toEqual([
    'venice_web_search_brave','venice_web_search_google','venice_web_search_exa',
  ])
  for(const engine of ['brave','google','exa']){
    expect(await call(g,'venice_web_search_'+engine,{query:'Source query'})).toEqual({engine,query:'Source query',items})
    expect(state.search).toHaveBeenLastCalledWith(engine,'Source query',expect.any(AbortSignal))
  }
  expect(state.count).toBe(0)
  expect(state.call).not.toHaveBeenCalled()
  g.application!.providers=['openai']
  await expect(call(g,'venice_web_search_exa',{query:'Source query'})).rejects.toThrow('permissions')
})

it('refreshes status observations even when a client reuses its request ID',async()=>{
 const g=grant('shadow','polling');state.live=[g]
 const {sessionId}=await call(g,'app_contexts',{action:'create',request_id:'workspace'}) as any
 const input={sessionId,name:'venice_media',arguments:{action:'status',id:'video-one'},request_id:'poll'}
 state.call.mockResolvedValueOnce({status:'queued'}).mockResolvedValueOnce({status:'ready'})
 expect(await call(g,'app_call',input)).toMatchObject({status:'queued'});expect(await call(g,'app_call',input)).toMatchObject({status:'ready'});expect(state.call).toHaveBeenCalledTimes(2)
})

it('deletes owned image outputs and fresh input copies while retaining unrelated protected images and borrowed inputs',async()=>{
 const g=grant('shadow','image-cleanup');state.live=[g]
 const {sessionId}=await call(g,'app_contexts',{action:'create',request_id:'image-workspace'}) as any
 const id=crypto.randomUUID(),other=crypto.randomUUID(),owned='picture:image-gen:'+id+':output',unrelated='picture:image-gen:'+other+':output'
 state.images=[{id,source:{sessionId},generatedImages:[owned]}]
 state.aliases=[owned,unrelated,'new-reference','borrowed-reference']
 const {registerTemporaryMCPImage}=await import('./temporary')
 await registerTemporaryMCPImage({id,source:{sessionId},referenceImages:['new-reference','borrowed-reference']},['data:image/png;base64,AQID','borrowed-reference'])
 expect(await call(g,'app_cleanup',{sessionId})).toMatchObject({deleted:1})
 expect(state.remove).toHaveBeenCalledWith(owned);expect(state.remove).toHaveBeenCalledWith('new-reference')
 expect(state.aliases).toEqual([unrelated,'borrowed-reference'])
})
it('keeps a partially stopped context pending, blocks new paid work and allows cleanup to retry',async()=>{
 const g=grant('shadow','pending-cleanup');state.live=[g]
 const {sessionId}=await call(g,'app_contexts',{action:'create',request_id:'pending-workspace'}) as any
 state.dispose.mockRejectedValueOnce(Error('Still stopping'))
 await expect(call(g,'app_cleanup',{sessionId})).rejects.toThrow('Still stopping')
 await expect(call(g,'app_call',{sessionId,name:'app_model',arguments:{provider:'venice'},request_id:'must-not-pay'})).rejects.toThrow('awaiting cleanup')
 expect(state.call).not.toHaveBeenCalled();expect(await call(g,'app_cleanup',{sessionId})).toMatchObject({deleted:1})
})

it.each(['router','shadow'] as const)('collects delivered media in %s while retaining incomplete downloads and ordinary chats', async mode => {
 const endpoint = grant(mode)
 state.live = [endpoint]
 if (mode==='router') await call(endpoint,'app_model',{provider:'venice',request_id:'gc-download'})
 else await call(endpoint,'app_contexts',{action:'create',request_id:'gc-download'})
 const sessionId = [...state.headers.keys()][0]
 state.headers.set('personal',{id:'personal',name:'Personal chat'})
 state.media = ['bell','incomplete','sibling'].map(id=>({id,sessionId,createdAt:Date.now()}))
 state.media.push({id:'personal-audio',sessionId:'personal',createdAt:0})
 state.transfer.mockImplementation(async(_id,input,_signal,note)=>{
   const id = String(input.resourceId).slice('media:'.length)
   await note({kind:'media',generationId:id,resourceId:input.resourceId,version:'same',offset:input.offset,bytes:2,total:4})
   return {nextOffset:input.offset===2?null:2}
 })
 const read = (resourceId:string,offset:number) => call(endpoint,'app_resources',{...(mode==='shadow'?{sessionId}:{}),action:'read',resourceId,offset})
 await read('media:bell',2)
 await read('media:incomplete',2)
 await read('media:bell',0)
 await collectTemporaryMCPContexts(Date.now())
 expect(state.discard).not.toHaveBeenCalled()
 await collectTemporaryMCPContexts(Date.now()+MCP_DOWNLOAD_GRACE)
 expect(state.discard.mock.calls).toEqual([['bell']])
 expect(state.headers.has(sessionId)).toBe(true)
 expect(state.headers.has('personal')).toBe(true)
 expect(state.media.map(row=>row.id)).toEqual(['incomplete','sibling','personal-audio'])
})

it('retains an image batch until all outputs have been served and collects only owned references', async () => {
 const endpoint = grant('shadow')
 state.live = [endpoint]
 const {sessionId} = await call(endpoint,'app_contexts',{action:'create',request_id:'gc-image-batch'}) as {sessionId:string}
 const id = crypto.randomUUID()
 const first = `picture:image-gen:${id}:1`, second = `picture:image-gen:${id}:2`, borrowed = 'library:borrowed', fresh = 'picture:owned-input'
 state.images = [{id,source:{sessionId},status:'done',createdAt:Date.now(),generatedImages:[first,second],referenceImages:[borrowed,fresh]}]
 state.aliases = [first,second,borrowed,fresh]
 const {registerTemporaryMCPImage} = await import('./temporary')
 await registerTemporaryMCPImage(state.images[0],[borrowed,'data:image/png;base64,AQID'])
 state.transfer.mockImplementation(async(_id,input,_signal,note)=>{
   await note({kind:'image',generationId:id,resourceId:input.resourceId,version:'one',offset:0,bytes:3,total:3})
   return {nextOffset:null}
 })
 const read = (key:string) => call(endpoint,'app_resources',{sessionId,action:'read',resourceId:`image:${id}:${key}`})
 await read(first)
 await collectTemporaryMCPContexts(Date.now()+MCP_DOWNLOAD_GRACE)
 expect(state.images).toHaveLength(1)
 expect(state.remove).not.toHaveBeenCalled()
 await read(second)
 await collectTemporaryMCPContexts(Date.now()+MCP_DOWNLOAD_GRACE)
 expect(state.images).toHaveLength(0)
 expect(state.aliases).toEqual([borrowed])
})

it('collects expired router/shadow workspaces and jobs while preserving actively generating media', async () => {
 const {
   temporaryMCPEntries, mutateTemporaryMCPEntries,
 } = await import('./temporary')
 const shadow = {...grant('shadow','shadow-gc'),keepWhileLocked:true,allowOperationsWhileLocked:true}
 state.live = [shadow]
 const {sessionId} = await call(shadow,'app_contexts',{action:'create',request_id:'gc-workspace'}) as any
 const now = Date.now()
 state.media = [{id:'active',sessionId,createdAt:now},{id:'abandoned',sessionId,createdAt:now-MCP_UNCLAIMED_OUTPUT_AGE-1}]
 state.isMediaActive.mockImplementation((id:string)=>id==='active')
 await mutateTemporaryMCPEntries(rows=>rows.map(row=>row.id===sessionId?{...row,createdAt:now-MCP_UNCLAIMED_OUTPUT_AGE-1}:row))
 state.appLocked = true
 await collectTemporaryMCPContexts(now+MCP_WORKSPACE_IDLE)
 expect(state.discard.mock.calls).toEqual([['abandoned']])
 expect(state.headers.has(sessionId)).toBe(true)
 state.isMediaActive.mockReturnValue(false)
 await collectTemporaryMCPContexts(now+MCP_WORKSPACE_IDLE)
 expect(state.discard).toHaveBeenLastCalledWith('active')
 expect(state.headers.has(sessionId)).toBe(false)
 expect(await temporaryMCPEntries()).toEqual([])
})

it('routes explicitly granted knowledge without creating a workspace or granting other app data',async()=>{
 const endpoint=grant('shadow');endpoint.permissions.knowledge=true;endpoint.application!.knowledgeCollectionIds=[-1];state.live=[endpoint]
 const definitions=await handleApplicationMCP({id:'list',operation:'list_tools',grant:endpoint},new AbortController().signal) as any[];expect(definitions.some(row=>row.name==='knowledge_document')).toBe(true);expect(state.headers.size).toBe(0)
 expect(await call(endpoint,'knowledge_document',{collectionId:-1,fileId:10})).toEqual({text:'Scoped knowledge source'});expect(state.headers.size).toBe(0)
 endpoint.permissions.knowledge=false;await expect(call(endpoint,'knowledge_document',{collectionId:-1,fileId:10})).rejects.toThrow('permissions')
})
