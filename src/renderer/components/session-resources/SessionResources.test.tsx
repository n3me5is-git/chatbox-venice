// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { SessionResource } from '@shared/session-resources'
import { closeTopSurface } from '@/packages/overlay-back'
import { SessionResources } from './SessionResources'
vi.mock('@/platform',()=>({default:{openLink:vi.fn()}}))
vi.mock('@/packages/session-resources/service',()=>({exportSessionResource:vi.fn(),listSessionResources:vi.fn(),readSessionResource:vi.fn(),removeSessionResource:vi.fn(),saveSessionResource:vi.fn(),subscribeSessionResources:vi.fn()}))
vi.mock('@/packages/session-resources/files',()=>({sessionFiles:{write:vi.fn(),deliver:vi.fn()}}))
vi.mock('@/components/common/AdaptiveModal',()=>({AdaptiveModal:({opened,children,title}:any)=>opened?<div role="dialog" aria-label={title}>{children}</div>:null}))
vi.mock('@/components/Mermaid',()=>({MessageMermaid:()=>null}))
vi.mock('react-i18next',()=>({useTranslation:()=>({})}))
Object.defineProperty(window,'matchMedia',{value:vi.fn(()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}))})
vi.stubGlobal('ResizeObserver',class{observe(){}unobserve(){}disconnect(){}})
afterEach(cleanup)
function fixture(initial?:SessionResource[]){
  let files:SessionResource[]=initial??[{id:'one',path:'notes.md',name:'notes.md',mime:'text/markdown',origin:'file',bytes:10},{id:'two',path:'output/data.json',name:'data.json',mime:'application/json',origin:'file',bytes:2}]
  const api={mkdir:vi.fn(async()=>{}),configurePython:vi.fn(async()=>{}),configureSandboxAccess:vi.fn(async()=>{}),pythonStatus:vi.fn(async()=>({ready:false,bytes:0,packages:[]})),installPython:vi.fn(async()=>({ready:true,bytes:0,packages:[]})),clearPython:vi.fn(async()=>{}),executePython:vi.fn(async()=>({stdout:"",files:[],exitCode:0})),backup:vi.fn(async()=>{}),restore:vi.fn(async()=>0),configure:vi.fn(async()=>{}),execute:vi.fn(async()=>({stdout:"",files:[],exitCode:0})),list:vi.fn(async()=>({items:files,directories:[],truncated:false,options:{toolsEnabled:true,pythonEnabled:false}})),read:vi.fn(async()=>({bytes:new TextEncoder().encode('# Notes'),file:files[0]})),save:vi.fn(async()=>{}),remove:vi.fn(async(_id:string,item:SessionResource)=>{files=files.filter(file=>file.id!==item.id)}),export:vi.fn(async()=>{}),subscribe:vi.fn(()=>()=>{}),create:vi.fn(async()=>files[0]),deliver:vi.fn(async()=>files[0])}
  render(<MantineProvider><SessionResources sessionId="session-one" api={api as ComponentProps<typeof SessionResources>['api']}/></MantineProvider>)
  return api
}
it('lists metadata without reading bodies; opens and edits only the selected file',async()=>{
  const api=fixture();await screen.findByRole('button',{name:/^notes.md/});expect(api.read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:/^notes.md/}));await screen.findByRole('heading',{name:'Notes'});expect(api.read).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button',{name:'Edit file'}));fireEvent.change(screen.getByRole('textbox',{name:'File content'}),{target:{value:'# Updated\nNext line'}})
  fireEvent.click(screen.getByRole('button',{name:'Save file'}));await waitFor(()=>expect(api.save).toHaveBeenCalledWith('session-one',expect.objectContaining({id:'one'}),'# Updated\nNext line'))
})
it('requires a confirmation and deletes only the chosen file',async()=>{
  const api=fixture();await screen.findByRole('button',{name:/^notes.md/})
  fireEvent.click(screen.getByRole('button',{name:'Delete resource: notes.md'}));expect(api.remove).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'Delete'}));await waitFor(()=>expect(api.remove).toHaveBeenCalledTimes(1))
  await waitFor(()=>expect(screen.queryByRole('button',{name:/^notes.md/})).toBeNull());expect(screen.getByRole('button',{name:/^data.json/})).toBeTruthy()
})
it('native Back closes a file preview before leaving the explorer',async()=>{
  fixture();fireEvent.click(await screen.findByRole('button',{name:/^notes.md/}));await screen.findByRole('heading',{name:'Notes'})
  expect(closeTopSurface()).toBe(true);await screen.findByRole('textbox',{name:'Search session files'})
})
it('preserves imported basenames so Markdown and separately imported images can keep relative links',async()=>{
  const api=fixture();await screen.findByRole('button',{name:/^notes.md/})
  const file=new File(['# Report'],'report.md',{type:'text/markdown'});Object.defineProperty(file,'arrayBuffer',{value:async()=>new TextEncoder().encode('# Report').buffer})
  fireEvent.change(document.querySelector('input[type="file"]')!,{target:{files:[file]}})
  await waitFor(()=>expect(api.create).toHaveBeenCalledWith('session-one','input/report.md',expect.any(Uint8Array),'text/markdown'))
})
it('opens text attachments as editable copies without changing the original attachment',async()=>{
  const api=fixture([{id:'attachment',path:'attachments/report.md',name:'report.md',mime:'text/markdown',origin:'attachment',bytes:10}])
  fireEvent.click(await screen.findByRole('button',{name:/^report.md/}));await screen.findByRole('heading',{name:'Notes'})
  fireEvent.click(screen.getByRole('button',{name:'Edit a copy'}));fireEvent.change(screen.getByRole('textbox',{name:'File content'}),{target:{value:'# Edited attachment'}})
  fireEvent.click(screen.getByRole('button',{name:'Save editable copy'}));await waitFor(()=>expect(api.create).toHaveBeenCalledTimes(1));const [id,path,bytes,mime]=api.create.mock.calls[0] as unknown as [string,string,Uint8Array,string];expect(id).toBe('session-one');expect(path).toMatch(/^edits\/.+-report\.md$/);expect(new TextDecoder().decode(bytes)).toBe('# Edited attachment');expect(mime).toBe('text/markdown');expect(api.save).not.toHaveBeenCalled()
})
