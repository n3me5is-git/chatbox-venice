import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core'
import { useState } from 'react'
import type { FolderStatus } from '@shared/linked-folder'
import { forkT as ft } from '@/i18n/fork'
import platform from '@/platform'
import { controlWorkspaceShell } from '@/packages/session-resources/workspace-shell'

export function WorkspaceShellSettings({ sessionId, folder, onChange }: { sessionId: string; folder: FolderStatus; onChange: () => Promise<void> }) {
  const [image,setImage]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  if(platform.type!=='desktop'||!folder.bindingId||folder.inherited)return null
  const bindingId=folder.bindingId
  const setEnabled=async(enabled:boolean)=>{
    setBusy(true);setError('')
    try {
      await controlWorkspaceShell(enabled?{sessionId,bindingId,action:'enable',image:image.trim()}:{sessionId,bindingId,action:'disable'})
      await onChange()
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally { setBusy(false) }
  }
  return <Stack gap="xs">
    <Text fw={600} size="sm">{ft('Isolated workspace shell')}</Text>
    <Text size="xs" c="dimmed">{ft('Uses a local Docker Engine in Linux-container mode. Only the linked folder is mounted. Choose a trusted local image with sh, timeout and the tools you need.')}</Text>
    {error&&<Alert color="red" role="alert">{ft(error)}</Alert>}
    {folder.shellImage
      ? <Group justify="space-between"><Text size="sm" style={{overflowWrap:'anywhere'}}>{folder.shellImage.name}</Text>
          <Button size="xs" variant="default" loading={busy} onClick={()=>void setEnabled(false)}>{ft('Disable workspace shell')}</Button></Group>
      : <><TextInput label={ft('Local tool image')} placeholder="media-tools:local" maxLength={256} value={image} onChange={event=>setImage(event.currentTarget.value)}/>
        <Button size="xs" variant="light" disabled={!image.trim()} loading={busy} onClick={()=>void setEnabled(true)}>{ft('Enable workspace shell for this chat')}</Button></>}
  </Stack>
}
