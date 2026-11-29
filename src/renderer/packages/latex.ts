import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'

type Range = { start: number; end: number }
type Edit = Range & { text: string }

const markdown = unified().use(remarkParse).use(remarkGfm)
const priceStart = /^\d+(?:[.,]\d+)*/
const delimiter = /\\[\\$()[\]]|\$+/g

function protectedMarkdown(source: string): Range[] {
  const ranges: Range[] = []
  visit(markdown.parse(source), node => {
    const { start, end } = node.position ?? {}
    if (start?.offset === undefined || end?.offset === undefined) return
    if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'definition' || node.type === 'html' ||
      node.type === 'image' || node.type === 'imageReference') {
      ranges.push({ start: start.offset, end: end.offset })
      return
    }
    if (node.type === 'link' || node.type === 'linkReference') {
      const labelEnd = node.children.at(-1)?.position?.end.offset
      if (labelEnd === undefined || source[start.offset] !== '[') {
        ranges.push({ start: start.offset, end: end.offset })
      } else {
        ranges.push({ start: labelEnd, end: end.offset })
      }
    }
  })
  return ranges.sort((a, b) => a.start - b.start)
}

function numericFormula(body: string, amountLength: number) {
  const expression = body.slice(amountLength).trimEnd()
  if (!expression) return true
  if (/\\[a-z]+/i.test(expression)) return true
  // Math written without TeX commands can use operators and single-letter
  // variables. A phrase such as "per task" or "/task" is ordinary prose.
  if (/\p{L}{2,}/u.test(expression)) return false
  return /^(?:\s*[-+*/×÷=<>^_±≤≥(\[{]|\p{L}|[!%])/u.test(expression) &&
    /[\p{L}\d)\]}!%]$/u.test(expression)
}

function proseEdits(source: string, start: number, end: number, edits: Edit[]) {
  const text = source.slice(start, end)
  const tokens = Array.from(text.matchAll(delimiter)).filter(match => match[0] !== '\\$' && match[0] !== '\\\\')
  const next = new Map<string, number>()
  const closers: (number | undefined)[] = []
  for (let i = tokens.length - 1; i >= 0; i--) {
    const value = tokens[i][0]
    closers[i] = next.get(value === '\\(' ? '\\)' : value === '\\[' ? '\\]' : value)
    next.set(value, i)
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i][0], at = tokens[i].index
    const closing = closers[i]
    const close = closing === undefined ? undefined : tokens[closing].index
    if (token === '\\(' || token === '\\[') {
      if (close === undefined || token === '\\(' && text.slice(at + 2, close).includes('\n')) continue
      const replacement = token === '\\(' ? '$' : '$$'
      edits.push({ start: start + at, end: start + at + 2, text: replacement })
      const body = text.slice(at + 2, close)
      if (/^\\(?:ce|pu)\{/.test(body)) edits.push({ start: start + at + 2, end: start + at + 2, text: '\\' })
      edits.push({ start: start + close, end: start + close + 2, text: replacement })
      i = closing!
      continue
    }
    if (!token.startsWith('$')) continue
    const amount = token === '$' ? priceStart.exec(text.slice(at + 1)) : null
    const inlineClose = close === undefined || closing !== i + 1 ? undefined : close
    if (amount && (inlineClose === undefined || /\d/.test(text[inlineClose + 1] ?? '') ||
      !numericFormula(text.slice(at + 1, inlineClose), amount[0].length))) {
      edits.push({ start: start + at, end: start + at + 1, text: '\\$' })
      continue
    }
    if (token.length === 1 && inlineClose === undefined) continue
    if (close !== undefined) {
      if (/^\\(?:ce|pu)\{/.test(text.slice(at + token.length, close))) {
        const after = start + at + token.length
        edits.push({ start: after, end: after, text: '\\' })
      }
      i = closing!
    }
  }
}

/** Normalize only displayed Markdown. Keep an offset projection for transcript
 * annotations, without changing the saved answer or adding markers to the input. */
export function normalizeLaTeX(source: string) {
  const edits: Edit[] = []
  if (/\$\d|\\[([]|\$\\(?:ce|pu)\{/.test(source)) {
    let start = 0
    for (const range of protectedMarkdown(source)) {
      if (start < range.start) proseEdits(source, start, range.start, edits)
      start = Math.max(start, range.end)
    }
    if (start < source.length) proseEdits(source, start, source.length, edits)
  }
  const chunks: string[] = []
  let cursor = 0
  for (const edit of edits) {
    chunks.push(source.slice(cursor, edit.start), edit.text)
    cursor = edit.end
  }
  chunks.push(source.slice(cursor))
  return {
    text: chunks.join(''),
    projectOffset(offset: number) {
      let shift = 0
      for (const edit of edits) {
        if (offset <= edit.start) break
        if (offset < edit.end) return edit.start + shift + Math.min(offset - edit.start, edit.text.length)
        shift += edit.text.length - (edit.end - edit.start)
      }
      return offset + shift
    },
  }
}

export function processLaTeX(source: string) {
  return normalizeLaTeX(source).text
}
