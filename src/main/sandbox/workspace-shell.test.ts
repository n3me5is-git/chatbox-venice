import { resolve, parse } from 'node:path'
import { expect, it } from 'vitest'
import { workspaceContainerConfig } from './workspace-shell'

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
