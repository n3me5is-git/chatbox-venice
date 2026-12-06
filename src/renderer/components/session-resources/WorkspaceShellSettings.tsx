import { Alert, Button, Group, Stack, Switch, Text } from '@mantine/core'
import { useEffect, useState } from 'react'
import type { FolderStatus } from '@shared/linked-folder'
import { forkT as ft } from '@/i18n/fork'
import platform from '@/platform'
import { controlWorkspaceShell } from '@/packages/session-resources/workspace-shell'

export function WorkspaceShellSettings({ sessionId, folder, onChange }: { sessionId: string; folder: FolderStatus; onChange: () => Promise<void> }) {
  const [host,setHost]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    if(platform.type!=='desktop')return
    let active=true
    void platform.getPlatform().then(value=>{if(active)setHost(value)}).catch(()=>{})
    return ()=>{active=false}
  },[])
  if((host!=='win32'&&host!=='linux')||!folder.bindingId||folder.inherited)return null
  const bindingId=folder.bindingId
  const update=async(action:'enable'|'disable'|'add-folder'|'remove-folder',folderId?:string)=>{
    setBusy(true);setError('')
    try {
      if(action==='remove-folder'){
        if(!folderId)return
        await controlWorkspaceShell({sessionId,bindingId,action,folderId})
      }else await controlWorkspaceShell({sessionId,bindingId,action})
      await onChange()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setBusy(false) }
  }
  return <Stack gap="xs">
    <Switch label={ft('Isolated workspace shell')} checked={!!folder.shell} disabled={busy}
      onChange={event=>void update(event.currentTarget.checked?'enable':'disable')}/>
    <Text size="xs" c="dimmed">{ft(host==='win32'?'PowerShell starts in the linked project folder. Windows isolates the command and its child processes.':'Bash starts in the linked project folder and runs in a local bubblewrap sandbox.')}</Text>
    <Text size="xs" c="dimmed">{ft('Chat approval settings apply inside the sandbox. Only explicitly granted folders are writable in addition to the project.')}</Text>
    {error&&<Alert color="red" role="alert">{ft(error)}</Alert>}
    {folder.shell&&<>
      {folder.shell.folders.map(grant=><Group key={grant.id} justify="space-between" wrap="nowrap"><Text size="sm" style={{overflowWrap:'anywhere'}}>{grant.name}</Text>
        <Button size="xs" variant="subtle" disabled={busy} onClick={()=>void update('remove-folder',grant.id)}>{ft('Revoke access')}</Button></Group>)}
      <Button size="xs" variant="light" disabled={busy||folder.shell.folders.length>=4} onClick={()=>void update('add-folder')}>{ft('Authorize another folder')}</Button>
    </>}
  </Stack>
}
