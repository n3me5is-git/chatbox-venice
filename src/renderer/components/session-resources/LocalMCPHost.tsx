import { useEffect } from 'react'
import { vaultRuntimeFor } from '@/packages/vault/runtime'
import platform from '@/platform'
import { redactLocalMCPResult } from '@shared/local-mcp-redaction'
import { settingsStore } from '@/stores/settingsStore'
import { rendererApplication } from '@/app/renderer-application'
import { isApplicationLockPending } from '@/components/security/AppGate'
import { localMCPChanged, restoreMCPProfiles, updateMCPProfiles } from '@/packages/local-mcp/profiles'
import { MCP_SWEEP_INTERVAL } from '@/packages/local-mcp/retention'
export default function LocalMCPHost(){
  useEffect(()=>{
    const ipc=window.electronAPI;if(platform.type!=='desktop'||!ipc?.onLocalMCPRequest)return
    const requests=new Map<string,{controller:AbortController;router:boolean}>()
    let restoreOnUnlock = true
    let lifecycle = new AbortController()
    const control = (command: string, input?: unknown) => ipc.invoke('local-mcp:control', command, input)
    const cancelWork = () => {
      lifecycle.abort()
      for (const {controller} of requests.values()) controller.abort()
      requests.clear()
    }
    const suspend = () => {
      if (!isApplicationLockPending()) return
      lifecycle.abort()
      if (vault.keys.isBackgroundLockActive?.()) {
        for (const {controller,router} of requests.values()) if (!router) controller.abort()
      }
      restoreOnUnlock = true
      void control('suspend', true).then(localMCPChanged).catch(() => {})
    }
    const unsubscribe=ipc.onLocalMCPRequest(request=>{
      if(request.operation==='revoke'){void import('@/packages/local-mcp/application').then(module=>module.revokeApplicationMCP(request.grant)).catch(()=>{});void import('@/packages/multi-agent/runtime').then(module=>module.revokeExternalAgents(request.grant.token)).catch(()=>{});return}
      if(request.operation==='cancel'){requests.get(request.id)?.controller.abort();return}
      const controller=new AbortController()
      const router=request.grant.application?.mode==='router'
      requests.set(request.id,{controller,router})
      const reply=(value:unknown)=>ipc.invoke('local-mcp:reply',request.id,redactLocalMCPResult(value,settingsStore.getState().getSettings()))
      const ensureSafeWhileDraining = () => {
        if (!vault.keys.isBackgroundLockActive?.()) return request
        // Retained decryption keys belong to the already-running local workflow.
        // Only the separate router, limited by its existing locked admission, can use this window.
        if (!router) throw Error('Unlock Chatbox to use this MCP operation')
        return { ...request, locked: true }
      }
      void import('@/packages/local-mcp/backend').then(module=>module.handleLocalMCP(ensureSafeWhileDraining(),controller.signal)).then(result=>{
        controller.signal.throwIfAborted()
        ensureSafeWhileDraining()
        // Only the internal admission RPC hands credentials to the main process.
        if(request.operation==='authorize_venice_http')return ipc.invoke('local-mcp:reply',request.id,{veniceCredential:result})
        return reply({result})
      }).catch(error=>{
        // Redact before truncating: cutting a secret in half would defeat exact-value removal.
        const message=redactLocalMCPResult(String(error?.message||error),settingsStore.getState().getSettings()) as string
        return reply({error:message.slice(0,2000)}).catch(()=>{})
      }).finally(()=>requests.delete(request.id))
    })
    const vault = vaultRuntimeFor(platform)
    const synchronize = () => {
      lifecycle.abort()
      lifecycle = new AbortController()
      const {signal} = lifecycle
      void (async () => {
        const locked = await vault.projects.isApplicationLocked() || isApplicationLockPending()
        signal.throwIfAborted()
        if (locked) {
          restoreOnUnlock = true
          await control('suspend', true)
          signal.throwIfAborted()
          if (!vault.keys.isBackgroundLockActive?.())
            await ipc.invoke('session-shell:control',{action:'suspend'}).catch(()=>{})
          signal.throwIfAborted()
          await restoreMCPProfiles(signal, { whileLocked: true })
          return
        }
        // A protection change outside an app unlock still revokes existing grants.
        if (!restoreOnUnlock) await control('suspend', false)
        signal.throwIfAborted()
        await control('resume')
        signal.throwIfAborted()
        await ipc.invoke('session-shell:control',{action:'resume'}).catch(()=>{})
        signal.throwIfAborted()
        await import('@/packages/local-mcp/application').then(module=>module.cleanupInactiveMCPContexts()).catch(()=>{})
        signal.throwIfAborted()
        await restoreMCPProfiles(signal)
        restoreOnUnlock = false
      })().catch(()=>{}).finally(localMCPChanged)
    }
    const removeEvents = rendererApplication.sessionEvents.subscribe(async event => {
      if (event.type !== 'session-will-delete') return
      await updateMCPProfiles(profiles=>profiles.filter(profile=>profile.application||!event.ids.includes(profile.sessionId)))
        .finally(()=>Promise.all(event.ids.map(id=>control('stop-chat', id))))
      localMCPChanged()
    })
    // The app-wide host outlives route changes. Scoped keys are checked by the
    // workspace and collection tools and can change without revoking listeners.
    const unlock=vault.keys.subscribe(scope=>{if(scope===undefined||scope==='app')synchronize()})
    const collector = setInterval(() => {
      if (!isApplicationLockPending()) void import('@/packages/local-mcp/application').then(module => module.collectTemporaryMCPContexts()).catch(() => {})
    }, MCP_SWEEP_INTERVAL)
    window.addEventListener('chatbox:privacy-lock',suspend)
    synchronize()
    return()=>{clearInterval(collector);unsubscribe();unlock();removeEvents();window.removeEventListener('chatbox:privacy-lock',suspend);cancelWork();void control('suspend',false).catch(()=>{})}
  },[])
  return null
}
