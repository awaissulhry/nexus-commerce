import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * What a stylesheet may say about PAPER. A page's stylesheet stays loaded when the reader goes on to the next page, so a print rule that
 * hides "everything but my sheet" also emptied every other paper: the order's design pages and basket cards came out blank, with all right on
 * the screen. RULE: a rule for paper that hides the page counts only while its own sheet is there (`body:has(.my-sheet) …`), and a paper size
 * belongs to a named page (`@page my-sheet` + `page: my-sheet`), never to all pages.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url))
const cssFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? cssFiles(join(dir, entry.name)) : entry.name.endsWith('.css') ? [join(dir, entry.name)] : []))

interface Rule {
  readonly at: readonly string[]
  readonly selector: string
}

/** Every rule of a stylesheet with the at-rules around it (a small reader: comments out, strings have no braces in this code). */
export function rulesOf(css: string): Rule[] {
  const rules: Rule[] = []
  const stack: string[] = []
  let head = ''
  for (const letter of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (letter === '{') {
      const name = head.trim().replace(/\s+/g, ' ')
      if (!name.startsWith('@') || name.startsWith('@page')) rules.push({ at: stack.filter((entry) => entry.startsWith('@')), selector: name })
      stack.push(name)
      head = ''
    } else if (letter === '}') {
      stack.pop()
      head = ''
    } else if (letter === ';') head = ''
    else head += letter
  }
  return rules
}

/** A selector that takes the whole page: `*`, `body *`, `html …`, `body > :not(…)`; with `:has(` of its own sheet it is that sheet's alone. */
const takesAll = (selector: string): boolean => selector.split(',').some((part) => /^(\*|html|:root|body)(\s|>|$)/.test(part.trim()) && !part.includes(':has('))

export function strayPrintRules(css: string): string[] {
  return rulesOf(css).flatMap(({ at, selector }) => {
    if (selector === '@page') return at.includes('@supports not (page: auto)') ? [] : ['@page without a name']
    return at.some((entry) => entry.startsWith('@media print')) && takesAll(selector) ? [selector] : []
  })
}

describe('rules for paper', () => {
  it('no stylesheet hides or sizes the paper of another page', () => {
    const files = cssFiles(SRC)
    expect(files.length).toBeGreaterThan(200)
    const stray = files.flatMap((file) => strayPrintRules(readFileSync(file, 'utf8')).map((what) => `${relative(SRC, file)}: ${what}`))
    expect(stray).toEqual([])
  })

  it('finds the rules that once left the basket cards empty', () => {
    expect(strayPrintRules('@media print { body * { visibility: hidden; } .a, .a * { visibility: visible; } }')).toEqual(['body *'])
    expect(strayPrintRules('@media print { body > :not(.a) { display: none !important; } }')).toEqual(['body > :not(.a)'])
    expect(strayPrintRules('@media print { @page { size: A4 landscape; } }')).toEqual(['@page without a name'])
    expect(strayPrintRules('@media print { body:has(.a) * { visibility: hidden; } .b { color: #000; } } body { margin: 0; }')).toEqual([])
    expect(strayPrintRules('@supports (page: auto) { @page a { size: A4; } } @supports not (page: auto) { @media print { @page { size: A4; } } }')).toEqual([])
  })
})
