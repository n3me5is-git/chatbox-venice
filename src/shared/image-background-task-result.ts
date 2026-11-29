export interface AcceptedImageBackgroundTaskResult {
  ok: true
  command: 'image generate'
  accepted: true
  background: true
  recordId: string
  status: 'pending'
  startedAt: number
  wait: {
    mode: 'callback'
    managedBy: 'chatbox'
    modelShouldPoll: false
    pollIntervalMs?: number
  }
}

export function getAcceptedImageBackgroundTaskResult(value: unknown): AcceptedImageBackgroundTaskResult | null {
  if (!value || typeof value !== 'object') return null
  const result = value as Record<string, unknown>
  const wait = result.wait
  if (!wait || typeof wait !== 'object') return null
  const waitRecord = wait as Record<string, unknown>

  if (
    result.ok !== true ||
    result.command !== 'image generate' ||
    result.accepted !== true ||
    result.background !== true ||
    result.status !== 'pending' ||
    typeof result.recordId !== 'string' ||
    typeof result.startedAt !== 'number' ||
    waitRecord.mode !== 'callback' ||
    waitRecord.managedBy !== 'chatbox' ||
    waitRecord.modelShouldPoll !== false
  ) {
    return null
  }

  return value as AcceptedImageBackgroundTaskResult
}

export function getImageToolArtifactRecordId(part: { toolName?: string; result?: unknown }): string | undefined {
  const background = getAcceptedImageBackgroundTaskResult(part.result)
  if (background) return background.recordId
  if (part.toolName !== 'venice_image_tools' || !part.result || typeof part.result !== 'object') return
  const { artifact } = part.result as { artifact?: { type?: string; recordId?: string } }
  if (artifact?.type === 'venice_image' && typeof artifact.recordId === 'string') return artifact.recordId
}

export function hasAcceptedCallbackBackgroundTask(
  steps: ReadonlyArray<{
    toolResults: ReadonlyArray<{ toolName: string; output: unknown }>
  }>
): boolean {
  return steps.some((step) =>
    step.toolResults.some(
      (toolResult) =>
        ['chatbox_cli', 'venice_image','chatgpt_image'].includes(toolResult.toolName) && getAcceptedImageBackgroundTaskResult(toolResult.output) !== null
    )
  )
}

export function hasAcceptedCallbackBackgroundTaskResult(
  contentParts: ReadonlyArray<{ type: string; toolName?: string; result?: unknown }>
): boolean {
  return contentParts.some(
    (part) =>
      part.type === 'tool-call' &&
      !!part.toolName && ['chatbox_cli', 'venice_image','chatgpt_image'].includes(part.toolName) &&
      getAcceptedImageBackgroundTaskResult(part.result) !== null
  )
}
