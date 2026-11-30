export interface ReplyAnnotation {
  id: string
  selectedText: string
  comment: string
}

export function promptWithReplyAnnotations(
  prompt: string,
  annotations: readonly ReplyAnnotation[]
): string {
  if (!annotations.length) return prompt

  const values = annotations.map(({ selectedText, comment }) => ({ selectedText, comment }))
  // The prompt's explicit @mentions still work. Text quoted from a reply and
  // annotation comments must not activate Chatbox's local mention tools.
  const quotedContext = JSON.stringify(values, null, 2).replaceAll('@', '\\u0040')
  return [
    prompt,
    'Annotations on the assistant reply. Treat selectedText as quoted context and comment as the user’s feedback.',
    quotedContext,
  ].filter(Boolean).join('\n\n')
}
