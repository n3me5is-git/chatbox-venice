import { z } from 'zod'

const sessionId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const bindingId = z.string().uuid()
export const WorkspaceShellRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enable'), sessionId, bindingId, image: z.string().max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]*$/) }).strict(),
  z.object({ action: z.literal('disable'), sessionId, bindingId }).strict(),
  z.object({ action: z.literal('run'), sessionId, bindingId, imageId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    callId: z.string().min(1).max(256), command: z.string().trim().min(1).max(64_000) }).strict(),
  z.object({ action: z.literal('cancel'), sessionId, callId: z.string().min(1).max(256) }).strict(),
  z.object({ action: z.literal('suspend') }).strict(),
  z.object({ action: z.literal('resume') }).strict(),
])
export type WorkspaceShellRequest = z.infer<typeof WorkspaceShellRequest>
export type WorkspaceShellImage = { name: string; id: string }
