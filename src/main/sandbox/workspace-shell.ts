import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import type { WorkspaceShellImage } from '../../shared/workspace-shell'

const api = '/v1.45'
const containerId = /^[a-f0-9]{64}$/
const imageId = /^sha256:[a-f0-9]{64}$/
const privatePaths = ['.chatbox', '.rag-collection']
const workspace = '/workspace'

async function dockerSocket(): Promise<string> {
  if (process.platform === 'win32') return '\\\\.\\pipe\\docker_engine'
  const sockets = process.platform === 'darwin'
    ? [path.join(homedir(), '.docker/run/docker.sock'), '/var/run/docker.sock']
    : ['/var/run/docker.sock']
  for (const socket of sockets) {
    if ((await lstat(socket).catch(() => undefined))?.isSocket()) return socket
  }
  throw Error('Start a local Docker Engine to use the isolated workspace shell.')
}

function docker(socketPath: string, method: string, route: string, signal: AbortSignal, body?: unknown, maximum = 1024 * 1024) {
  return new Promise<Buffer>((resolve, reject) => {
    const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
    const req = request({ socketPath, path: api + route, method, signal,
      headers: bytes ? { 'Content-Type': 'application/json', 'Content-Length': bytes.length } : {} }, response => {
      const chunks: Uint8Array[] = []
      let total = 0
      response.on('data', (chunk: Buffer) => {
        total += chunk.byteLength
        if (total > maximum) response.destroy(Error('Workspace command output exceeds the limit. Write large results to /workspace.'))
        else chunks.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
      })
      response.on('error', reject)
      response.on('end', () => {
        const output = Buffer.concat(chunks)
        const status = response.statusCode || 500
        if (status >= 200 && status < 300) return resolve(output)
        const error = Error('Local Docker operation failed (HTTP ' + status + '): ' + output.toString().slice(0, 1000))
        reject(Object.assign(error, { status }))
      })
    })
    req.on('error', reject)
    req.end(bytes)
  })
}

export async function inspectWorkspaceImage(name: string, signal = AbortSignal.timeout(6000)): Promise<WorkspaceShellImage> {
  const socket = await dockerSocket()
  const info = JSON.parse((await docker(socket,'GET','/images/'+encodeURIComponent(name)+'/json',signal)).toString())
  if (info.Os !== 'linux' || typeof info.Id !== 'string' || !imageId.test(info.Id) || Object.keys(info.Config?.Volumes ?? {}).length) {
    throw Error('Choose a locally installed Linux tool image without declared volumes.')
  }
  return { name, id: info.Id }
}

export function workspaceContainerConfig(root: string, id: string, command: string) {
  if (!path.isAbsolute(root) || root === path.parse(root).root || !imageId.test(id)) throw Error('Invalid linked workspace or image')
  const uid=process.getuid?.()||1000, gid=process.getgid?.()||1000
  return {
    Image: id, User: uid+':'+gid, Tty: true, WorkingDir: workspace, NetworkDisabled: true,
    Entrypoint: ['/bin/sh','-c','exec timeout -k 2 120 /bin/sh -c "$1"','workspace-shell'],
    Cmd: [command], Env: ['HOME=/tmp','TMPDIR=/tmp'],
    HostConfig: {
      NetworkMode:'none', ReadonlyRootfs:true, CapDrop:['ALL'], SecurityOpt:['no-new-privileges'],
      Memory:1024**3, MemorySwap:1024**3, NanoCpus:2e9, PidsLimit:64,
      Mounts:[{Type:'bind',Source:root,Target:workspace,BindOptions:{Propagation:'rprivate',NonRecursive:true}}],
      Tmpfs:{'/tmp':'rw,nosuid,nodev,size=128m',...Object.fromEntries(privatePaths.map(name=>[workspace+'/'+name,'ro,nosuid,nodev,noexec,size=1m']))},
      LogConfig:{Type:'local',Config:{'max-size':'1m','max-file':'2'}},
    },
  }
}

export async function runWorkspaceShell(root: string, image: WorkspaceShellImage, command: string, caller: AbortSignal, authorize: () => void) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(135_000)])
  const socket = await dockerSocket()
  for (const name of privatePaths) {
    const stat=await lstat(path.join(root,name)).catch(error=>{if(error.code!=='ENOENT')throw error})
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error('Invalid reserved directory in linked workspace.')
  }
  const name = 'chatbox-work-' + randomUUID()
  let created: string | undefined
  try {
    authorize()
    // Let creation settle before cleanup even if cancelled. No command starts until authorization is checked again.
    const reply = await docker(socket,'POST','/containers/create?name='+name,AbortSignal.timeout(10_000),workspaceContainerConfig(root,image.id,command))
    created = JSON.parse(reply.toString()).Id
    if (!created || !containerId.test(created)) throw Error('Invalid local container identity.')
    signal.throwIfAborted()
    authorize()
    await docker(socket,'POST','/containers/'+created+'/start',signal)
    const status = JSON.parse((await docker(socket,'POST','/containers/'+created+'/wait',signal)).toString())
    const output = await docker(socket,'GET','/containers/'+created+'/logs?stdout=true&stderr=true&tail=400',signal,undefined,256*1024)
    return { exitCode: status.StatusCode as number, output: output.toString().slice(-24_000), workdir:workspace }
  } finally {
    const ref=created&&containerId.test(created)?created:name
    await docker(socket,'DELETE','/containers/'+ref+'?force=true&v=true',AbortSignal.timeout(10_000)).catch(error=>{
      if(error.status!==404)throw Error('Could not remove the isolated workspace container. Check the local Docker Engine.',{cause:error})
    })
  }
}
