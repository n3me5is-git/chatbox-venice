// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act,cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react'
import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Modal } from '@/components/layout/Overlay'
import { afterEach,expect,it,vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  read: vi.fn(async (_key: string) => 'data:image/png;base64,AAAA'),
  resize: vi.fn(async () => 'data:image/webp;base64,BBBB'),
}))
vi.mock('@/adapters/CurrentBlobStorage', () => ({ currentBlobStorage: { get: mocks.read } }))
vi.mock('@/packages/image-thumbnail', () => ({ createImageThumbnail: mocks.resize }))
import { HistoryItem } from './HistoryItem'
import type { ImageGeneration } from '@shared/types'
Object.defineProperty(window,'matchMedia',{writable:true,value:vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn(),addListener:vi.fn(),removeListener:vi.fn()}))})
const record:ImageGeneration={id:'one',prompt:'A saved image',referenceImages:[],generatedImages:['original-large'],model:{provider:'venice',modelId:'image'},status:'done',createdAt:1}
afterEach(()=>{cleanup();mocks.read.mockClear();mocks.resize.mockClear();vi.useRealTimers()})
function Host({children}:{children:React.ReactNode}){
 const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false}}}))
 return <QueryClientProvider client={client}><MantineProvider env="test">{children}</MantineProvider></QueryClientProvider>
}
const show=(value:ImageGeneration)=>render(<Host><HistoryItem record={value} isActive={false} modelDisplayName="Image model" onClick={()=>{}} onDelete={()=>{}}/></Host>)
it('generates a small preview for visible legacy records without a stored thumbnail', async () => {
 show({...record,generatedImageThumbnails:['original-large']})
 await waitFor(()=>expect(mocks.resize).toHaveBeenCalledTimes(1))
 expect(mocks.read).toHaveBeenCalledWith('original-large')
 await waitFor(()=>expect(document.querySelector('[data-creation-history-item] img')?.getAttribute('src')).toBe('data:image/webp;base64,BBBB'))
})
it('loads only the dedicated thumbnail and never fetches a protected result for history', async () => {
 const view=show({...record,generatedImageThumbnails:['small-thumbnail']})
 await waitFor(()=>expect(view.container.querySelector('img')).not.toBeNull())
 expect(mocks.read).toHaveBeenCalledExactlyOnceWith('small-thumbnail')
 expect(mocks.resize).not.toHaveBeenCalled()
 view.unmount()
 show({...record,protection:'app',generatedImageThumbnails:['secret-thumb']})
 expect(mocks.read).toHaveBeenCalledTimes(1)
})
it('consumes Escape from a thumbnail context menu before parent window listeners',async()=>{
 const parentClose=vi.fn()
 function Parent(){const [opened,setOpened]=useState(true);return <Modal opened={opened} onClose={()=>{parentClose();setOpened(false)}} title="History parent"><HistoryItem record={record} isActive={false} isMobile modelDisplayName="Image model" onClick={()=>{}} onDelete={()=>{}}/></Modal>}
 render(<Host><Parent/></Host>)
 const thumbnail=screen.getByRole('button',{name:'Preview A saved image'})
 thumbnail.focus();fireEvent.contextMenu(thumbnail)
 await waitFor(()=>expect(screen.getByRole('menu')).toBeTruthy())
 const competingWindowListener=vi.fn()
 window.addEventListener('keydown',competingWindowListener)
 try{
   fireEvent.keyDown(thumbnail,{key:'Escape',code:'Escape'})
   await waitFor(()=>expect(screen.queryByRole('menu')).toBeNull())
   expect(parentClose).not.toHaveBeenCalled()
   expect(competingWindowListener).not.toHaveBeenCalled()
   expect(screen.getByRole('dialog',{name:'History parent'})).toBeTruthy()
 }finally{window.removeEventListener('keydown',competingWindowListener)}
})
it('suppresses compatibility mouse events only after a completed long press',()=>{
 vi.useFakeTimers()
 const preview=vi.fn()
 render(<Host><HistoryItem record={record} isActive={false} isMobile modelDisplayName="Image model" onClick={preview} onDelete={()=>{}}/></Host>)
 const thumbnail=screen.getByRole('button',{name:'Preview A saved image'})
 fireEvent.pointerDown(thumbnail,{clientX:20,clientY:20,pointerType:'touch'})
 act(()=>vi.advanceTimersByTime(600))
 fireEvent.pointerUp(thumbnail)
 expect(fireEvent.touchEnd(thumbnail,{cancelable:true})).toBe(false)
 expect(screen.getByRole('menu')).toBeTruthy()
 fireEvent.click(thumbnail);expect(preview).not.toHaveBeenCalled()
 fireEvent.pointerDown(thumbnail,{clientX:20,clientY:20,pointerType:'touch'})
 fireEvent.pointerUp(thumbnail)
 expect(fireEvent.touchEnd(thumbnail,{cancelable:true})).toBe(true)
 fireEvent.click(thumbnail);expect(preview).toHaveBeenCalledTimes(1)
})
