import { tool } from 'ai'
import { z } from 'zod'
import type { CommandApprovalMode, RunCommandShell } from '@shared/types/command-execution'
import type { FolderStatus } from '@shared/linked-folder'
import { MAX_WORKSPACE_COMMAND, type WorkspaceShellRequest } from '@shared/workspace-shell'
import { requestUserExecApproval, UserExecApprovalPausedError, type ExplanationContext } from '@/packages/user-exec-approval'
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

export function workspaceShellTool(sessionId: string, linked: FolderStatus, shell: RunCommandShell, approval: CommandApprovalMode, assessment?: ExplanationContext) {
  const bindingId=linked.bindingId, scope=linked.shell
  if(!bindingId || !scope || linked.inherited) return undefined
  const approvalScope=(linked.name || 'Linked workspace')+' ['+scope.revision+']'
  const granted = scope.folders.map((folder,index)=>'CHATBOX_EXTRA_'+(index+1)+' ('+folder.name+')').join(', ')
  return tool({
    description:'Run a '+shell+' command in the native sandbox. It starts in the linked project directory. Use relative paths for the project. Network access is blocked. Available extra folders: '+(granted||'none')+'. Use '+(shell==='powershell'?'Extra1:\\ or $env:CHATBOX_EXTRA_1':'"$CHATBOX_EXTRA_1"')+' to refer to an extra folder when granted. If access is blocked, ask the owner to add that folder in the workspace settings.',
    inputSchema:z.object({command:z.string().trim().min(1).max(MAX_WORKSPACE_COMMAND)}).strict(),
    execute:async({command}, options)=>{
      const signal=options.abortSignal
      signal?.throwIfAborted()
      const current=await linkedFolderOperation({sessionId,action:'status'})
      if(current.bindingId!==bindingId||current.shell?.revision!==scope.revision||current.inherited)throw Error('The linked workspace or its granted folders changed.')
      const review=options as typeof options & {approved?:boolean;approvalWorkdir?:string}
      if(approval!=='full_access'&&!(review.approved && review.approvalWorkdir===approvalScope)){
        if(approval==='always_ask')throw new UserExecApprovalPausedError(options.toolCallId,command,undefined,undefined,approvalScope)
        await requestUserExecApproval(options.toolCallId,command,assessment,signal,approvalScope)
      }
      signal?.throwIfAborted()
      const cancel=()=>{void window.electronAPI.invoke('session-shell:control',{action:'cancel',sessionId,callId:options.toolCallId}).catch(()=>{})}
      signal?.addEventListener('abort',cancel,{once:true})
      try {
        return await controlWorkspaceShell({action:'run',sessionId,bindingId,revision:scope.revision,command,callId:options.toolCallId}, signal)
      } finally {
        signal?.removeEventListener('abort',cancel)
      }
    },
  })
}
