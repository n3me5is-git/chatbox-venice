import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {createReadStream} from 'node:fs'
import {open} from 'node:fs/promises'
import {KNOWLEDGE_BASE_MAX_FILE_SIZE,KNOWLEDGE_SOURCE_CHUNK_BYTES,KNOWLEDGE_SOURCE_TOO_LARGE} from '../../shared/knowledge-base'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, opendir, realpath, readFile, writeFile, mkdir, unlink } from 'node:fs/promises'
import { folderIdentity, linkedPath, collectionDatabasePath, type FolderRequest, type FolderReply } from '../../shared/linked-folder'
async function sourceDigest(target:string,maximum:number){const hash=createHash('sha256');let bytes=0;for await(const chunk of createReadStream(target,{highWaterMark:65536})){try{bytes+=chunk.length;if(bytes>maximum)throw Error(maximum===KNOWLEDGE_BASE_MAX_FILE_SIZE?KNOWLEDGE_SOURCE_TOO_LARGE:'Session files must not exceed 10 MB');hash.update(chunk)}finally{chunk.fill(0)}}return {bytes,hash:hash.digest('hex')}}
type ShellFolder={id:string;root:string}
type ShellGrant={revision:string;folders:ShellFolder[]}
type Binding={root:string;token:string;parent?:string;parentToken?:string;database?:boolean;staged?:boolean;shell?:ShellGrant}
const view=(bytes:{buffer:ArrayBufferLike;byteOffset:number;byteLength:number})=>new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength)
const digest=(bytes:{buffer:ArrayBufferLike;byteOffset:number;byteLength:number})=>createHash('sha256').update(view(bytes)).digest('hex')
/** Only the native picker grants roots. Generated code never receives this API. */
export class LinkedFolderBroker {
  constructor(private bindings:Record<string,Binding>,private save:()=>void,private pick:()=>Promise<string|undefined>){}
  private binding(id:string,seen=new Set<string>()):Binding|undefined { folderIdentity(id);if(seen.has(id)||seen.size>=8)throw Error("Invalid linked folder ancestry");seen.add(id);const binding=this.bindings[id];if(binding?.parent){const parent=this.binding(binding.parent,seen);if(!parent||parent.token!==binding.parentToken)throw Error('Linked folder permission expired')}return binding }
  private selected(id:string,token?:string){const pending=this.bindings[':pending:'+id];return token&&pending?.token===token?pending:this.binding(id)}
  async shellTarget(id: string, token: string) {
    const binding = this.binding(id)
    if (!binding || binding.token !== token || binding.parent || binding.staged || id.startsWith('knowledge-')) throw Error('Link a root workspace folder first.')
    const root = await this.resolve(id, undefined, false, false, token)
    const authorize = () => {
      if (this.binding(id) !== binding) throw Error('The linked workspace changed.')
    }
    authorize()
    return { root, shell:binding.shell, authorize, configure:(folders?:ShellFolder[])=>{
      authorize()
      this.bindings[id]={...binding,shell:folders && {revision:randomUUID(),folders}}
      this.save()
    } }
  }
  private async resolve(id:string,relative?:string,create=false,database=false,token?:string){const binding=this.selected(id,token);if(!binding)throw Error('No folder is linked');if((await lstat(binding.root)).isSymbolicLink())throw Error('Symbolic links are not workspace files');const root=await realpath(binding.root);if(!relative)return root;(database?collectionDatabasePath:linkedPath)(relative);let target=root;const parts=relative.split('/');for(let i=0;i<parts.length;i++){target=path.join(target,parts[i]);const stat=await lstat(target).catch(error=>{if(error.code==='ENOENT'&&(create||database))return null;throw error});if(stat?.isSymbolicLink())throw Error('Symbolic links are not workspace files');if(!stat&&i<parts.length-1){if(!create)return path.join(root,...parts);await mkdir(target).catch(error=>{if(error.code!=='EEXIST')throw error})};if(stat&&i<parts.length-1&&!stat.isDirectory())throw Error('A file blocks this folder')}const parent=await realpath(path.dirname(target));if(parent!==root&&!parent.startsWith(root+path.sep))throw Error('File is outside this session');return target}
  async operation(input:FolderRequest):Promise<FolderReply>{
    const id=folderIdentity(input.sessionId)
    if(input.action==='database-selection'){if(!id.startsWith('knowledge-'))throw Error('Invalid collection database grant');const pending=this.bindings[':pending:'+id];return pending?this.operation({sessionId:id,action:'status',bindingId:pending.token}):{linked:false}}
    if(input.action==='pick'){const root=await this.pick();if(!root)return this.operation({sessionId:id,action:'status'});if((await lstat(root)).isSymbolicLink())throw Error('Choose a real folder');if(input.transactional&&!id.startsWith('knowledge-'))throw Error('Invalid collection database grant');const next={root:await realpath(root),token:randomUUID(),database:!!input.database,staged:!!input.transactional};this.bindings[input.transactional?':pending:'+id:id]=next;this.save();return this.operation({sessionId:id,action:'status',bindingId:next.token})}
    if(input.action==='unlink'){delete this.bindings[id];delete this.bindings[':pending:'+id];this.save();return {linked:false}}
    if(id.startsWith('knowledge-')&&!['status','pick','unlink','list','read','read-chunk','locate-source','database-list','database-read','database-write','database-remove','database-adopt','database-abandon'].includes(input.action))throw Error('Knowledge source folders are read-only')
    if(input.action==='inherit'){const parentId=folderIdentity(input.parentId||'');if(parentId===id)throw Error('Invalid child workspace');if(parentId.startsWith('knowledge-'))throw Error('Knowledge source folders are read-only');const parent=this.binding(parentId);if(!parent)return {linked:false};const root=await this.resolve(parentId);const parts=['.chatbox','agents',id];let target=root;for(const part of parts){target=path.join(target,part);await mkdir(target).catch(error=>{if(error.code!=='EEXIST')throw error});if((await lstat(target)).isSymbolicLink()||!(await lstat(target)).isDirectory())throw Error('Invalid child workspace folder')}this.bindings[id]={root:await realpath(target),token:randomUUID(),parent:parentId,parentToken:parent.token};this.save();return this.operation({sessionId:id,action:'status'})}
    const binding=this.selected(id,input.bindingId);if(!binding)return {linked:false};const status={linked:true,name:path.basename(binding.root),inherited:!!binding.parent,bindingId:binding.token,databaseWritable:!!binding.database,staged:!!binding.staged,
      shell:binding.shell && {revision:binding.shell.revision,folders:binding.shell.folders.map(({id,root})=>({id,name:path.basename(root)}))}};if(input.bindingId&&input.bindingId!==binding.token)throw Error('Linked folder changed')
    if(input.action==='status'){await this.resolve(id,undefined,false,false,binding.token);return status}
    if (input.action === 'locate-source') {
      if (!/^knowledge-[1-9][0-9]*$/.test(id) || !input.bindingId || binding.staged ||
          typeof input.expectedVersion !== 'string' || !/^[a-f0-9]{64}$/.test(input.expectedVersion)) {
        throw Error('Invalid linked knowledge source grant')
      }
      const relativePath = linkedPath(input.path || '')
      const target = await this.resolve(id, relativePath, false, false, binding.token)
      const before = await lstat(target)
      if (!before.isFile() || before.size > KNOWLEDGE_BASE_MAX_FILE_SIZE) return status
      const { hash } = await sourceDigest(target, KNOWLEDGE_BASE_MAX_FILE_SIZE)
      if (hash !== input.expectedVersion) return status
      const current = await this.resolve(id, relativePath, false, false, binding.token)
      const after = await lstat(current)
      if (this.binding(id) !== binding || current !== target || !after.isFile() ||
          after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size ||
          after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) return status
      return { ...status, localFile: { path: target, relativePath, uri: pathToFileURL(target).href } }
    }
    if(input.action.startsWith('database-')){
      if(!id.startsWith('knowledge-')||!input.bindingId||input.bindingId!==binding.token)throw Error('Invalid collection database grant')
      if(input.action==='database-adopt'||input.action==='database-abandon'){const pending=this.bindings[':pending:'+id];if(!pending||pending.token!==input.bindingId)throw Error('Collection folder selection expired');if(input.action==='database-adopt')this.bindings[id]={...pending,staged:false};delete this.bindings[':pending:'+id];this.save();return this.operation({sessionId:id,action:'status'})}
      const relative=collectionDatabasePath(input.path||''),writing=input.action==='database-write'||input.action==='database-remove'
      if(writing&&!binding.database)throw Error('The collection folder is read-only')
      const target=await this.resolve(id,relative,input.action==='database-write',true,binding.token),stat=await lstat(target).catch(error=>{if(error.code==='ENOENT')return null;throw error})
      if(input.action==='database-list'){if(!stat)return {...status,children:[]};if(!stat.isDirectory())throw Error('Invalid collection database folder');const children:string[]=[];for await(const child of await opendir(target)){if(child.isSymbolicLink())throw Error('Symbolic links are not collection database files');if(children.length>=100000)throw Error('Collection database listing is too large');children.push(child.name)}return {...status,children}}
      if(stat&&!stat.isFile())throw Error('Invalid collection database record');if(stat&&stat.size>10*1024*1024)throw Error('Collection database record is too large')
      if(input.action==='database-read'){if(!stat)return {...status,exists:false};const bytes=await readFile(target);try{return {...status,exists:true,base64:bytes.toString('base64')}}finally{bytes.fill(0)}}
      if(input.action==='database-remove'){if(stat)await unlink(target);return status}
      if(input.action!=='database-write'||typeof input.base64!=='string'||input.base64.length>14*1024*1024)throw Error('Invalid collection database operation');if(stat)throw Error('Collection database records are immutable')
      const bytes=Buffer.from(input.base64,'base64');try{if(bytes.length>10*1024*1024)throw Error('Collection database record is too large');await writeFile(target,view(bytes),{flag:'wx'});const verified=await readFile(target);try{if(digest(verified)!==digest(bytes))throw Error('Incomplete collection database write')}finally{verified.fill(0)}return status}finally{bytes.fill(0)}
    }
    if(input.action==='list'){const maximum=id.startsWith('knowledge-')?50000:2000,maxDepth=id.startsWith('knowledge-')?64:16;const root=await this.resolve(id,undefined,false,false,binding.token),files:NonNullable<FolderReply['files']>=[],directories:string[]=[],skipped:string[]=[];let truncated=false,scanned=0;const walk=async(relative:string,depth:number):Promise<void>=>{if(depth>maxDepth||files.length+directories.length>=maximum){truncated=true;return}for await(const entry of await opendir(path.join(root,relative))){if(++scanned>maximum){truncated=true;break}if(entry.isSymbolicLink()||['.chatbox','.rag-collection','.git','node_modules','.venv'].includes(entry.name.toLowerCase()))continue;const rel=relative?relative+'/'+entry.name:entry.name;try{linkedPath(rel)}catch{continue}if(entry.isDirectory()){directories.push(rel);await walk(rel,depth+1)}else if(entry.isFile()){const target=await this.resolve(id,rel,false,false,binding.token),stat=await lstat(target);if(stat.size<=(id.startsWith('knowledge-')?KNOWLEDGE_BASE_MAX_FILE_SIZE:10*1024*1024)){const data=await sourceDigest(target,id.startsWith('knowledge-')?KNOWLEDGE_BASE_MAX_FILE_SIZE:10*1024*1024);files.push({path:rel,bytes:data.bytes,modified:stat.mtimeMs,version:data.hash})}else skipped.push(rel)}if(files.length+directories.length>=maximum){truncated=true;break}}};await walk('',0);return {...status,files,directories,skipped,truncated}}
    if(input.action==='read-chunk'){
      if(!id.startsWith('knowledge-')||input.bindingId!==binding.token||!Number.isSafeInteger(input.offset)||!Number.isSafeInteger(input.length)||input.offset!<0||input.length!<1||input.length!>KNOWLEDGE_SOURCE_CHUNK_BYTES||input.offset!+input.length!>KNOWLEDGE_BASE_MAX_FILE_SIZE)throw Error('Invalid knowledge source range')
      const target=await this.resolve(id,linkedPath(input.path||''),false,false,binding.token),stat=await lstat(target);if(!stat.isFile()||stat.size>KNOWLEDGE_BASE_MAX_FILE_SIZE)throw Error(KNOWLEDGE_SOURCE_TOO_LARGE);if(input.offset!+input.length!>stat.size)throw Error('Linked source changed during refresh')
      const file=await open(target,'r'),bytes=Buffer.alloc(input.length!);try{let read=0;while(read<bytes.length){const result=await file.read(view(bytes),read,bytes.length-read,input.offset!+read);if(!result.bytesRead)throw Error('Linked source changed during refresh');read+=result.bytesRead}return {...status,offset:input.offset,totalBytes:stat.size,base64:bytes.toString('base64')}}finally{bytes.fill(0);await file.close()}
    }
    const relative=linkedPath(input.path||''),target=await this.resolve(id,relative,input.action==='write'||input.action==='mkdir',false,binding.token)
    if(input.action==='mkdir'){await mkdir(target,{recursive:false}).catch(error=>{if(error.code!=='EEXIST')throw error});if(!(await lstat(target)).isDirectory())throw Error('A file blocks this folder');return status}
    const stat=await lstat(target).catch(error=>{if(error.code==='ENOENT')return null;throw error});if(stat&&!stat.isFile())throw Error('Choose a file');if(stat&&stat.size>10*1024*1024)throw Error('Session files must not exceed 10 MB')
    const previous=stat?await readFile(target):null,version=previous?digest(previous):null
    try{
      if(input.expectedVersion!==undefined&&input.expectedVersion!==version)throw Error('This file changed. Read the current version before writing again.')
      if(input.action==='read'){if(!previous)throw Error('Session file not found');return {...status,base64:previous.toString('base64'),version:version!}}
      if(input.action==='remove'){if(!previous)throw Error('Session file not found');await unlink(target);return status}
      if(input.action!=='write'||typeof input.base64!=='string'||input.base64.length>14*1024*1024)throw Error('Invalid workspace operation')
      const bytes=Buffer.from(input.base64,'base64');try{if(bytes.length>10*1024*1024)throw Error('Session files must not exceed 10 MB');await writeFile(target,view(bytes),{flag:stat?'r+':'wx'});if(stat){const {truncate}=await import('node:fs/promises');await truncate(target,bytes.length)}return {...status,version:digest(bytes)}}finally{bytes.fill(0)}
    }finally{previous?.fill(0)}
  }
}
