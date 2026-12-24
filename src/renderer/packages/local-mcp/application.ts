import {studioSourceFile, dataURL, applicationStudioTool, applicationVoiceLibraryTool} from './studio'
import { callVeniceRaw, veniceRawDescription, veniceRawInput, veniceRawReview } from '@shared/providers/definitions/models/venice/raw-api'
import { veniceConfiguration } from '@/packages/venice/service'
import {uploadMCPFile,mcpUploadSchema,cleanupMCPUploads} from './uploads'
import {validatedToolSchema} from '@shared/validated-tool-schema'
import {applicationConversationTool} from './conversation'
import {asSchema,tool,type ToolSet} from 'ai'
import {z} from 'zod'
import {LocalMCPApplicationSchema,isLocalMCPVeniceSearch,localMCPObservation,localMCPAllows,localMCPAllowsDuringLock,localMCPBackgroundAllowed,localMCPGrantAllows,localMCPVeniceHttpUrl,type LocalMCPGrant,type LocalMCPRequest} from '@shared/local-mcp'
import { veniceHttpBodyLimit, veniceHttpMaxBytes, veniceHttpMethods, veniceHttpReadOnly, veniceHttpVideoJsonMaxBytes, veniceInferencePath } from '@shared/venice-http'
import { forkT as ft } from '@/i18n/fork'
import {SessionSettingsSchema,type SessionSettings} from '@shared/types'
import {MultiAgentPolicySchema} from '@shared/multi-agent'
import {rendererApplication} from '@/app/renderer-application'
import {vaultRuntimeFor} from '@/packages/vault/runtime'
import {sessionFiles} from '@/packages/session-resources/files'
import {settingsStore} from '@/stores/settingsStore'
import platform from '@/platform'
import { isTemporaryChat, isUnavailableChat } from '@/packages/chat-retention/retention'
import {describeRouterTools,handleSessionLocalMCP,localMCPTools} from './backend'
import { clearMCPContextResults, clearMCPRequestCache, runMCPRequestOnce as unique } from './request-cache'

import {temporaryMCPEntries as entries,mutateTemporaryMCPEntries as mutate,localMCPOwner as owner,type TemporaryMCPEntry} from './temporary'
import {clearMCPDownloadProgress,hasRecentMCPDownload,MCP_DOWNLOAD_GRACE,MCP_UNCLAIMED_OUTPUT_AGE,MCP_WORKSPACE_IDLE,MCP_WORKSPACE_MAX_AGE,observeGeneratedRange,type GeneratedRange} from './retention'
const active=new Map<string,Set<{id?:string;work:Promise<unknown>}>>()
const closing=new Set<string>()
const disposing=new Map<string,Promise<void>>()
const creating=new Map<string,Promise<string>>()
const lastActivity = new Map<string, number>()
const vault=()=>vaultRuntimeFor(platform)
const veniceHttpMetadata = z.object({
  method: z.enum(veniceHttpMethods), path: z.string().max(300), query: z.string().max(16_000),
  contentType: z.string().max(1024).optional(), bytes: z.number().int().min(0).max(veniceHttpVideoJsonMaxBytes),
}).strict()
const resource = z.string().min(1).max(1024)
const rawWorkspaceInput = veniceRawInput.extend({
  path: veniceRawInput.shape.path.optional(),
  endpoint: veniceRawInput.shape.path.optional().describe('Alias for path. Specify exactly one of path or endpoint.'),
  sessionId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  files: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/), z.union([resource, z.array(resource).min(1).max(50)]))
    .optional().describe('JSON field to workspace path or app_resources ID, or ordered array of paths/IDs. Requires file read permission and sessionId outside router mode.'),
})
const idSchema=z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const optionsSchema=z.object({provider:z.string().min(1).max(128).optional(),modelId:z.string().min(1).max(256).optional(),temperature:z.number().min(0).max(2).optional(),topP:z.number().min(0).max(1).optional(),maxTokens:z.number().int().min(1).max(128000).optional(),contextTokenLimit:z.number().int().min(1024).max(10000000).optional(),webBrowsing:z.boolean().optional(),veniceToolsEnabled:z.boolean().optional(),providerOptionsByModel:z.record(z.string(),z.unknown()).optional(),multiAgent:MultiAgentPolicySchema.optional()}).strict()
async function live(grant:LocalMCPGrant,signal?:AbortSignal,lockSafe=false){
  signal?.throwIfAborted()
  if (localMCPBackgroundAllowed(grant)) await vault().projects.assertStorage()
  else if (!lockSafe) await vault().projects.assertApp()
  const current=await window.electronAPI.invoke('local-mcp:control','status',grant.endpointId)
  if(!current.running||current.token!==grant.token||localMCPBackgroundAllowed(current)!==localMCPBackgroundAllowed(grant)||JSON.stringify(current.application)!==JSON.stringify(grant.application)||JSON.stringify(current.permissions)!==JSON.stringify(grant.permissions))throw Error('Local MCP access was revoked')
  signal?.throwIfAborted()
}
async function authorized(grant:LocalMCPGrant,id:string,signal?:AbortSignal,readDuringCleanup=false){
  if (isTemporaryChat(id) || isUnavailableChat(id)) throw Error('Chat is unavailable')
  await live(grant,signal);if(closing.has(id))throw Error('This workspace is being cleaned up');await vault().projects.assertSession(id)
  const all=await entries(),own=await owner(grant),entry=all.find(item=>item.id===id)
  if(entry?.cleanupPending&&!readDuringCleanup)throw Error('This temporary workspace is awaiting cleanup. Retrieve saved files or retry app_cleanup.')
  // Even full access cannot open another endpoint's temporary workspace.
  if(entry&&entry.owner!==own)throw Error('This temporary workspace belongs to another MCP endpoint')
  if(grant.application!.mode!=='full'&&!entry)throw Error('This endpoint can access only its own temporary workspaces')
  const read=await rendererApplication.sessions.getSessionHeader(id)
  if(!read)throw Error('Chat is unavailable')
  if(read.header.settings?.multiAgentRun)throw Error('Use the reviewed agent tools to access child sandboxes')
  return read.header
}
function constrained(grant:LocalMCPGrant,settings:SessionSettings):SessionSettings{
  const app=grant.application!
  if(settings.provider&&app.providers&&!app.providers.includes(settings.provider))throw Error('This provider is not granted to this endpoint')
  if(app.privacy!=='auto'&&settings.provider&&settings.provider!=='venice')throw Error('This endpoint requires a protected Venice model')
  const policy=settings.multiAgent
  if(policy&&(!grant.permissions.multiAgent||policy.dedicatedIds.some(id=>!app.dedicatedIds.includes(id))||policy.nestedDedicatedIds.some(id=>!app.dedicatedIds.includes(id))))throw Error('This agent policy exceeds the endpoint permissions')
  return {...settings,...(app.privacy!=='auto'?{veniceSecurity:{...settings.veniceSecurity,textPrivacy:app.privacy}}:{})}
}
async function createContext(grant:LocalMCPGrant,input:{name?:string;settings?:z.infer<typeof optionsSchema>;temporary?:boolean},signal:AbortSignal){
  await live(grant,signal)
  const awaitOwner=await owner(grant),app=grant.application!,temporary=app.mode!=='full'||input.temporary!==false
  if(!temporary&&!app.manageChats)throw Error('Persistent chat creation is not granted')
  if((await entries()).filter(item=>item.owner===awaitOwner).length>=32)throw Error('Clean up a temporary workspace before creating another')
  const preferred=settingsStore.getState().getSettings().defaultChatModel
  const defaults=preferred&&(!app.providers||app.providers.includes(preferred.provider))&&(app.privacy==='auto'||preferred.provider==='venice')?preferred:undefined
  const supplied=input.settings||{},settings=constrained(grant,SessionSettingsSchema.parse({...(defaults?{provider:defaults.provider,modelId:defaults.model}:app.privacy!=='auto'?{provider:'venice'}:{}),...supplied,agentMode:{value:'on',locked:false,lockReason:null}}))
  const header=await rendererApplication.sessions.createSession({type:'chat',name:temporary?'MCP temporary workspace':input.name||'MCP chat',hidden:temporary,threadName:'',messages:[],settings})
  if(temporary){try{await mutate(items=>[...items,{id:header.id,owner:awaitOwner,endpointId:grant.endpointId!,createdAt:Date.now()}])}catch(error){await rendererApplication.sessions.deleteSession(header.id);throw error}}
  signal.throwIfAborted();await live(grant,signal);return header.id
}
async function defaultContext(grant:LocalMCPGrant,signal:AbortSignal){
  const awaitOwner=await owner(grant),existing=(await entries()).find(item=>item.owner===awaitOwner&&!item.rootId&&!item.cleanupPending)
  if(existing)return existing.id
  let work=creating.get(grant.token)
  if(!work){work=createContext(grant,{},signal);creating.set(grant.token,work);void work.finally(()=>creating.delete(grant.token)).catch(()=>{})}
  return work
}
function bound(grant:LocalMCPGrant,id:string):LocalMCPGrant{return {...grant,sessionId:id}}
async function removeTemporaryImageAssets(imageIds: ReadonlySet<string>) {
  if (!imageIds.size) return
  for (const alias of await vault().db.aliases()) {
    const match = /^picture(?::)?image-gen(?::)?([a-f0-9-]{36})/.exec(alias)
    if (match && imageIds.has(match[1])) await vault().assets.remove(alias)
  }
}
async function disposeContextWork(id:string){
  if([...active.values()].some(items=>[...items].some(item=>item.id===id)))throw Error('Wait for active workspace operations before cleanup')
  closing.add(id)
  try{
  await vault().projects.assertSession(id)
  const temporary=(await entries()).find(item=>item.id===id)
  if(temporary)await cleanupMCPUploads(temporary.owner,id)
  const {veniceMediaService}=await import('@/packages/venice/service')
  const {getImageGenerationService}=await import('@/stores/imageGenerationActions')
  const ids=new Set([id,...(await entries()).filter(item=>item.rootId===id).map(item=>item.id)])
  await mutate(items=>items.map(item=>item.id===id?{...item,cleanupPending:true}:item))
  const {disposeTemporaryAgentRoot}=await import('@/packages/multi-agent/runtime')
  for(const child of await disposeTemporaryAgentRoot(id))ids.add(child)
  const {sessionApprovals}=await import('@/packages/venice/session-approvals');for(const child of ids)sessionApprovals.clear(child)
  for(const voice of temporary?.voices||[])await veniceMediaService.removeVoice(voice)
  let remoteCleanupPending = false
  for (const record of await veniceMediaService.list()) {
    if (!record.sessionId || !ids.has(record.sessionId)) continue
    try { await veniceMediaService.discardTemporary(record.id) }
    catch { remoteCleanupPending = true }
  }
  const images=platform.getImageGenerationStorage();await images.initialize();let cursor:number|null=0;const records:string[]=[]
  do{const page=await images.getPage(cursor,100);for(const record of page.items)if(record.source?.sessionId&&ids.has(record.source.sessionId))records.push(record.id);cursor=page.nextCursor}while(cursor!==null)
  const temporaryEntries=(await entries()).filter(item=>ids.has(item.id)),imageIds=new Set([...records,...temporaryEntries.flatMap(item=>item.imageIds||[])])
  for(const record of records)await getImageGenerationService().deleteRecord(record)
  // The ordinary gallery conservatively retains unknown references while other
  // protected records are locked. These aliases belong to this temporary run,
  // including outputs written just before cancellation, so they can be removed.
  await removeTemporaryImageAssets(imageIds)
  for(const key of temporaryEntries.flatMap(item=>item.ownedAssets||[]))await vault().assets.remove(key)
  for(const child of [...ids].reverse())if(await rendererApplication.sessions.getSessionHeader(child))await rendererApplication.sessions.deleteSession(child)
  clearMCPContextResults(ids)
  clearMCPDownloadProgress(ids)
  for (const child of ids) lastActivity.delete(child)
  if (remoteCleanupPending) throw Error('Temporary workspace deleted. Remote media cleanup will be retried.')
  await mutate(items=>items.filter(item=>!ids.has(item.id)))
  }finally{closing.delete(id)}
}
function disposeContext(id:string){let work=disposing.get(id);if(!work){work=disposeContextWork(id);disposing.set(id,work);void work.finally(()=>disposing.delete(id)).catch(()=>{})}return work}
const revoking=new Map<string,Promise<{pending:number}|undefined>>()
async function revokeApplicationWork(grant:LocalMCPGrant){
  if(!grant.application)return
  clearMCPRequestCache(grant)
  const awaitOwner=await owner(grant),running=[...[...(active.get(grant.token)||[])].map(item=>item.work),...(creating.has(grant.token)?[creating.get(grant.token)!]:[])]
  if(running.length){let timer:ReturnType<typeof setTimeout>|undefined;const done=await Promise.race([Promise.allSettled(running).then(()=>true),new Promise<false>(resolve=>{timer=setTimeout(()=>resolve(false),10000)})]);if(timer)clearTimeout(timer);if(!done)return {pending:(await entries()).filter(item=>item.owner===awaitOwner).length}}
  await (await import('@/packages/multi-agent/runtime')).revokeExternalAgents(grant.token)
  const own=await owner(grant),failed:string[]=[]
  await cleanupMCPUploads(own).catch(()=>failed.push('uploads'))
  for(const entry of await entries())if(entry.owner===own&&!entry.rootId)try{await disposeContext(entry.id)}catch{failed.push(entry.id)}
  return {pending:failed.length}
}
export async function revokeApplicationMCP(grant:LocalMCPGrant){
  let work=revoking.get(grant.token);if(!work){work=revokeApplicationWork(grant);revoking.set(grant.token,work);void work.finally(()=>revoking.delete(grant.token)).catch(()=>{})}return work
}
export async function cleanupInactiveMCPContexts(){
  await vault().projects.assertApp()
  const active=await window.electronAPI.invoke('local-mcp:control','list') as LocalMCPGrant[]
  const owners=new Set(await Promise.all(active.map(owner))),failed:string[]=[]
  for(const entry of await entries())if(!owners.has(entry.owner)&&!entry.rootId)try{await disposeContext(entry.id)}catch{failed.push(entry.id)}
  return {pending:failed.length}
}

async function recordDelivery(id: string, range: GeneratedRange) {
  if (!observeGeneratedRange(id, range)) return
  await mutate(items => items.map(item => {
    if (item.id !== id || item.deliveries?.some(delivery => delivery.resourceId === range.resourceId)) return item
    const { kind, generationId, resourceId } = range
    return { ...item, deliveries: [...(item.deliveries ?? []), { kind, generationId, resourceId, completedAt: Date.now() }] }
  }))
}

function hasWorkspaceActivity(ids: ReadonlySet<string>, grant?: LocalMCPGrant) {
  if (grant && creating.has(grant.token)) return true
  return [...active.values()].some(operations => [...operations].some(operation =>
    operation.id === undefined ? !!grant && active.get(grant.token) === operations : ids.has(operation.id)))
}

async function collectWorkspace(root: TemporaryMCPEntry, descendants: TemporaryMCPEntry[], now: number, grant?: LocalMCPGrant) {
  const workspaces = [root, ...descendants]
  const ids = new Set(workspaces.map(entry => entry.id))
  if (hasWorkspaceActivity(ids, grant) || closing.has(root.id) || disposing.has(root.id)) return
  const idle = now - Math.max(...workspaces.map(entry => lastActivity.get(entry.id) ?? entry.createdAt))
  const expired = idle >= MCP_WORKSPACE_IDLE || (now - root.createdAt >= MCP_WORKSPACE_MAX_AGE && idle >= MCP_DOWNLOAD_GRACE)
  if (!grant || root.cleanupPending) { await disposeContext(root.id); return }
  if (grant.application?.mode === 'full') return
  const delivered = workspaces.some(entry => entry.deliveries?.some(file => now - file.completedAt >= MCP_DOWNLOAD_GRACE))
  const mayHaveAbandonedOutput = now - root.createdAt >= MCP_UNCLAIMED_OUTPUT_AGE
  if (!expired && !delivered && !mayHaveAbandonedOutput) return

  const { veniceMediaService } = await import('@/packages/venice/service')
  const { getImageGenerationService } = await import('@/stores/imageGenerationActions')
  const { multiAgentRuntime } = await import('@/packages/multi-agent/runtime')
  const media = (await veniceMediaService.list()).filter(record => record.sessionId && ids.has(record.sessionId))
  const images = getImageGenerationService()
  const currentImage = images.getSnapshot().currentGeneratingId
  const imageRunning = currentImage && workspaces.some(entry => entry.imageIds?.includes(currentImage))
  const agentsRunning = [...multiAgentRuntime.runs.values()].some(run => run.rootId === root.id && ['queued', 'running', 'waiting'].includes(run.status))
  if (hasWorkspaceActivity(ids, grant) || closing.has(root.id) || disposing.has(root.id)) return
  if (expired && !imageRunning && !agentsRunning && !media.some(record => veniceMediaService.isActive(record.id))) {
    await disposeContext(root.id)
    return
  }
  if (agentsRunning) return

  if (mayHaveAbandonedOutput) {
    for (const entry of workspaces) await cleanupMCPUploads(entry.owner, entry.id, now - MCP_UNCLAIMED_OUTPUT_AGE).catch(() => {})
  }
  if (!delivered && !media.some(record => now - record.createdAt >= MCP_UNCLAIMED_OUTPUT_AGE) &&
    !workspaces.some(entry => entry.imageIds?.length)) return
  if (hasWorkspaceActivity(ids, grant) || closing.has(root.id) || disposing.has(root.id)) return

  for (const id of ids) closing.add(id)
  try {
    const reclaimed = new Set<string>()
    for (const entry of workspaces) {
      const receipts = entry.deliveries?.filter(file => now - file.completedAt >= MCP_DOWNLOAD_GRACE) ?? []
      const recent = new Set(entry.deliveries?.filter(file => now - file.completedAt < MCP_DOWNLOAD_GRACE).map(file => file.generationId))
      const deliveredMedia = new Set(receipts.filter(file => file.kind === 'media').map(file => file.generationId))
      for (const record of media.filter(record => record.sessionId === entry.id)) {
        const id = record.id
        if (recent.has(id) || hasRecentMCPDownload(entry.id, `media:${id}`, now) || veniceMediaService.isActive(id) ||
          (!deliveredMedia.has(id) && now - record.createdAt < MCP_UNCLAIMED_OUTPUT_AGE)) continue
        try {
          await veniceMediaService.discardTemporary(id)
          reclaimed.add(id)
        } catch { /* Retry this exact delivery in the next sweep. */ }
      }
      for (const id of entry.imageIds ?? []) {
        if (recent.has(id) || id === currentImage) continue
        try {
          const record = await images.getRecord(id)
          if (record) {
            const deliveredIds = new Set(receipts.filter(file => file.kind === 'image' && file.generationId === id).map(file => file.resourceId))
            const allDelivered = record.generatedImages.length > 0 && record.generatedImages.every(key => deliveredIds.has(`image:${id}:${key}`))
            if (record.source?.sessionId !== entry.id || (!allDelivered && now - record.createdAt < MCP_UNCLAIMED_OUTPUT_AGE) ||
              record.generatedImages.some(key => hasRecentMCPDownload(entry.id, `image:${id}:${key}`, now))) continue
            await images.deleteRecord(id)
          }
          await removeTemporaryImageAssets(new Set([id]))
          for (const alias of entry.imageInputs?.[id] ?? []) await vault().assets.remove(alias)
          reclaimed.add(id)
        } catch { /* Retry this exact delivery in the next sweep. */ }
      }
    }
    if (reclaimed.size) await mutate(items => items.map(entry => {
      if (!ids.has(entry.id)) return entry
      const inputs = Object.entries(entry.imageInputs ?? {})
      const removedInputs = new Set(inputs.filter(([id]) => reclaimed.has(id)).flatMap(([, aliases]) => aliases))
      return { ...entry,
        deliveries: entry.deliveries?.filter(delivery => !reclaimed.has(delivery.generationId)),
        imageIds: entry.imageIds?.filter(id => !reclaimed.has(id)),
        imageInputs: Object.fromEntries(inputs.filter(([id]) => !reclaimed.has(id))),
        ownedAssets: entry.ownedAssets?.filter(key => !removedInputs.has(key)),
      }
    }))
  } finally {
    for (const id of ids) closing.delete(id)
  }
}

let sweep: Promise<void> | undefined
export function collectTemporaryMCPContexts(now = Date.now()) {
  if (!sweep) {
    sweep = (async () => {
      const current = await entries()
      if (!current.length) return
      const locked = await vault().projects.isApplicationLocked()
      const running = await window.electronAPI.invoke('local-mcp:control','list') as LocalMCPGrant[]
      const owners = new Map(await Promise.all(running.map(async grant => [await owner(grant), grant] as const)))
      for (const root of current.filter(entry => !entry.rootId)) {
        const grant = owners.get(root.owner)
        if (locked && (!grant || !localMCPBackgroundAllowed(grant))) continue
        await collectWorkspace(root, current.filter(entry => entry.rootId === root.id), now, grant).catch(() => {})
      }
    })().finally(() => { sweep = undefined })
  }
  return sweep
}
function appTools(grant:LocalMCPGrant,signal:AbortSignal,locked=false):ToolSet{
  const app=LocalMCPApplicationSchema.parse(grant.application)
  return {
    venice_studio:applicationStudioTool(grant,signal,async requested=>{const id=grant.application!.mode==='router'?await defaultContext(grant,signal):requested;if(!id)throw Error('A sessionId is required');await authorized(grant,id,signal);return id},id=>authorized(grant,id,signal),(id,input,work)=>unique(grant,id,input,work),locked),
    venice_voice_library: applicationVoiceLibraryTool(grant, signal, locked),
    venice_raw_transport: tool({
      description: 'Discover the loopback HTTP base URL for curl or another HTTP client. Send uploads or receive binary media and streaming responses directly over HTTP. Use the same local MCP bearer credential. Paid writes follow the endpoint approval policy. The published Venice OpenAPI routes, parameters and queue cleanup rules apply.',
      inputSchema: z.object({}).strict(),
      execute: async () => ({ baseUrl: localMCPVeniceHttpUrl(grant), maxRequestBytes: veniceHttpMaxBytes,
        maxVideoJsonRequestBytes: veniceHttpVideoJsonMaxBytes, maxResponseBytes: veniceHttpMaxBytes,
        methods: veniceHttpMethods, requiresContentLengthForUploads: true,
        authorization: 'Reuse the configured local MCP bearer token, if present.',
        openApi: 'https://docs.venice.ai/swagger.yaml',
      }),
    }),
    venice_raw: tool({
      description: veniceRawDescription + ' Set files to {"video_url":"input/source.mp4","reference_video_urls":["input/scene.mp4"]} to inject workspace media as data URLs into JSON. Use app_resources to reuse generated files. For larger files and streaming, call venice_raw_transport and use the returned HTTP base URL.',
      inputSchema: rawWorkspaceInput,
      execute: async input => {
        const config = veniceConfiguration()
        if (!config.apiKey || config.options.enabled === false) throw Error('Configure and enable Venice first')
        const { files, sessionId, endpoint, path, ...payload } = input
        if (!!path === !!endpoint) throw Error('Specify exactly one of path or endpoint')
        const wire = { ...payload, path: path ?? endpoint! }
        if (files) {
          if (!grant.permissions.readFiles || veniceHttpReadOnly(input.method) || input.multipart ||
            !input.body || typeof input.body !== 'object' || Array.isArray(input.body) || !Object.keys(files).length) {
            throw Error('Workspace references require file read permission and a JSON object for a write')
          }
          for (const key of Object.keys(files)) {
            if (key in input.body) throw Error('Duplicate or reserved file field: ' + key)
          }
        }
        const detail = (files ? 'Workspace files: ' + JSON.stringify(files) + '\n' : '') + veniceRawReview(wire)
        const run = async () => {
          if (!veniceHttpReadOnly(input.method) && !app.automaticStudio) {
            if (locked) throw Error('Unlock Chatbox to approve direct Venice API requests')
            const { requestExternalModelApproval } = await import('./model-approval')
            const approved = await requestExternalModelApproval(grant, { provider: 'venice', modelId: 'Venice raw API',
              messages: [{ role: 'user', content: detail }], maxOutputTokens: 0 }, signal)
            if (!approved) throw Error('Direct Venice API request was not approved')
          }
          await live(grant, signal)
          const current = veniceConfiguration()
          if (current.apiKey !== config.apiKey || current.options.enabled === false) throw Error('Venice configuration changed; review a new request')
          if (files) {
            const id = grant.application!.mode === 'router' ? await defaultContext(grant, signal) : sessionId
            if (!id) throw Error('A sessionId is required')
            await authorized(grant, id, signal)
            const body = { ...wire.body as Record<string, unknown> }
            let bytes = 0
            for (const [field, selection] of Object.entries(files)) {
              const urls: string[] = []
              for (const ref of Array.isArray(selection) ? selection : [selection]) {
                const file = await studioSourceFile(grant, id, ref, signal)
                bytes += file.size
                if (bytes > 50 * 1024 * 1024) throw Error('Workspace attachments exceed 50 MiB')
                urls.push(await dataURL(file))
              }
              body[field] = Array.isArray(selection) ? urls : urls[0]
            }
            await authorized(grant, id, signal)
            wire.body = body
          }
          return callVeniceRaw(wire, config.apiKey, signal, fetch, !!files)
        }
        if (veniceHttpReadOnly(input.method)) return run()
        if (!input.request_id) throw Error('A stable request_id is required for raw writes')
        return unique(grant, 'venice-raw:' + input.request_id, input, run, false)
      },
    }),
    app_upload:tool({description:'Upload a binary input into the authorized workspace in sequential chunks up to 256 KiB. Keep uploadId, path, MIME, totalBytes and full-file SHA-256 constant. Use final: true on the last chunk. Retrying the same chunk is safe; changed bytes are rejected. Router inputs stay in its temporary workspace. Files are encrypted locally; no OS path access.',inputSchema:mcpUploadSchema,execute:async input=>{const id=grant.application!.mode==='router'?await defaultContext(grant,signal):input.sessionId;if(!id)throw Error('A sessionId is required');await authorized(grant,id,signal);return uploadMCPFile(grant,id,input,signal)}}),
    app_conversation:applicationConversationTool(grant,signal,id=>authorized(grant,id,signal),(id,input,work)=>unique(grant,id,input,work)),
    app_contexts:tool({description:'List, create, inspect, configure or permanently delete authorized root chat workspaces. Shadow mode can access only this endpoint’s temporary workspaces and cannot retain them. No credentials, protected locked chats or raw child sandboxes. New workspaces have no implicit chat history, global system prompt, linked folder or knowledge collection.',inputSchema:z.object({action:z.enum(['list','create','get','configure','delete']),sessionId:idSchema.optional(),name:z.string().min(1).max(100).optional(),temporary:z.boolean().optional(),settings:optionsSchema.optional(),systemPrompt:z.string().max(64000).optional(),confirmDelete:z.boolean().optional(),offset:z.number().int().min(0).default(0),limit:z.number().int().min(1).max(100).default(50),request_id:z.string().min(1).max(128).optional()}).strict(),execute:async input=>{
      await live(grant,signal)
      if(input.action==='list'){
        const own=await owner(grant),all=await entries(),items=[]
        const candidates=app.mode==='full'?await rendererApplication.sessions.repository.meta.getAllIncludingHidden():all.filter(item=>item.owner===own).map(item=>({id:item.id}))
        for(const item of candidates.slice(input.offset,input.offset+input.limit)){try{const header=await authorized(grant,item.id,signal);items.push({id:header.id,name:header.name,temporary:all.some(entry=>entry.id===header.id),provider:header.settings?.provider,modelId:header.settings?.modelId})}catch{/* Locked or foreign entries reveal no names. */}}
        return {items,nextOffset:input.offset+input.limit<candidates.length?input.offset+input.limit:null}
      }
      if(input.action==='create'){
        if(app.mode==='full'&&!app.manageChats)throw Error('Creating chats is not granted')
        if(!input.request_id)throw Error('Creation requires a stable request_id; do not retry with a new ID after an ambiguous failure')
        return unique(grant,'create:'+input.request_id,input,async()=>({sessionId:await createContext(grant,input,signal),temporary:app.mode!=='full'||input.temporary!==false}))
      }
      if(!input.sessionId)throw Error('A sessionId is required')
      const header=await authorized(grant,input.sessionId,signal)
      if(input.action==='get')return {id:header.id,name:header.name,settings:optionsSchema.parse(Object.fromEntries(Object.entries(header.settings||{}).filter(([key])=>key in optionsSchema.shape)))}
      if(app.mode==='full'&&!app.manageChats)throw Error('Managing chats is not granted')
      if(input.action==='delete'){
        if(!input.confirmDelete)throw Error('Permanent deletion requires confirmDelete: true')
        if((await entries()).some(item=>item.id===input.sessionId))await disposeContext(input.sessionId)
        else await rendererApplication.sessions.deleteSession(input.sessionId)
        return {deleted:true}
      }
      if(input.systemPrompt!==undefined&&!app.conversations)throw Error('Changing conversation prompts is not granted')
      const settings=constrained(grant,SessionSettingsSchema.parse({...header.settings,...input.settings}))
      await rendererApplication.sessions.updateSessionHeader(input.sessionId,{...(input.name?{name:input.name}:{}),settings})
      if(input.systemPrompt!==undefined)await rendererApplication.sessions.setSessionSystemPrompt(input.sessionId,input.systemPrompt)
      return {configured:true}
    }}),
    app_context_tools:tool({description:'Discover the actual permitted tools and JSON schemas for an authorized workspace. Call app_call with one of these names. Agent tools keep their existing guardian and depth boundaries.',inputSchema:z.object({sessionId:idSchema}).strict(),execute:async({sessionId})=>{await authorized(grant,sessionId,signal);return (await localMCPTools(bound(grant,sessionId))).filter(member=>localMCPAllows(grant.permissions,member.name,member.name==='session_file'?{action:grant.permissions.readFiles?'list':'write'}:{}))}}),
    app_call:tool({description:'Run a discovered tool in one authorized root workspace. Grants apply at execution, including agent, model, studio, search and file permissions. Paid calls require a stable request_id. Reuse that ID to retrieve the same outcome; do not create a new ID after an ambiguous timeout. A failed operation is not automatically retried.',inputSchema:z.object({sessionId:idSchema,name:z.string().min(1).max(200),arguments:z.record(z.string(),z.unknown()).default({}),request_id:z.string().min(1).max(128)}).strict(),execute:async input=>{
      await authorized(grant,input.sessionId,signal)
      if(!localMCPAllows(grant.permissions,input.name,input.arguments))throw Error('This action exceeds the endpoint permissions')
      const perform=()=>handleSessionLocalMCP({id:crypto.randomUUID(),operation:'call_tool',grant:bound(grant,input.sessionId),name:input.name,arguments:input.arguments,callId:'application:'+input.request_id},signal)
      return localMCPObservation(input.name,input.arguments)?perform():unique(grant,'call:'+input.request_id,input,perform)
    }}),
    app_resources:tool({description:'For a Studio job, list with {action:"list",generationId:"<id returned by Studio>"}. Read the chosen file with {action:"read",generationId:"<same id>",resourceId:"<items[].id>",offset:0}. Decode base64 as binary. Use filename and mime, pass version and nextOffset on each subsequent read, and verify SHA-256 before cleanup. A job ID by itself is not a resource ID. Router mode uses its own temporary workspace; other profiles require sessionId.',inputSchema:z.object({sessionId:idSchema.optional(),action:z.enum(['list','read']),resourceId:z.string().max(1024).optional(),generationId:z.string().min(1).max(256).optional(),version:z.string().max(128).optional(),offset:z.number().int().min(0).default(0),length:z.number().int().min(1).max(256*1024).default(256*1024)}).strict(),execute:async input=>{
      const id=app.mode==='router'?await defaultContext(grant,signal):input.sessionId
      if(!id)throw Error('A sessionId is required');await authorized(grant,id,signal,true)
      const ephemeral = app.mode !== 'full' && input.action === 'read'
      return (await import('./resource-transfer')).transferMCPResource(id,input,signal,ephemeral ? range => recordDelivery(id,range).catch(() => {}) : undefined)
    }}),
    app_cleanup:tool({description:'Permanently delete this endpoint’s selected temporary workspace, generated media and worker descendants after retrieving the outputs. Omitting sessionId deletes all of this endpoint’s temporary workspaces. Existing user chats and other endpoints are never removed. A failed cleanup remains queued and can be retried.',inputSchema:z.object({sessionId:idSchema.optional()}).strict(),execute:async input=>{
      if(!input.sessionId&&[...(active.get(grant.token)||[])].some(item=>!item.id))throw Error('Wait for workspace creation before cleanup')
      const own=await owner(grant),items=(await entries()).filter(item=>item.owner===own&&(!input.sessionId||item.id===input.sessionId))
      if(input.sessionId&&!items.length)throw Error('This endpoint does not own that temporary workspace')
      for(const item of items){await live(grant,signal);await disposeContext(item.id)}return {deleted:items.length}
    }}),
  }
}
export async function handleApplicationMCP(request:LocalMCPRequest,signal:AbortSignal):Promise<unknown>{
  const grant=request.grant
  const lockSafe = request.locked === true && grant.application?.mode === 'router' &&
    (request.operation === 'list_tools' || request.operation === 'call_tool' && request.name === 'venice_studio')
  if (request.locked && !localMCPAllowsDuringLock(grant,request.operation,request.name,request.arguments)) throw Error('Unlock Chatbox to use this MCP operation')
  await live(grant,signal,lockSafe)
  if(request.operation==='list_resources')return [] // No automatic enumeration of app data.
  if(request.operation==='read_resource')throw Error('Use app_resources with an authorized context')
  if (request.operation === 'authorize_venice_http') {
    if (!localMCPGrantAllows(grant, 'venice_raw')) throw Error('This operation exceeds the endpoint permissions')
    const input = veniceHttpMetadata.parse(request.arguments)
    if (!veniceInferencePath(input.method, input.path) || input.bytes > veniceHttpBodyLimit(input.path, input.contentType)) throw Error('Invalid Venice transfer')
    const config = veniceConfiguration()
    if (!config.apiKey || config.options.enabled === false) throw Error('Configure and enable Venice first')
    if (!veniceHttpReadOnly(input.method) && !grant.application?.automaticStudio) {
      if (request.locked) throw Error('Unlock Chatbox to approve direct Venice API requests')
      const { requestExternalModelApproval } = await import('./model-approval')
      const detail = [
        input.method + ' ' + input.path + input.query.slice(0, 2000),
        ft('Direct HTTP request. The body is streamed after approval.'),
        ft('Request size: {{bytes}} bytes', { bytes: input.bytes }),
        input.contentType,
      ].filter(Boolean).join('\n')
      const approved = await requestExternalModelApproval(grant, { provider: 'venice', modelId: 'Venice raw HTTP',
        messages: [{ role: 'user', content: detail }], maxOutputTokens: 0 }, signal)
      if (!approved) throw Error('Direct Venice API request was not approved')
    }
    await live(grant, signal)
    const current = veniceConfiguration()
    if (current.apiKey !== config.apiKey || current.options.enabled === false) throw Error('Venice configuration changed; review a new request')
    return current.apiKey
  }
  let definitions=appTools(grant,signal,request.locked)
  if(grant.permissions.knowledge&&grant.application?.mode!=='router'&&grant.application?.knowledgeCollectionIds?.length)Object.assign(definitions,await(await import('./knowledge')).applicationKnowledgeTools(grant,signal,()=>live(grant,signal)))
  if(grant.application!.mode==='router'){
    const listing = request.operation === 'list_tools'
    const sessionTool = request.name && ['app_models','app_model','venice_image','venice_media'].includes(request.name) && localMCPGrantAllows(grant,request.name)
    const id = sessionTool ? await defaultContext(grant,signal) : ''
    const scoped = bound(grant,id)
    const listed = listing ? await describeRouterTools(grant) : sessionTool ? await localMCPTools(scoped) : []
    definitions=Object.fromEntries(Object.entries(definitions).filter(([name])=>['app_resources','app_cleanup','app_upload','venice_studio','venice_voice_library','venice_raw','venice_raw_transport'].includes(name)))
    for(const member of listed){
      if(!['app_model','app_models','venice_image','venice_media'].includes(member.name)||!localMCPAllows(grant.permissions,member.name))continue
      const paid=member.name!=='app_models',schema=structuredClone(member.inputSchema)
      if(paid){schema.properties={...(schema.properties as object),request_id:{type:'string',minLength:1,maxLength:128}};if(member.name==='app_model')schema.required=[...((schema.required as string[])||[]),'request_id']}
      definitions[member.name]=tool({description:member.description+(paid?' Supply a stable request_id for generation or writes. Status/catalog requests remain fresh.':''),inputSchema:validatedToolSchema(schema),execute:async(input:any)=>{
        const {request_id,...args}=input
        const work=()=>handleSessionLocalMCP({...request,id:crypto.randomUUID(),operation:'call_tool',grant:scoped,name:member.name,arguments:args,callId:'router:'+request_id},signal)
        if(localMCPObservation(member.name,args))return work()
        if(!z.string().min(1).max(128).safeParse(request_id).success)throw Error('A stable request_id is required for a paid operation')
        return unique(grant,'router:'+request_id,{name:member.name,args,sessionId:id},work)
      }})
    }
  }
  if (grant.application!.veniceSearch) {
    const { applicationVeniceSearchTools } = await import('./venice-search')
    Object.assign(definitions, applicationVeniceSearchTools(signal, () => live(grant, signal)))
  }
  definitions=Object.fromEntries(Object.entries(definitions).filter(([name])=>localMCPGrantAllows(grant,name)))
  if(request.operation==='list_tools')return Promise.all(Object.entries(definitions).map(async([name,definition])=>({name,description:definition.description,inputSchema:await asSchema(definition.inputSchema).jsonSchema})))
  if(request.operation!=='call_tool'||!request.name||!localMCPGrantAllows(grant,request.name,request.arguments))throw Error('This operation exceeds the endpoint permissions')
  const member=definitions[request.name];if(!member?.execute)throw Error('This application tool is unavailable')
  const validated=await asSchema(member.inputSchema).validate?.(request.arguments||{})
  if(!validated?.success)throw Error('Invalid application tool arguments')
  const input=validated.value as Record<string,unknown>,destructive=request.name==='app_cleanup'||request.name==='app_contexts'&&input.action==='delete'
  const catalogRequest = ['venice_voice_library', 'venice_raw_transport'].includes(request.name) || request.name === 'venice_raw' && !input.files ||
    request.name === 'venice_studio' && ['catalog', 'describe', 'voices'].includes(String(input.action))
  const target=request.name==='app_cleanup'||isLocalMCPVeniceSearch(request.name)||catalogRequest?undefined:grant.application!.mode==='router'?await defaultContext(grant,signal):typeof input.sessionId==='string'?input.sessionId:undefined
  if(target)await authorized(grant,target,signal,request.name==='app_resources')
  if(target&&closing.has(target))throw Error('This workspace is being cleaned up')
  const items=active.get(grant.token)||new Set<{id?:string;work:Promise<unknown>}>();active.set(grant.token,items)
  const pending=Promise.resolve().then(()=>member.execute!(validated.value,{toolCallId:request.callId||request.id,messages:[],abortSignal:signal,context:{}}))
  const operation={id:target,work:pending};if(!destructive)items.add(operation)
  try{const result=await pending;await live(grant,signal,lockSafe);return result}finally{
    if (target && grant.application?.mode !== 'full') lastActivity.set(target, Date.now())
    items.delete(operation);if(!items.size)active.delete(grant.token)
  }

}
