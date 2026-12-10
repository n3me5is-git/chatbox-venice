import { tool,type ToolSet } from 'ai'
import { z } from 'zod'
import { executeSessionCode } from '@shared/session-workspace-execution'
import { sessionFiles } from './files'
import { sessionPythonExecution } from './python-execution'
import { addPythonPackages, listPythonPackages, pythonRuntimeStatus } from './python-cache'
export async function executeSessionPython(id:string,code:string,paths:string[],signal:AbortSignal){
  if(!(await sessionFiles.index(id)).pythonEnabled)throw new Error('Python is disabled for this chat')
  return executeSessionCode(sessionFiles,{execute:async(code,files,signal)=>{
    const index = await sessionFiles.index(id)
    if (!index.pythonEnabled) throw new Error('Python is disabled for this chat')
    const permission = index.sandboxNetwork === true && index.toolsEnabled !== false ? { networkSessionId: id } : undefined
    const result = await sessionPythonExecution.execute(code, files, signal, undefined, undefined, permission)
    if(!(await sessionFiles.index(id)).pythonEnabled)throw new Error('Python is disabled for this chat')
    return result
  }},id,code,paths,signal)
}
export async function sessionPythonTool(id:string):Promise<ToolSet>{
  const index = await sessionFiles.index(id)
  if (!index.pythonEnabled || index.toolsEnabled === false) return {}
  const status=await pythonRuntimeStatus();if(!status.ready)return {}
  return {session_python:tool({
    description: [
      'Run Python 3.14 in an isolated WebAssembly worker. Only inputPaths enter /workspace. Use pathlib/open for files. A fresh interpreter is discarded after every call.',
      'Deadline 60 seconds; WASM heap 256 MiB; files 10 MiB each/20 MiB total. Only successful changes persist. Use session_file deliver for final outputs.',
      'Installed packages: ' + (status.packages.join(', ') || 'Python standard library only') + '.',
      index.pythonPackageDownloads === true ? 'Use session_python_packages to install packages before importing them.' : 'Package downloads by the agent are disabled in this chat.',
      index.sandboxNetwork === true
        ? 'For HTTP import json and from chatbox_net import fetch; response = json.loads(await fetch(url, "GET")). Optional third argument is a body string and fourth is a JSON object string for headers. Decode response["body_base64"] with base64.b64decode. Includes status and content_type.'
        : 'Network access is disabled in this chat.',
    ].join(' '),
    inputSchema:z.object({code:z.string().max(100000),inputPaths:z.array(z.string()).max(128).default([])}).strict(),
    execute:({code,inputPaths},options)=>executeSessionPython(id,code,inputPaths,options.abortSignal??new AbortController().signal),
  }), ...(index.pythonPackageDownloads === true ? { session_python_packages: tool({
    description: 'Find or install Python packages from the pinned Pyodide catalog. Use list with a package or import name to get its catalog ID, then install with the IDs and wait for success before calling session_python. The app downloads and verifies packages and dependencies into the device cache. It sends no workspace data. Use catalog IDs only.',
    inputSchema: z.discriminatedUnion('action', [
      z.object({ action: z.literal('list'), query: z.string().max(80).optional() }).strict(),
      z.object({ action: z.literal('install'), packages: z.array(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/)).min(1).max(8) }).strict(),
    ]),
    execute: async (input, options) => {
      const signal = options.abortSignal ?? new AbortController().signal
      const assertEnabled = async () => {
        signal.throwIfAborted()
        const index = await sessionFiles.index(id)
        if (!index.pythonEnabled || index.toolsEnabled === false || index.pythonPackageDownloads !== true) {
          throw new Error('Python package downloads are disabled for this chat')
        }
      }
      await assertEnabled()
      if (input.action === 'list') return listPythonPackages(input.query)
      return addPythonPackages(input.packages, signal, assertEnabled)
    },
  }) } : {})}
}
