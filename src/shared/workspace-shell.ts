import { z } from 'zod'

const sessionId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const bindingId = z.string().uuid()
const folder = { sessionId, bindingId }
export const MAX_WORKSPACE_COMMAND = 10_000
export const WorkspaceShellRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enable'), ...folder }).strict(),
  z.object({ action: z.literal('disable'), ...folder }).strict(),
  z.object({ action: z.literal('add-folder'), ...folder }).strict(),
  z.object({ action: z.literal('remove-folder'), ...folder, folderId: bindingId }).strict(),
  z.object({ action: z.literal('run'), ...folder, revision: bindingId,
    callId: z.string().min(1).max(256), command: z.string().trim().min(1).max(MAX_WORKSPACE_COMMAND) }).strict(),
  z.object({ action: z.literal('cancel'), sessionId, callId: z.string().min(1).max(256) }).strict(),
  z.object({ action: z.literal('suspend') }).strict(),
  z.object({ action: z.literal('resume') }).strict(),
])
export type WorkspaceShellRequest = z.infer<typeof WorkspaceShellRequest>
export type WorkspaceShellStatus = { revision: string; folders: { id: string; name: string }[] }
