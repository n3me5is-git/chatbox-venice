import { describe,expect,it } from 'vitest'
import { VaultKeys,type KeySettings } from './keys'
import { VaultLockedError } from './chunk-store'
import { GenerationRuntimeStore } from '@chatbox/core'
function fixture(){const records=new Map<string,unknown>();const envelopes=new Map<string,string>();let deny=false;let biometricCalls=0
 const settings:KeySettings={getSetting:async<T>(key:string)=>structuredClone(records.get(key)??null) as T|null,setSetting:async(key,value)=>{records.set(key,structuredClone(value))}}
 const device={capabilities:async()=>({encryption:true,biometric:true,name:'Test device'}),protect:async(value:string,biometric:boolean)=>{if(biometric){biometricCalls++;if(deny)throw new Error('Canceled')}const id=crypto.randomUUID();envelopes.set(id,value);return id},unprotect:async(id:string)=>{if(deny||!envelopes.has(id))throw new Error('Device key unavailable');return envelopes.get(id)!}}
 return {records,envelopes,settings,device,keys:new VaultKeys(settings,device),deny:(value:boolean)=>{deny=value},biometricCalls:()=>biometricCalls}
}
describe('device-bound protected scope keys',()=>{
 it('keeps already authorized keys through a generation and releases them on completion',async()=>{
  const f=fixture(),runtime=new GenerationRuntimeStore()
  await f.keys.configure('app',{pin:'123456',biometric:false})
  const project='project:a'
  await f.keys.configure(project,{pin:'654321',biometric:false})
  const run=runtime.start('chat','reply')
  f.keys.lockAfterWork(listener=>runtime.subscribe(listener),()=>runtime.hasActiveWork())
  expect(f.keys.isBackgroundLockActive()).toBe(true)
  expect(run.abortController.signal.aborted).toBe(false)
  await expect(f.keys.key(project)).resolves.toBeTruthy()
  await expect(f.keys.unlock('app','pin','000000')).rejects.toThrow('PIN')
  expect(f.keys.isBackgroundLockActive()).toBe(true)
  runtime.clear('chat','reply',run)
  expect(f.keys.isBackgroundLockActive()).toBe(false)
  await expect(f.keys.key(project)).rejects.toBeInstanceOf(VaultLockedError)
  await expect(f.keys.key('app')).rejects.toBeInstanceOf(VaultLockedError)
 })
 it('does not re-lock the app when a surviving reply ends after authentication',async()=>{
  const f=fixture(),runtime=new GenerationRuntimeStore()
  await f.keys.configure('app',{pin:'123456',biometric:false})
  const run=runtime.start('chat','reply')
  f.keys.lockAfterWork(listener=>runtime.subscribe(listener),()=>runtime.hasActiveWork())
  await f.keys.unlock('app','pin','123456')
  expect(f.keys.isBackgroundLockActive()).toBe(false)
  runtime.clear('chat','reply',run)
  expect(f.keys.isUnlocked('app')).toBe(true)
 })
 it('can change biometric availability independently while retaining an existing PIN and encrypted content key',async()=>{const f=fixture();await f.keys.configure('app',{pin:'123456',biometric:false});const before=new Uint8Array(await crypto.subtle.exportKey('raw',await f.keys.key('app')));await f.keys.configure('app',{keepPin:true,biometric:true});f.keys.lock();await f.keys.unlock('app','pin','123456');expect(new Uint8Array(await crypto.subtle.exportKey('raw',await f.keys.key('app')))).toEqual(before);await f.keys.configure('app',{keepPin:true,biometric:false});expect((await f.keys.status()).biometric).toBe(false)})
 it('does not complete an in-flight biometric unlock after a later lock request',async()=>{const f=fixture();await f.keys.configure('app',{biometric:true});f.keys.lock();const original=f.device.unprotect;let release!:(value:string)=>void;f.device.unprotect=async id=>{const value=await original(id);await new Promise<string>(resolve=>{release=resolve});return value};const pending=f.keys.unlock('app','biometric');while(!release)await new Promise(resolve=>setTimeout(resolve,0));f.keys.lock();release('continue');await expect(pending).rejects.toBeInstanceOf(VaultLockedError);expect(f.keys.isUnlocked('app')).toBe(false)})
 it('preserves the public key across restart and never regenerates a lost device key',async()=>{const f=fixture();const first=await f.keys.key('public');const bytes=new Uint8Array(await crypto.subtle.exportKey('raw',first));const second=new VaultKeys(f.settings,f.device);expect(new Uint8Array(await crypto.subtle.exportKey('raw',await second.key('public')))).toEqual(bytes);f.deny(true);const snapshot=structuredClone([...f.records]);await expect(new VaultKeys(f.settings,f.device).key('public')).rejects.toThrow('Device key');expect([...f.records]).toEqual(snapshot)})
 it('requires the project PIN after locking, isolates scopes, and keeps the key when credentials change',async()=>{const f=fixture();await f.keys.configure('project:a',{pin:'123456',biometric:false});const first=new Uint8Array(await crypto.subtle.exportKey('raw',await f.keys.key('project:a')));f.keys.lock();await expect(f.keys.key('project:a')).rejects.toBeInstanceOf(VaultLockedError);await expect(f.keys.unlock('project:a','pin','654321')).rejects.toThrow('PIN');await f.keys.unlock('project:a','pin','123456');await f.keys.configure('project:a',{pin:'222222',biometric:false});f.keys.lock();await expect(f.keys.unlock('project:a','pin','123456')).rejects.toThrow();await f.keys.unlock('project:a','pin','222222');expect(new Uint8Array(await crypto.subtle.exportKey('raw',await f.keys.key('project:a')))).toEqual(first);await expect(f.keys.key('project:b')).rejects.toBeInstanceOf(VaultLockedError);expect(JSON.stringify([...f.records])).not.toContain('222222')})
 it('leaves the previous configuration intact when biometric enrollment is canceled',async()=>{const f=fixture();await f.keys.configure('app',{pin:'123456',biometric:false});const previous=structuredClone(f.records.get('scope:app'));f.deny(true);await expect(f.keys.configure('app',{pin:'123456',biometric:true})).rejects.toThrow('Canceled');expect(f.records.get('scope:app')).toEqual(previous);expect(f.biometricCalls()).toBe(1)})
 it('supports device unlock without a PIN and backs off repeated wrong PIN attempts',async()=>{const f=fixture();await f.keys.configure('app',{biometric:true});f.keys.lock();await f.keys.unlock('app','biometric');expect((await f.keys.status()).pin).toBe(false);await f.keys.configure('project:b',{pin:'123456',biometric:false});f.keys.lock();for(let n=0;n<5;n++)await expect(f.keys.unlock('project:b','pin','000000')).rejects.toThrow('PIN');await expect(f.keys.unlock('project:b','pin','123456')).rejects.toThrow('Wait');expect((await f.keys.status('project:b')).retryAt).toBeGreaterThan(Date.now())})
})
