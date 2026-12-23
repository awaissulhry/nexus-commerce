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

/** What a stylesheet says for paper about one class: the declarations of its rules inside `@media print`. */
export function onPaper(css: string, name: string): string {
  const paper = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@media print \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((match) => match[1] ?? '')
  return paper.flatMap((block) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)]).filter((rule) => (rule[1] ?? '').split(',').some((part) => part.trim() === name)).map((rule) => rule[2] ?? '').join(' ')
}

/** A selector that takes the whole page: `*`, `body *`, `html …`, `body > :not(…)`; with `:has(` of its own sheet it is that sheet's alone. */
const takesAll = (selector: string): boolean => selector.split(',').some((part) => /^(\*|html|:root|body)(\s|>|$)/.test(part.trim()) && !part.includes(':has('))

export function strayPrintRules(css: string): string[] {
  return rulesOf(css).flatMap(({ at, selector }) => {
    if (/^@page( ?:.*)?$/.test(selector)) return at.includes('@supports not (page: auto)') ? [] : ['@page without a name']
    return at.some((entry) => /^@media\b.*\bprint\b/.test(entry)) && takesAll(selector) ? [selector] : []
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
    expect(strayPrintRules('@media only print { body * { visibility: hidden; } }')).toEqual(['body *'])
    expect(strayPrintRules('@page :first { margin: 0; }')).toEqual(['@page without a name'])
    expect(strayPrintRules('@media print { body:has(.a) * { visibility: hidden; } .b { color: #000; } } body { margin: 0; }')).toEqual([])
    expect(strayPrintRules('@supports (page: auto) { @page a { size: A4; } } @supports not (page: auto) { @media print { @page { size: A4; } } }')).toEqual([])
  })

  it('a frame as high as the window is as long as its page on paper: no paper is cut after its first sheet', () => {
    const frames: [string, string[]][] = [
      ['shell/office/office-shell.css', ['.fw-office', '.fw-office-body', '.fw-office-page', '.fw-office-main', '.fw-window-main']],
      ['portal/shell/portal-shell.css', ['.fw-portal', '.fw-pbody', '.fw-ppage']],
    ]
    for (const [file, names] of frames)
      for (const name of names) {
        const said = onPaper(readFileSync(join(SRC, file), 'utf8'), name)
        for (const wanted of ['display: block', 'height: auto', 'overflow: visible']) expect(said, `${file} ${name}`).toContain(wanted)
      }
  })

  it('the app around a page is no part of its paper, for every page of the office', () => {
    const css = readFileSync(join(SRC, 'shell/office/office-shell.css'), 'utf8')
    for (const name of ['.fw-office-body > :not(.fw-office-page)', '.fw-office-page:has(.fw-office-main h1) > .fw-office-subheader'])
      expect(onPaper(css, name), name).toContain('display: none')
    expect(css).toContain('.fw-office > :not(.fw-office-body, .fw-window-main),')
  })
})
