import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'

const privateDirectories = ['.chatbox', '.rag-collection']
const maximumOutput = 24_000
const executableName = 'workspace-shell.exe'

async function localExecutable(candidates: string[]) {
  for (const candidate of candidates) {
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate
  }
  throw Error('The native workspace sandbox is unavailable.')
}

export async function assertWorkspaceShellAvailable() {
  if (process.platform === 'win32') {
    const development = path.resolve(__dirname, '../native/windows', executableName)
    if (!process.resourcesPath) return localExecutable([development])
    const packaged = path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'native', 'windows', executableName)
    return localExecutable([packaged, development])
  }
  if (process.platform === 'linux') return localExecutable(['/usr/bin/bwrap', '/bin/bwrap'])
  throw Error('The native workspace shell is available on Windows and Linux.')
}

const inside = (parent: string, child: string) => {
  const relative = path.relative(parent, child)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}
export const workspaceRootsOverlap = (a: string[], b: string[]) =>
  a.some(first => b.some(second => inside(first, second) || inside(second, first)))

export async function workspaceShellRoots(roots: string[], applicationData: string) {
  const canonical: string[] = []
  const appData = await realpath(applicationData)
  for (const input of roots) {
    if (!path.isAbsolute(input) || (await lstat(input)).isSymbolicLink()) throw Error('Choose a local project directory.')
    const root = await realpath(input)
    if (!(await lstat(root)).isDirectory() || root === path.parse(root).root || inside(root, appData) || inside(appData, root)) {
      throw Error('Choose a project directory outside Chatbox application storage.')
    }
    if (workspaceRootsOverlap(canonical,[root])) throw Error('Workspace shell folders cannot overlap.')
    canonical.push(root)
  }
  return canonical
}

export const linuxWorkspaceDirectory = (index: number) => index ? '/granted/' + index : '/workspace'

export function linuxWorkspaceArguments(roots: string[], runtime: string[], masks: string[], command: string) {
  return [
    '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
    '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin',
    '--setenv', 'HOME', '/tmp', '--setenv', 'TMPDIR', '/tmp', '--setenv', 'LANG', 'C.UTF-8',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/granted',
    ...runtime.flatMap(p => ['--ro-bind', p, p]),
    ...roots.flatMap((root, index) => {
      const mount = linuxWorkspaceDirectory(index)
      const name = index ? 'CHATBOX_EXTRA_' + index : 'CHATBOX_WORKSPACE'
      return ['--bind', root, mount, '--setenv', name, mount]
    }),
    ...masks.flatMap(mask => ['--perms', '0000', '--tmpfs', mask]),
    '--chdir', '/workspace', '--', '/bin/bash', '--noprofile', '--norc', '-c', command,
  ]
}

async function linuxArguments(roots: string[], command: string, signal: AbortSignal) {
  const mountInfo = await readFile('/proc/self/mountinfo', 'utf8')
  const mounts = mountInfo.split('\n').filter(Boolean).map(line => line.split(' ')[4].replace(/\\([0-7]{3})/g, (_, value) => String.fromCharCode(parseInt(value, 8))))
  const masks: string[] = []
  for (const [index, root] of roots.entries()) {
    if (mounts.some(mount => mount !== root && inside(root, mount))) throw Error('Workspace shell folders cannot contain nested mounts.')
    for (const name of privateDirectories) {
      const item = await lstat(path.join(root, name)).catch(error => { if (error.code !== 'ENOENT') throw error })
      if (!item) continue
      if (!item.isDirectory() || item.isSymbolicLink()) throw Error('Invalid reserved directory in linked workspace.')
      masks.push(linuxWorkspaceDirectory(index) + '/' + name)
    }
    // A hard-linked regular file can have another pathname on the host. A bind
    // mount alone does not isolate writes through that shared inode.
    const pending = [root]
    while (pending.length) {
      signal.throwIfAborted()
      const current = pending.pop()!
      const entries = await readdir(current, { withFileTypes: true })
      for (const entry of entries) {
        const file = path.join(current, entry.name)
        if (current === root && privateDirectories.includes(entry.name)) continue
        if (entry.isDirectory()) pending.push(file)
        else if (entry.isFile() && (await lstat(file)).nlink !== 1) throw Error('Workspace shell folders cannot contain hard-linked files.')
        else if (!entry.isFile() && !entry.isSymbolicLink()) throw Error('Workspace shell folders cannot contain sockets, devices or pipes.')
      }
    }
  }
  const system = ['/usr', '/bin', '/lib', '/lib64', '/etc/ld.so.cache', '/etc/alternatives']
  const available = await Promise.all(system.map(value => access(value).then(() => value, () => undefined)))
  return linuxWorkspaceArguments(roots, available.filter(value => value !== undefined), masks, command)
}

export async function runWorkspaceShell(roots: string[], command: string, caller: AbortSignal, authorize: () => void) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(120_000)])
  const executable = await assertWorkspaceShellAvailable()
  const windows = process.platform === 'win32'
  const args = windows ? roots : await linuxArguments(roots, command, signal)
  signal.throwIfAborted()
  authorize()
  return new Promise<{ exitCode: number | null; output: string; workdir: string }>((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let output = ''
    const append = (value: string) => { output = (output + value).slice(-maximumOutput) }
    const spool = (stream: typeof child.stdout) => {
      stream.setEncoding('utf8')
      stream.on('data', append)
    }
    spool(child.stdout)
    spool(child.stderr)
    const cancel = () => {
      if (windows) {
        // EOF asks the Windows broker to terminate its job and revoke ACLs.
        child.stdin.end()
      } else child.kill('SIGKILL')
    }
    child.stdin.on('error', () => {})
    child.once('error', reject)
    child.once('close', exitCode => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted) { reject(signal.reason); return }
      resolve({ exitCode, output, workdir: windows ? roots[0] : '/workspace' })
    })
    signal.addEventListener('abort', cancel, { once: true })
    if (windows) child.stdin.write(Buffer.from(command, 'utf8').toString('base64') + '\n')
    else child.stdin.end()
    if (signal.aborted) cancel()
  })
}

