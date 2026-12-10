import { parseExtraBody } from '@shared/models/utils/extra-body'
import { assertImageToolOptions } from '@shared/providers/definitions/models/venice/call-options'
import { forkT as ft } from '@/i18n/fork'
import NiceModal from '@ebay/nice-modal-react'
import { buildVeniceMediaTools, type MediaApprovalDecision } from '@shared/providers/definitions/models/venice/tools'
import { buildVeniceImageTools, type ImageChoice } from '@shared/providers/definitions/models/venice/image-tools'
import { internalVeniceMCP } from '@shared/providers/definitions/models/venice/internal-mcp'
import { ModelProviderEnum } from '@shared/types'
import { requestSessionImageChoice } from './image-approval'
import { syncSessionApprovalScope } from './approval-scope'
import { sessionApprovals, type ApprovalMode } from './session-approvals'
import { VeniceMediaApproval } from '@/components/venice/VeniceMediaApproval'
import { veniceConfiguration, veniceMediaService } from './service'
import { providerImageModelsQueryOptions } from '@/packages/image-model-catalog'
import { queryClient } from '@/stores/queryClient'
import { getImageGenerationService, startImageGeneration } from '@/stores/imageGenerationActions'
import { queueImageTaskCompletion, queueImageTaskCompletionError } from '@/packages/chatbox-cli/image-task-follow-up'
import platform from '@/platform'
import { installedVaultFor } from '@/packages/vault/runtime'
import { VeniceImageApproval } from '@/components/venice/VeniceImageApproval'
import { GenerationRetryGate } from '@shared/generation-retry'
import { requestGenerationRetry } from '@/components/venice/GenerationFailure'
import { routeSharedDecision,isSharedChat,assertSharedTurn } from '@/packages/collaboration/bridge'
import {privacyAllowed} from '@shared/providers/definitions/models/venice/privacy'
import {quickModelPrice} from '@shared/providers/definitions/models/venice/pricing'
import { tool, type ToolSet } from 'ai'
import { callVeniceRaw, veniceRawDescription, veniceRawInput, veniceRawReview } from '@shared/providers/definitions/models/venice/raw-api'
import { acceptsImageReferences, canAutoSelectReferenceModel, sameImageFamily } from '@shared/providers/definitions/models/venice/image-reference-model'
import { readVeniceFileDataUrl, veniceChatSources } from './chat-source'
import { resolveRequestedVeniceImageModel } from './image-model-choice'
import { prepareChatMediaInput } from './chat-media-input'
import { buildVeniceWorkshopTools } from './workshop-tools'
import { trackGenerationWork } from '@/packages/generation-work'
const inFlight = new Map<string, Promise<unknown>>()
const retryGate=new GenerationRetryGate()
export function veniceChatTools(sessionId: string,turnId='external',requester='owner',decisionSessionId=sessionId,access:{forceApproval?:boolean;discover?:boolean;external?:boolean;readSessionSources?:boolean;appAutomatic?:boolean;keepOnAppLock?:boolean}={}) {
  if (!access.discover) syncSessionApprovalScope(sessionId)
  const authorizations = new WeakMap<ImageChoice, {scope: string; revision: number; automatic: boolean}>()
  const options = () => veniceConfiguration().options
  const retry=(failure:Parameters<typeof requestGenerationRetry>[0],signal?:AbortSignal)=>routeSharedDecision(decisionSessionId,requester,{kind:'confirm',title:'The previous generation failed',detail:failure.model+'\n'+failure.error+'\n'+ft('Retry starts a new paid generation. Approve to retry or reject to skip.')},signal=>requestGenerationRetry(failure,signal),value=>value,value=>value===true,signal)
  if (options().enabled === false || options().chatToolsEnabled === false || !veniceConfiguration().apiKey) return {}
  const images = async () => (await queryClient.fetchQuery(providerImageModelsQueryOptions(ModelProviderEnum.Venice, veniceConfiguration()))).filter(model=>privacyAllowed(model.vendorMetadata,options().privacyFilter))
  const latestImage=async()=>{
    await installedVaultFor(platform)?.projects.assertSession(sessionId)
    let cursor:number|null=0
    for(let pageNumber=0;cursor!==null&&pageNumber<20;pageNumber++){
      const page=await getImageGenerationService().getPage(cursor,100),record=page.items.find(record=>record.source?.sessionId===sessionId)
      if(record)return record
      cursor=page.nextCursor
    }
  }
  const saved = async (callId: string) => {
    const id = await platform.getStoreValue(`venice:image-call:${sessionId}:${callId}`)
    if (!id) return null
    if (typeof id !== 'string') throw new Error(ft("Invalid generation metadata. Do not repeat the paid request."))
    const record = await getImageGenerationService().getRecord(id)
    if (!record || record.source?.sessionId !== sessionId) throw new Error(ft("The previous generation is unavailable. A new approval is required; it will not be retried automatically."))
    return { ok: true, command: 'image generate', accepted: true, background: true, recordId: record.id, status: 'pending', startedAt: record.createdAt, wait: { mode: 'callback', managedBy: 'chatbox', modelShouldPoll: false } }
  }
  const imageTools = buildVeniceImageTools({
    models: async () => (await images()).map(row => ({ modelId: row.modelId, name: row.displayName, capabilities: row.capabilities, metadata: row.vendorMetadata })),
    choose: async (request, signal) => {
      if (access.readSessionSources === false && request.referencePaths?.length) throw Error(ft('This endpoint cannot read files from the chat.'))
      if (access.external && !access.appAutomatic && await installedVaultFor(platform)?.projects.isApplicationLocked()) {
        throw Error('This Studio action requires owner approval. Unlock Chatbox or enable automatic Studio approval for this endpoint.')
      }
      const failure=await latestImage()
      if(!access.appAutomatic&&failure?.status==='error'&&!await retryGate.allow(sessionId+':'+turnId,{id:failure.id,kind:ft('Image'),model:failure.model.modelId,error:failure.error||''},value=>retry(value,signal)))return null
      const before = veniceConfiguration()
      const scope = syncSessionApprovalScope(sessionId)
      const all = await images()
      const requested = resolveRequestedVeniceImageModel(all, request.modelId, request.prompt)
      const chosen = all.find(model => model.modelId === requested.modelId)
      const edit = request.operation === 'edit' || chosen?.vendorMetadata?.veniceType === 'inpaint'
      const latestTurnId = access.readSessionSources !== false && (request.useLatestAttachments ?? edit) && turnId !== 'external' ? turnId : undefined
      const sourceFiles = await veniceChatSources(sessionId, 'image', {
        paths: request.referencePaths, latestTurnId, maximum: 16, maxBytes: 10 * 1024 * 1024,
      }, signal)
      const models = edit ? all.filter(model => model.vendorMetadata?.veniceType === 'inpaint') : all
      if (edit && !models.length) throw Error(ft('Enable a Venice image editing model to use this tool.'))
      const matchedEdit = edit && chosen && models.find(model => sameImageFamily(model.modelId, chosen.modelId) &&
        (!sourceFiles.length || acceptsImageReferences(model, sourceFiles.length)))
      const samePrivacy = matchedEdit && (matchedEdit.modelId === chosen?.modelId || canAutoSelectReferenceModel(chosen, matchedEdit))
      const suggested = edit && !chosen && !request.modelId && !requested.requiresChoice ? models.find(model =>
        !sourceFiles.length || acceptsImageReferences(model, sourceFiles.length)) : undefined
      const selectedModel = (samePrivacy ? matchedEdit : undefined) || suggested || chosen
      const pending = { ...request, ...(edit ? { operation: 'edit' as const } : {}),
        ...(selectedModel ? { modelId: selectedModel.modelId } : {}), ...(sourceFiles.length ? { useLatestAttachments: true } : {}) }
      if (access.appAutomatic) {
        if (!selectedModel || !models.includes(selectedModel)) throw Error('Choose an exact, compatible Venice image model from the Studio catalog.')
        const minimum = selectedModel.capabilities?.inputReferences?.min ?? (edit ? 1 : 0)
        if (sourceFiles.length < minimum || (sourceFiles.length && !acceptsImageReferences(selectedModel, sourceFiles.length))) {
          throw Error('Supply the references required by this image model.')
        }
        const choice: ImageChoice = {
          modelId: selectedModel.modelId, prompt: request.prompt, count: request.count, aspectRatio: request.aspectRatio || 'auto',
          referenceImages: await Promise.all(sourceFiles.map(readVeniceFileDataUrl)), extraBody: request.extraBody,
        }
        if (scope !== syncSessionApprovalScope(sessionId)) throw Error('Venice settings changed. Review the request again.')
        authorizations.set(choice, {scope,revision:0,automatic:true})
        return choice
      }
      const policy=access.forceApproval||isSharedChat(decisionSessionId)?{...sessionApprovals,allows:()=>false}:sessionApprovals
      let remote = false
      const approved = await requestSessionImageChoice(sessionId, pending, models, reviewed => routeSharedDecision<ImageChoice & {approvalMode?:ApprovalMode}|null>(
        decisionSessionId, requester, {kind:'image',prompt:reviewed.prompt,modelId:reviewed.modelId,count:reviewed.count,aspectRatio:reviewed.aspectRatio,
          extra_json:reviewed.extraBody?JSON.stringify(reviewed.extraBody):undefined,models:models.map(model=>({id:model.modelId,name:model.displayName,
            requiresReferences:!!model.capabilities?.inputReferences?.min,ratios:model.capabilities?.aspectRatio?.values,
            price:quickModelPrice({id:model.modelId,type:String(model.vendorMetadata?.veniceType||'image'),model_spec:model.vendorMetadata})}))},
        signal=>NiceModal.show(VeniceImageApproval,{models,request:reviewed,signal,sessionId,sourceFiles}) as Promise<ImageChoice & {approvalMode?:ApprovalMode}|null>,
        value=>value?{modelId:value.modelId,prompt:value.prompt,count:value.count,aspectRatio:value.aspectRatio,
          ...(value.extraBody&&Object.keys(value.extraBody).length?{extra_json:JSON.stringify(value.extraBody)}:{})}:null,
        value=>{
          if(!value||typeof value!=='object'||!('modelId'in value))return null
          const extraBody=parseExtraBody(value.extra_json||'')
          assertImageToolOptions(extraBody)
          const {extra_json,...confirmed}=value
          remote = true
          return {...confirmed,referenceImages:[],...(extraBody?{extraBody}:{})}
        }, signal),policy)
      if (approved && remote && sourceFiles.length) approved.choice.referenceImages = await Promise.all(sourceFiles.map(readVeniceFileDataUrl))
      if (approved) {
        const model = models.find(model => model.modelId === approved.choice.modelId)
        const count = approved.choice.referenceImages.length
        if (!model || count < (model.capabilities?.inputReferences?.min ?? (edit ? 1 : 0)) ||
          (count > 0 && !acceptsImageReferences(model, count))) throw Error(ft('Choose a model and upload the references required in its details.'))
      }
      const current = veniceConfiguration()
      if (before.apiKey !== current.apiKey || before.apiHost !== current.apiHost || scope !== syncSessionApprovalScope(sessionId)) throw new Error('Venice settings changed. Review the request again.')
      if (approved) authorizations.set(approved.choice, {scope, revision:sessionApprovals.revision(sessionId), automatic:approved.automatic})
      return approved?.choice || null
    },
    previous: async callId=>{
      const prior=await saved(callId);if(prior)return prior
      const pending=await latestImage()
      return pending&&(pending.status==='pending'||pending.status==='generating')?{recordId:pending.id,status:pending.status,message:'This chat already has an image generation in progress. Wait for its completion; do not start another paid request.'}:null
    },
    status: async id => { const record = await getImageGenerationService().getRecord(id); if (!record || record.source?.sessionId !== sessionId) throw new Error(ft("Image not found in this chat")); return { recordId: record.id, status: record.status, count: record.generatedImages.length, error: record.error,files:record.generatedImages.map((key,index)=>({id:'image:'+record.id+':'+key,path:'images/'+record.id+'/'+(index+1)+'.png'})) } },
    generate: async (choice, toolCallId) => {
      assertSharedTurn(decisionSessionId,requester)
      const authorization = authorizations.get(choice)
      if (!authorization || authorization.scope !== syncSessionApprovalScope(sessionId) || (authorization.automatic && !access.appAutomatic && authorization.revision !== sessionApprovals.revision(sessionId))) throw new Error('This chat approval was revoked. Review the request again.')
      const key = `${sessionId}:${toolCallId}`; const active = inFlight.get(key); if (active) return active
      const work = (async () => {
        const prior = await saved(toolCallId); if (prior) return prior
        const projects=installedVaultFor(platform)?.projects;await projects?.assertSession(sessionId);const protection=await projects?.sessionScope(sessionId)||undefined
        assertSharedTurn(decisionSessionId,requester)
        const handle = await startImageGeneration({ protection, prompt: choice.prompt, model: { provider: 'venice', modelId: choice.modelId, ...(choice.extraBody ? { extraBody: choice.extraBody } : {}) }, imageGenerateNum: choice.count, aspectRatio: choice.aspectRatio, referenceImages: choice.referenceImages, source: { type: 'chatbox_cli', sessionId, toolCallId } }, { keepOnAppLock: access.keepOnAppLock, onRecordCreated: async record => {await (await import('@/packages/local-mcp/temporary')).registerTemporaryMCPImage(record,choice.referenceImages);await platform.setStoreValue(`venice:image-call:${sessionId}:${toolCallId}`, record.id)} })
        if (access.external) void handle.completion.catch(()=>{})
        else void trackGenerationWork(handle.completion.then(record => {
          if (record) return queueImageTaskCompletion(record, { sessionId, toolCallId }, handle.startedAt)
        }).catch(error => queueImageTaskCompletionError(handle.recordId, handle.startedAt, { sessionId, toolCallId }, error)))
        return saved(toolCallId)
      })()
      inFlight.set(key, work); try { return await work } finally { inFlight.delete(key) }
    },
  }, options)
  const scopedMedia=new Proxy(veniceMediaService,{get(target,key){const fn=Reflect.get(target,key);if(typeof fn!=='function')return fn;return async(...args:any[])=>{
    const projects=installedVaultFor(platform)?.projects
    await projects?.assertSession(sessionId)
    if(key==='start')args[0]={...args[0],protection:await projects?.sessionScope(sessionId)||undefined,keepOnAppLock:access.keepOnAppLock}
    if(key==='resume')args[1]=access.keepOnAppLock
    assertSharedTurn(decisionSessionId,requester)
    return fn.apply(target,args)
  }}})
  const mediaTools = buildVeniceMediaTools(sessionId, scopedMedia, options, async (message, request) => {
    if(access.appAutomatic) return true
    if(access.external&&await installedVaultFor(platform)?.projects.isApplicationLocked()){
      throw Error('This Studio action requires owner approval. Unlock Chatbox or enable automatic Studio approval for this endpoint.')
    }
    if(request?.action==='generate'){
      const latest=(await veniceMediaService.list()).filter(record=>record.sessionId===sessionId&&record.kind===request.kind).sort((a,b)=>b.createdAt-a.createdAt)[0]
      if(latest?.status==='error'&&!await retryGate.allow(sessionId+':'+turnId,{id:latest.id,kind:latest.kind,model:latest.model,error:latest.error||''},value=>retry(value,request.signal)))return false
    }
    const scope = syncSessionApprovalScope(sessionId)
    const descriptor = request?.action === 'generate' ? {tool:'venice_media', kind:request.kind!, model:request.model!, options:request.options || {}} : undefined
    if (descriptor && !access.forceApproval && !isSharedChat(decisionSessionId) && sessionApprovals.allows(sessionId, descriptor)) return true
    const revision = sessionApprovals.revision(sessionId)
    const catalogModel=request?.model?(await veniceMediaService.cachedCatalog?.().catch(()=>[])||[]).find(model=>model.id===request.model):undefined
    const result = await routeSharedDecision<MediaApprovalDecision & {mode:ApprovalMode}>(decisionSessionId,requester,{kind:'confirm',title:'Venice tool approval',detail:message},signal=>NiceModal.show(VeniceMediaApproval, {message, sessionId, generation:!!descriptor, request:request?{...request,signal}:undefined,catalogModel}) as Promise<MediaApprovalDecision & {mode:ApprovalMode}>,value=>value.approved,value=>({approved:value===true,mode:'ask'}),request?.signal)
    if (scope !== syncSessionApprovalScope(sessionId)) throw new Error('Venice settings changed. Review the request again.')
    if (result.approved && descriptor && revision === sessionApprovals.revision(sessionId)) {
      if (result.mode !== sessionApprovals.mode(sessionId)) sessionApprovals.setMode(sessionId,result.mode)
      sessionApprovals.remember(sessionId,{...descriptor,options:result.options??descriptor.options})
    }
    return result
  }, (input, request, model, action) => {
    if (access.readSessionSources === false && (input.file_path || Object.keys(input.references || {}).length)) throw Error(ft('This endpoint cannot read files from the chat.'))
    return prepareChatMediaInput(sessionId, access.readSessionSources === false ? 'external' : turnId, input, request, model, action)
  })
  const rawTools: ToolSet = options().rawChatToolEnabled && !isSharedChat(decisionSessionId) ? {
    venice_raw: tool({
      description: veniceRawDescription,
      inputSchema: veniceRawInput,
      execute: async (input, { abortSignal }) => {
        const before = veniceConfiguration()
        const message = ft('Raw requests bypass Studio and use standard HTTPS. Each request requires your approval and may incur charges.') + '\n' + veniceRawReview(input)
        await installedVaultFor(platform)?.projects.assertSession(sessionId)
        const result = await routeSharedDecision<MediaApprovalDecision>(
          decisionSessionId, requester, { kind: 'confirm', title: 'Venice tool approval', detail: message },
          signal => NiceModal.show(VeniceMediaApproval, { message, sessionId, signal }),
          value => value.approved, value => ({ approved: value === true, mode: 'ask' }), abortSignal
        )
        if (!result.approved) throw Error(ft('Direct Venice API request was not approved'))
        await installedVaultFor(platform)?.projects.assertSession(sessionId)
        assertSharedTurn(decisionSessionId, requester)
        const current = veniceConfiguration()
        if (current.apiKey !== before.apiKey || current.options.enabled === false || current.options.chatToolsEnabled === false || !current.options.rawChatToolEnabled) {
          throw Error(ft('Venice settings changed. Review the request again.'))
        }
        return callVeniceRaw(input, before.apiKey, abortSignal)
      },
    }),
  } : {}
  const workshopTools = access.external ? {} : buildVeniceWorkshopTools(sessionId, turnId, requester, decisionSessionId, access.forceApproval)
  return internalVeniceMCP({ ...mediaTools, ...imageTools, ...workshopTools, ...rawTools })
}
