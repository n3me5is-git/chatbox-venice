import { resolve, parse, join } from 'node:path'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { linuxWorkspaceArguments, runWorkspaceShell, workspaceShellRoots } from './workspace-shell'

it('binds only the approved roots writable and drops environment and network permissions', () => {
  const project = resolve('linked-example')
  const extra = resolve('extra-example')
  const command = 'ffmpeg -i "input clip.mp4" output.mp4'
  const args = linuxWorkspaceArguments([project,extra], ['/usr'], ['/workspace/.chatbox'], command)
  expect(args).toContain('--unshare-all')
  expect(args).toContain('--clearenv')
  expect(args.slice(args.indexOf('--ro-bind'),args.indexOf('--ro-bind')+3)).toEqual(['--ro-bind','/usr','/usr'])
  expect(args.flatMap((arg,index)=>arg==='--bind'?[args.slice(index+1,index+3)]:[])).toEqual([[project,'/workspace'],[extra,'/granted/1']])
  expect(args).toEqual(expect.arrayContaining(['--tmpfs','/workspace/.chatbox','CHATBOX_EXTRA_1']))
  expect(args.slice(-5)).toEqual(['/bin/bash','--noprofile','--norc','-c',command])
})

it('rejects filesystem roots and grants that overlap app storage or each other', async () => {
  const fixture = await mkdtemp(join(tmpdir(),'chatbox-shell-grants-'))
  try {
    const data = await mkdir(join(fixture,'app-data')).then(()=>join(fixture,'app-data'))
    const project = await mkdir(join(fixture,'project')).then(()=>join(fixture,'project'))
    const child = await mkdir(join(project,'child')).then(()=>join(project,'child'))
    await expect(workspaceShellRoots([parse(fixture).root],data)).rejects.toThrow('outside Chatbox')
    await expect(workspaceShellRoots([fixture],data)).rejects.toThrow('outside Chatbox')
    await expect(workspaceShellRoots([project,child],data)).rejects.toThrow('overlap')
    await expect(workspaceShellRoots([project],data)).resolves.toEqual([await realpath(project)])
  } finally { await rm(fixture,{recursive:true,force:true}) }
})

it.runIf(process.platform==='linux' && Boolean(process.env.CHATBOX_TEST_NATIVE_WORKSPACE))(
  'runs Bash with write access to explicitly granted folders and masks app data', async()=>{
    const fixture = await mkdtemp(join(tmpdir(),'chatbox-linux-shell-'))
    const project=join(fixture,'project'),extra=join(fixture,'extra'),outside=join(fixture,'outside.txt')
    try {
      await mkdir(join(project,'.chatbox'),{recursive:true})
      await mkdir(extra)
      await writeFile(join(project,'.chatbox','private.txt'),'hidden app metadata')
      await writeFile(join(project,'input.txt'),'example workspace file')
      await writeFile(outside,'outside')
      const command='set -e; test ! -r .chatbox/private.txt; test ! -e "'+outside+'"; cat input.txt > output.txt; printf extra > "$CHATBOX_EXTRA_1/output.txt"'
      const result = await runWorkspaceShell([project,extra],command,new AbortController().signal,()=>{})
      expect(result, result.output).toMatchObject({workdir:'/workspace',exitCode:0})
      expect(await readFile(join(project,'output.txt'),'utf8')).toBe('example workspace file')
      expect(await readFile(join(extra,'output.txt'),'utf8')).toBe('extra')
      expect(await readFile(join(project,'.chatbox','private.txt'),'utf8')).toBe('hidden app metadata')
      expect(await readFile(outside,'utf8')).toBe('outside')
    } finally { await rm(fixture,{recursive:true,force:true}) }
  }, 30_000,
)

