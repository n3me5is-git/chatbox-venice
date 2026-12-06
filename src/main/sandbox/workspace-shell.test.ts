import { resolve, parse, join } from 'node:path'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { inspectWorkspaceImage, runWorkspaceShell, workspaceContainerConfig } from './workspace-shell'

const image = 'sha256:' + 'a'.repeat(64)

it('passes the command to the container shell and isolates the rest of the host', () => {
  const root = resolve('linked-example')
  const command = 'ffmpeg -i "input clip.mp4" output.mp4'
  const config = workspaceContainerConfig(root, image, command)
  expect(config).toMatchObject({
    Image:image, WorkingDir:'/workspace', NetworkDisabled:true, Cmd:[command],
    User:expect.stringMatching(/^[1-9]\d*:[1-9]\d*$/),
    HostConfig:{
      NetworkMode:'none', ReadonlyRootfs:true, CapDrop:['ALL'], SecurityOpt:['no-new-privileges'],
      Mounts:[{Type:'bind',Source:root,Target:'/workspace',BindOptions:{Propagation:'rprivate',NonRecursive:true}}],
      Tmpfs:{'/tmp':expect.any(String),'/workspace/.chatbox':expect.stringContaining('ro,'),'/workspace/.rag-collection':expect.stringContaining('ro,')},
    },
  })
  expect(config.HostConfig.Mounts).toHaveLength(1)
  expect(config.Entrypoint.join(' ')).not.toContain(command)
})

it('rejects filesystem roots and floating image names', () => {
  expect(() => workspaceContainerConfig(parse(resolve('.')).root, image, 'pwd')).toThrow('Invalid')
  expect(() => workspaceContainerConfig(resolve('linked-example'), 'media-tools:latest', 'pwd')).toThrow('Invalid')
})

it.runIf(Boolean(process.env.CHATBOX_TEST_DOCKER_IMAGE))('writes an output in the mounted folder while masking reserved data', async () => {
  const image = await inspectWorkspaceImage(process.env.CHATBOX_TEST_DOCKER_IMAGE!)
  const root = await mkdtemp(join(tmpdir(), 'chatbox-workspace-shell-'))
  try {
    await mkdir(join(root,'.chatbox'))
    await writeFile(join(root,'.chatbox','private.txt'),'hidden app metadata')
    await writeFile(join(root,'input.txt'),'example workspace file')
    const request = 'test ! -f .chatbox/private.txt && cat input.txt > output.txt'
    const result = await runWorkspaceShell(root,image,request,new AbortController().signal,()=>{})
    expect(result).toMatchObject({workdir:'/workspace',exitCode:0})
    expect(await readFile(join(root,'output.txt'),'utf8')).toBe('example workspace file')
    expect(await readFile(join(root,'.chatbox','private.txt'),'utf8')).toBe('hidden app metadata')
  } finally { await rm(root,{recursive:true,force:true}) }
}, 30_000)
