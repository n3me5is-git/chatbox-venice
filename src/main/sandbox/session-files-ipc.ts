import { app, ipcMain, dialog, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { store } from '../store-node'
import { LinkedFolderBroker } from './linked-folder'
import type { FolderRequest } from '../../shared/linked-folder'
import { sessionDiskFiles, type SessionFilesRequest } from './session-files'
import { WorkspaceShellRequest } from '../../shared/workspace-shell'
import { assertWorkspaceShellAvailable, runWorkspaceShell, workspaceRootsOverlap, workspaceShellRoots } from './workspace-shell'

function assertWorkspaceCaller(event: IpcMainInvokeEvent) {
  const frame=event.senderFrame, main=event.sender.mainFrame
  if(!frame||frame.routingId!==main.routingId||frame.processId!==main.processId)throw Error('Only the app can access workspaces')
  const url=new URL(frame.url)
  if(url.protocol!=='file:'&&!(process.env.NODE_ENV==='development'&&url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw Error('Untrusted workspace caller')
}

/** File explorer only: no command strings, shell, process creation or arbitrary host paths.
 * The legacy command handlers are unchanged. Only app-managed session files may
 * be mutated by the legacy explorer endpoint. A separately granted folder broker
 * supports native folder changes without arbitrary OS paths. */
export function registerSessionFileIPC(window: () => BrowserWindow | null){
  const bindings=(store.get('sessionFolderBindings' as any) || {}) as Record<string,any>
  const folders=new LinkedFolderBroker(bindings,()=>{store.set('sessionFolderBindings' as any,bindings)},async()=>{const result=await dialog.showOpenDialog({properties:['openDirectory','createDirectory']});return result.canceled?undefined:result.filePaths[0]})
  const shellRuns = new Map<string,{callId:string;controller:AbortController;roots?:string[]}>()
  let shellSuspended = false
  const cancelShell = (id: string) => shellRuns.get(id)?.controller.abort()
  app.on('before-quit',()=>{ for(const { controller } of shellRuns.values())controller.abort() })
  ipcMain.handle('session-shell:control', async (event, raw: unknown) => {
    if(event.sender!==window()?.webContents)throw Error('Only the main app can control the workspace shell')
    assertWorkspaceCaller(event)
    const input=WorkspaceShellRequest.parse(raw)
    if(input.action==='suspend'){
      shellSuspended=true
      for(const {controller} of shellRuns.values())controller.abort()
      return
    }
    if(input.action==='resume'){shellSuspended=false;return}
    if(input.action==='cancel'){
      if(shellRuns.get(input.sessionId)?.callId===input.callId)cancelShell(input.sessionId)
      return
    }
    if(shellSuspended)throw Error('Unlock Chatbox to use the workspace shell.')
    if(input.action!=='run'){
      const target=await folders.shellTarget(input.sessionId,input.bindingId)
      let updated = target.shell?.folders
      if(input.action==='enable'){
        await assertWorkspaceShellAvailable()
        await workspaceShellRoots([target.root],app.getPath('userData'))
        updated ??= []
      }else if(input.action==='disable'){
        updated=undefined
      }else if(input.action==='add-folder'){
        if(!updated)throw Error('Enable the workspace shell first.')
        if(updated.length>=4)throw Error('Up to four additional folders can be authorized.')
        const selection=await dialog.showOpenDialog({properties:['openDirectory']})
        if(selection.canceled || !selection.filePaths[0])return
        const granted=await workspaceShellRoots([target.root,...updated.map(folder=>folder.root),selection.filePaths[0]],app.getPath('userData'))
        updated=[...updated,{id:randomUUID(),root:granted[granted.length-1]}]
      }else{
        if(!updated)throw Error('Enable the workspace shell first.')
        updated=updated.filter(folder=>folder.id!==input.folderId)
      }
      if(shellSuspended)throw Error('Unlock Chatbox to configure the workspace shell.')
      cancelShell(input.sessionId)
      target.configure(updated)
      return
    }
    if(shellRuns.has(input.sessionId))throw Error('A command is already running in this workspace.')
    const controller=new AbortController()
    const execution: {callId:string;controller:AbortController;roots?:string[]}={callId:input.callId,controller}
    shellRuns.set(input.sessionId,execution)
    try {
      const target=await folders.shellTarget(input.sessionId,input.bindingId)
      const authorize=()=>{
        controller.signal.throwIfAborted()
        if(shellSuspended)throw Error('Chatbox is locked.')
        target.authorize()
      }
      authorize()
      if(!target.shell || target.shell.revision!==input.revision)throw Error('The workspace shell is disabled or its granted folders changed.')
      const roots=await workspaceShellRoots([target.root,...target.shell.folders.map(folder=>folder.root)],app.getPath('userData'))
      authorize()
      if([...shellRuns.values()].some(other=>other.roots&&workspaceRootsOverlap(roots,other.roots))){
        throw Error('A workspace shell is already using one of these folders.')
      }
      execution.roots=roots
      return await runWorkspaceShell(roots,input.command,controller.signal,authorize)
    }
    finally { shellRuns.delete(input.sessionId) }
  })
  ipcMain.handle('session-folder:operation',async(event,input:FolderRequest)=>{
    assertWorkspaceCaller(event)
    if(input.action==='pick'||input.action==='unlink')cancelShell(input.sessionId)
    return folders.operation(input)
  })
  ipcMain.handle('session-files:operation',async(event,request:SessionFilesRequest)=>{
    try{
      assertWorkspaceCaller(event)
      return {success:true,...await sessionDiskFiles(request)}
    }catch(error){return {success:false,error:error instanceof Error?error.message:String(error),files:[]}}
  })
}
