/** Venice's model catalog is authoritative for the efforts accepted by its API. */
export function veniceReasoningEfforts(capabilities?: Record<string, unknown>): string[] {
  const options = capabilities?.reasoningEffortOptions
  if (capabilities?.supportsReasoningEffort === false || !Array.isArray(options)) return []
  return [...new Set(options.filter((value): value is string =>
    typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/i.test(value)
  ))]
}
