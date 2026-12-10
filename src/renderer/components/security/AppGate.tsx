import {indexingMayPreventLock} from '@/packages/knowledge-collections/background'
import {localOcrControl,localOcrDesktop} from '@/packages/local-ocr/client'
import {paddleOcrAvailable,paddleOcrControl} from '@/packages/paddle-ocr/client'
import { Alert,Box,Button,Group,Stack,Text } from '@mantine/core'
import { createContext,type ReactNode,useContext,useEffect,useState,useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { forkT as ft } from '@/i18n/fork'
import platform from '@/platform'
import { vaultRuntimeFor } from '@/packages/vault/runtime'
import { ScopeUnlock,useScopeStatus } from './ScopeUnlock'
import { AppTitleBar } from '@/components/layout/AppTitleBar'
import { dismissPrivateSurfaces } from './usePrivacyDismiss'
import { sharingMayPreventLock } from '@/packages/collaboration/background'
import { BACKGROUND_LOCK_DELAY, installBackgroundLock, lockDelaySeconds } from '@/packages/vault/background-lock'
import { hasGenerationWork, subscribeGenerationWork } from '@/packages/generation-work'
import { setGenerationInteractionReady } from '@/packages/generation-interaction'
const AppLockContext=createContext(false)
let locking=false,pendingLock:Promise<void>|undefined
export const isApplicationLockPending = () => locking
const lockListeners=new Set<()=>void>()
const subscribeLock=(listener:()=>void)=>{lockListeners.add(listener);return()=>{lockListeners.delete(listener)}}
const lockSnapshot=()=>locking
const notifyLock=()=>{for(const listener of lockListeners)listener()}
export function AppLockButton(){const enabled=useContext(AppLockContext);useTranslation();return enabled?<Group justify="end" px="sm"><Button size="compact-xs" variant="subtle" onClick={()=>void lockApplication()}>{ft('Lock app')}</Button></Group>:null}
export function lockApplication():Promise<void>{
  if(pendingLock)return pendingLock
  const vault=vaultRuntimeFor(platform)
  const running=hasGenerationWork()
  locking=true;notifyLock();setGenerationInteractionReady(false)
  vault.keys.lockAfterWork(subscribeGenerationWork,hasGenerationWork)
  dismissPrivateSurfaces()
  pendingLock=(async()=>{try{
  const [{rendererApplication},{uiStore},{rendererBackupService}]=await Promise.all([import('@/app/renderer-application'),import('@/stores/uiStore'),import('@/app/renderer-backup')])
  if(!running){
    const [{sessionMediaExecution},{veniceMediaService},{sessionApprovals},{getImageGenerationService}]=await Promise.all([import('@/packages/session-resources/media-execution'),import('@/packages/venice/service'),import('@/packages/venice/session-approvals'),import('@/stores/imageGenerationActions')])
    sessionMediaExecution.cancel()
    if(localOcrDesktop())await localOcrControl('unload').catch(()=>{})
    if(paddleOcrAvailable())await paddleOcrControl('unload').catch(()=>{})
    sessionApprovals.clearAll()
    await Promise.allSettled([getImageGenerationService().cancel(true),veniceMediaService.pauseAll(true)])
  }
  uiStore.getState().setPictureShow(null);uiStore.getState().setOpenSearchDialog(false)
  await Promise.allSettled([rendererBackupService.cancelAndWait()])
  if(!running){
    await rendererApplication.queryClient.cancelQueries()
    rendererApplication.queryClient.clear()
  }
  }finally{locking=false;pendingLock=undefined;notifyLock()}})()
  return pendingLock
}
export function AppGate({children}:{children:ReactNode}){
  const closing=useSyncExternalStore(subscribeLock,lockSnapshot,lockSnapshot)
  useTranslation();const vault=vaultRuntimeFor(platform);const {status,revision,error}=useScopeStatus(vault.keys);const [enabled,setEnabled]=useState<boolean|null>(null);const [background,setBackground]=useState(true);const [settingError,setSettingError]=useState('')
  const [delaySeconds,setDelaySeconds]=useState(0)
  useEffect(()=>{let active=true;Promise.all([vault.db.getSetting<boolean>('app-lock-enabled'),vault.db.getSetting<boolean>('lock-on-background'),vault.db.getSetting<number>(BACKGROUND_LOCK_DELAY)]).then(([value,background,delay])=>{if(active){setEnabled(value===true);setBackground(background!==false);setDelaySeconds(lockDelaySeconds(delay));setSettingError('')}},()=>{if(active)setSettingError(ft('Unable to read protection settings'))});return()=>{active=false}},[vault,revision])
  useEffect(()=>{if(!enabled||!background)return;return installBackgroundLock({delaySeconds,lock:()=>{void Promise.all([sharingMayPreventLock().catch(()=>false),indexingMayPreventLock().catch(()=>false)]).then(results=>results.some(Boolean)).then(keep=>{if(!keep)void lockApplication()})},trackWindowFocus:platform.type!=='mobile'})},[enabled,background,delaySeconds])
  const locked=closing||vault.keys.isBackgroundLockActive()||!!enabled&&!vault.keys.isUnlocked('app')
  useEffect(()=>{if(enabled!==null&&!locked&&!settingError&&!error)setGenerationInteractionReady(true)},[enabled,locked,settingError,error])
  if(settingError||error)return <Box p="lg"><Alert color="red">{settingError||error}</Alert></Box>
  if(enabled===null||enabled&&!status)return <Box p="lg"><Text>{ft('Loading protection settings…')}</Text></Box>
  if(locked)return <Box className="App relative flex flex-col"><AppTitleBar/><Stack align="center" justify="center" style={{flex:1,minHeight:300}} p="lg"><Box maw={380} w="100%">{closing?<Text>{ft('Locking app…')}</Text>:<><ScopeUnlock keys={vault.keys} title={ft('Unlock Chatbox Venice')}/>{vault.keys.isBackgroundLockActive()&&<Text size="sm" c="dimmed" mt="sm">{ft('Generation is continuing in the background. Unlock to answer any requests that need you.')}</Text>}</>}</Box></Stack></Box>
  return <AppLockContext.Provider value={enabled}>{children}</AppLockContext.Provider>
}
