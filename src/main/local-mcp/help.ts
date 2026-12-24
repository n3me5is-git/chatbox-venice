import { z } from 'zod'
import type { LocalMCPGrant, LocalMCPTool } from '../../shared/local-mcp'

export const localMCPInstructions = [
  'Use chatbox_help to discover the current endpoint and its tools. Pass tool with an exact name to see its input schema and usage.',
  'Follow the advertised schemas and use IDs returned by the tools. Tools and permissions vary by endpoint.',
  'Paid operations may require approval. Reuse the same request_id when checking the outcome of an uncertain submission.',
].join(' ')

const helpInput = z.object({
  tool: z.string().min(1).max(200).optional(),
  offset: z.number().int().min(0).max(256).default(0),
}).strict()

export const chatboxHelpTool: LocalMCPTool = {
  name: 'chatbox_help',
  description: 'Read the live English guide for this endpoint. Call with no arguments for a tool index, or supply an exact tool name for its description, arguments, and usage. Follow nextOffset for more entries.',
  inputSchema: {
    type: 'object',
    properties: {
      tool: { type: 'string', minLength: 1, maxLength: 200, description: 'Exact tool name returned by this endpoint.' },
      offset: { type: 'integer', minimum: 0, maximum: 256, default: 0, description: 'Use the nextOffset from the preceding index result.' },
    },
    additionalProperties: false,
  },
}

const usage: Record<string, string> = {
  venice_voice_library: 'Use the exact compatible model from venice_studio catalog (kind: speech or voice-conversion). Search with filters such as {language:"it",primaryOnly:true,additionalLanguage:"es",sort:"popular",pageSize:24}. Language codes are catalog codes. primaryOnly checks the first listed language; it defaults to false in MCP. Pass nextPage as filters.page. For preview, send the same model, voiceId and previewUrl from search. Use the chosen voice ID in venice_studio options.voice.',
  venice_raw: 'Use method and path (or endpoint) relative to API v1. For example {method:"POST",path:"/video/quote",body:{model:"muse-video-2-extend-video",duration:"10s",input_duration:5,resolution:"720p",aspect_ratio:"16:9"},request_id:"quote-01"}. Include a stable request_id for each write. For JSON, files maps a field to a workspace path or resource ID or ordered array, e.g. {video_url:"input/source.mp4"}. Requires readFiles and sessionId outside router mode. Read status, requestId and json before retrying. Queue requests can incur charges.',
  venice_raw_transport: 'Get the authenticated local HTTP base URL and limits for curl, streaming, large files and binary retrieval. Send the endpoint bearer token only to that loopback bridge. Use the official Venice inference paths.',
  venice_studio: 'Call catalog and then describe with the exact kind and model. The model description includes its supported options, reference formats and example calls. Validate first. Generate with a stable request_id; retain the returned id and kind for status or wait. Retrieve output through app_resources if granted.',
  app_resources: 'For a Studio job, list with generationId, then read the returned resourceId in ranges. Keep generationId and version stable, follow nextOffset and verify SHA-256. The generation ID and resource ID are different.',
  app_upload: 'Send binary data as base64 in sequential chunks. Keep the upload ID and full-file SHA-256 stable, and send final:true on the last chunk. Use the resulting workspace path for a Studio reference.',
  app_context_tools: 'Use the sessionId of an authorized workspace. This discovers its current nested tools and their input schemas.',
  app_call: 'Pass the sessionId, tool name and arguments from app_context_tools. Keep request_id stable for a retry of the same operation.',
  app_model: 'Use app_models to find the exact provider/model pair. Supply explicit messages. External function calls, when permitted, come back for the client to execute.',
  session_file: 'List first and use returned paths or IDs. Pass the file action exactly as shown in the live schema.',
  knowledge_verify: 'Discover the authorized collections and evidence with the knowledge tools before verifying. Use the returned source references and quote spans from the report.',
}

export function readLocalMCPHelp(grant: LocalMCPGrant, raw: unknown, tools: LocalMCPTool[]) {
  const { tool, offset } = helpInput.parse(raw)
  const entries = [chatboxHelpTool, ...tools].sort((a, b) => a.name.localeCompare(b.name, 'en'))
  if (tool) {
    const entry = entries.find(candidate => candidate.name === tool)
    if (!entry) throw Error('This tool is unavailable on the current endpoint. Call chatbox_help without a tool name.')
    return { ...entry, ...(Object.hasOwn(usage, tool) ? { usage: usage[tool] } : {}) }
  }
  const pageSize = 24
  return {
    profile: grant.application?.mode ?? 'shared-chat',
    instructions: localMCPInstructions,
    whileLocked: {
      listenerRemainsActive: grant.keepWhileLocked === true,
      backgroundOperationsGranted: grant.allowOperationsWhileLocked === true,
      automaticStudioApprovalGranted: grant.application?.automaticStudio === true,
      note: 'Protected data and actions requiring human approval still require unlock.',
    },
    tools: entries.slice(offset, offset + pageSize).map(({ name, description }) => ({ name, description })),
    total: entries.length,
    nextOffset: offset + pageSize < entries.length ? offset + pageSize : null,
  }
}
