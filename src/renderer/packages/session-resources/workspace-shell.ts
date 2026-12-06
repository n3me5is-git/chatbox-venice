import { tool } from 'ai'
import { z } from 'zod'
import type { CommandApprovalMode } from '@shared/types/command-execution'
import type { FolderStatus } from '@shared/linked-folder'
import type { WorkspaceShellRequest } from '@shared/workspace-shell'
import { requestUserExecApproval, UserExecApprovalPausedError } from '@/packages/user-exec-approval'
import { vaultRuntimeFor } from '@/packages/vault/runtime'
import platform from '@/platform'
import { linkedFolderOperation } from './linked-folder'
import { resourcesChanged } from './files'

export async function controlWorkspaceShell(request: WorkspaceShellRequest, signal?: AbortSignal) {
  if (platform.type !== 'desktop') throw Error('The isolated workspace shell is available on desktop only.')
  const vault=vaultRuntimeFor(platform)
  await vault.projects.assertApp()
  if ('sessionId' in request) await vault.projects.assertSession(request.sessionId)
  signal?.throwIfAborted()
  const result=await window.electronAPI.invoke('session-shell:control',request)
  if ('sessionId' in request) resourcesChanged(request.sessionId)
  return result
}

export function workspaceShellTool(sessionId: string, linked: FolderStatus, approval: CommandApprovalMode) {
  const bindingId=linked.bindingId, imageId=linked.shellImage?.id
  if(!bindingId || !imageId || linked.inherited) return undefined
  const approvalScope='linked workspace '+bindingId+' '+imageId
  return tool({
    description:'Run a POSIX shell command in this chat’s isolated Linux tool container. The selected folder is mounted at /workspace. Use ffmpeg, Python or other programs installed in the selected image. Use relative output paths in /workspace and inspect exitCode. Network, private Chatbox data and other host folders are unavailable.',
    inputSchema:z.object({command:z.string().trim().min(1).max(64_000)}).strict(),
    execute:async({command}, options)=>{
      const signal=options.abortSignal
      signal?.throwIfAborted()
      const current=await linkedFolderOperation({sessionId,action:'status'})
      if(current.bindingId!==bindingId||current.shellImage?.id!==imageId||current.inherited)throw Error('The linked workspace or shell image changed.')
      const review=options as typeof options & {approved?:boolean;approvalWorkdir?:string}
      if(approval!=='full_access'&&!(review.approved && review.approvalWorkdir===approvalScope)){
        if(approval==='always_ask')throw new UserExecApprovalPausedError(options.toolCallId,command,undefined,undefined,approvalScope)
        await requestUserExecApproval(options.toolCallId,command,undefined,signal,approvalScope)
      }
      signal?.throwIfAborted()
      const cancel=()=>{void window.electronAPI.invoke('session-shell:control',{action:'cancel',sessionId,callId:options.toolCallId}).catch(()=>{})}
      signal?.addEventListener('abort',cancel,{once:true})
      try {
        return await controlWorkspaceShell({action:'run',sessionId,bindingId,imageId,command,callId:options.toolCallId}, signal)
      } finally {
        signal?.removeEventListener('abort',cancel)
      }
    },
  })
}
