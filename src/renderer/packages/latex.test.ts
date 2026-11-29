import { describe, expect, it } from 'vitest'
import { normalizeLaTeX, processLaTeX } from './latex'

describe('processLaTeX', () => {
  it('preserves currency and Markdown emphasis around successive dollar prices', () => {
    const input = 'AA 57 a ~$1/task è *più economico* di Qwen ($3,27) e Sonnet ($2/$10). Poi $2x+1$ e \\(3/4\\).'
    const normal = normalizeLaTeX(input)
    expect(normal.text).toBe('AA 57 a ~\\$1/task è *più economico* di Qwen (\\$3,27) e Sonnet (\\$2/\\$10). Poi $2x+1$ e $3/4$.')
    const at = input.indexOf('di Qwen')
    expect(normal.projectOffset(at)).toBe(normal.text.indexOf('di Qwen'))
  })

  it('keeps real numeric math intact alongside currency prose', () => {
    const input = 'From $5 to $10. Expected $3.14$, $1/2$, $2x$, \\(5\\), and $6.'
    expect(processLaTeX(input)).toBe('From \\$5 to \\$10. Expected $3.14$, $1/2$, $2x$, $5$, and \\$6.')
    expect(processLaTeX(processLaTeX(input))).toBe(processLaTeX(input))
  })

  it('preserves code, already escaped prices and destination URLs exactly', () => {
    const code = ['~~~js', 'const prices = "$2 and $5"', '~~~', '', '`npm install @demo/$2`', '', '    echo $5 $6', ''].join('\n')
    const rest = '\n[Price $2](https://example.com/?price=$2) or \\$3.'
    expect(processLaTeX(code + rest)).toBe(code + '\n[Price \\$2](https://example.com/?price=$2) or \\$3.')
  })
  const complexFormula = '\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x)\\, e^{-2\\pi ix\\xi} \\,dx'
  const simpleExpression = '1 + 2 = 3'

  describe('inline LaTeX with $ delimiters', () => {
    it('should process complex formula', () => {
      const input = `$${complexFormula}$`
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })

    it('should process expression starting with number', () => {
      const input = `$${simpleExpression}$`
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })
  })

  describe('inline LaTeX with \\( \\) delimiters', () => {
    it('should convert complex formula to $ delimiters', () => {
      const input = `\\(${complexFormula}\\)`
      const expected = `$${complexFormula}$`
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })

    it('should convert expression starting with number to $ delimiters', () => {
      const input = `\\(${simpleExpression}\\)`
      const expected = `$${simpleExpression}$`
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })
  })

  describe('block LaTeX with $$ delimiters', () => {
    it('should process complex formula', () => {
      const input = `
$$
${complexFormula}
$$
`
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })

    it('should process expression starting with number', () => {
      const input = `
$$
${simpleExpression}
$$
      `
      const result = processLaTeX(input)
      expect(result).toBe(input)
    })
  })

  describe('block LaTeX with \\[ \\] delimiters', () => {
    it('should convert complex formula to $$ delimiters', () => {
      const input = `
\\[
${complexFormula}
\\]
`
      const expected = `
$$
${complexFormula}
$$
`
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })

    it('should convert expression starting with number to $$ delimiters', () => {
      const input = `
\\[
${simpleExpression}
\\]
      `
      const expected = `
$$
${simpleExpression}
$$
      `
      const result = processLaTeX(input)
      expect(result).toBe(expected)
    })
  })
})
