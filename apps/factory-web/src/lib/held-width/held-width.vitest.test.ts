import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * A button that waits (`heldReason`) stands in the box of its reason, and fills it (packages/ui primitives.css). A page that keeps a button as wide as its words
 * (`align-self: flex-start` on the button's class) must say so of that box too: else the button is as wide as the page while it waits, and jumps when it may be
 * pressed. Eight print pages did.
 */
const SRC = fileURLToPath(new URL('../..', import.meta.url))
const files = (dir: string, end: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name), end) : end.test(entry.name) ? [join(dir, entry.name)] : []))

/** The classes a page keeps narrow by themselves, with the place of the rule. */
function narrow(sheets: readonly (readonly [string, string])[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const [path, text] of sheets)
    for (const [, selectors, body] of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (/(?:align|justify)-self:\s*(?:flex-)?start/.test(body!)) for (const [, name] of selectors!.matchAll(/(?:^|,)\s*(?:\.nds-btn)?\.(fw-[\w-]+)(?:\.nds-btn)?\s*(?=,|$)/g)) found.set(name!, path)
  return found
}

/** The classes of the buttons that may wait. */
function waiting(path: string, text: string): string[] {
  if (!text.includes('heldReason')) return []
  const names: string[] = []
  const look = (node: ts.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'Button') {
      const said = new Map(node.attributes.properties.flatMap((one) => (ts.isJsxAttribute(one) ? [[one.name.getText(), one.initializer?.getText() ?? ''] as const] : [])))
      if (said.has('heldReason')) names.push(...(said.get('className')?.match(/fw-[\w-]+/g) ?? []))
    }
    ts.forEachChild(node, look)
  }
  look(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
  return names
}

describe('a button that waits is as wide as when it may be pressed', () => {
  it('where a page keeps the button narrow, it keeps the box of its reason narrow too', () => {
    const sheets = files(SRC, /\.css$/).map((path) => [relative(SRC, path), readFileSync(path, 'utf8')] as const)
    const kept = narrow(sheets)
    const all = sheets.map(([, text]) => text).join('\n')
    const wait = new Set(files(SRC, /(?<!\.test)\.tsx$/).flatMap((path) => waiting(path, readFileSync(path, 'utf8'))))
    expect(wait.has('fw-rep-print-button') && kept.has('fw-rep-print-button')).toBe(true)
    expect([...wait].filter((name) => kept.has(name) && !all.includes(`.nds-tooltip:has(> .${name})`)).map((name) => `${kept.get(name)} .${name}`)).toEqual([])
  })
})
