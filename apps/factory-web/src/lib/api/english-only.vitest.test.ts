import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * `error.message` is a sentence for a person, in the language of the page. A page that has to know WHICH refusal it is asks for the code or the
 * path of an issue; where only the sentence says it, it asks `error.english`, the sentence as the server sent it. A pattern on `error.message` finds
 * nothing any more on the day that its sentence gets its Italian, and the page falls silently to "something went wrong".
 *
 * Asked: a pattern (`/…/.test(…)`, `.exec(…)`), a comparison, `startsWith`, `includes`, `match`… and a reader of sentences (`heldForSecond(…)`) on the
 * `.message` of what a page calls an error. A word without a space (`'push-denied'`) is a page's own error, not a sentence of the server.
 */
const SRC = join(import.meta.dirname, '../..')
const ERRORS = /^(error|err|e|cause|failure|refusal)$/
const TEXT = /^(startsWith|endsWith|includes|match|matchAll|search|indexOf|split|replace|toLowerCase)$/
/** A date and nothing else is looked for: the same in both languages. */
const FREE = new Set(['portal/signin/model.ts'])

const messageOf = (node: ts.Node): boolean => ts.isPropertyAccessExpression(node) && node.name.text === 'message' && ts.isIdentifier(node.expression) && ERRORS.test(node.expression.text)
const ownWord = (node: ts.Node): boolean => ts.isStringLiteral(node) && !node.text.includes(' ')

export function patternsOnMessage(file: string, text: string): number[] {
  if (!text.includes('.message')) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lines: number[] = []
  const add = (node: ts.Node) => void lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (ts.isPropertyAccessExpression(callee) && TEXT.test(callee.name.text) && messageOf(callee.expression)) add(node)
      else if (node.arguments.some(messageOf) && ((ts.isPropertyAccessExpression(callee) && /^(test|exec)$/.test(callee.name.text)) || (ts.isIdentifier(callee) && /^(is|asks|names|held|secondFirst)[A-Z]/.test(callee.text)))) add(node)
    } else if (ts.isBinaryExpression(node) && /^[!=]==?$/.test(node.operatorToken.getText())) {
      const other = messageOf(node.left) ? node.right : messageOf(node.right) ? node.left : null
      if (other && !ownWord(other) && !['english', 'undefined', 'null'].some((word) => other.getText().endsWith(word))) add(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return lines
}

const filesOf = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return filesOf(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

describe('a page never looks for an English word in the sentence of a person', () => {
  it('finds each way to do it, and leaves alone what is right', () => {
    const wrong = ["/taken/.test(error.message)", "/(\\d+)/.exec(error.message)", "error.message.startsWith('The portal')", "error.message === WORDS.free.en", "heldForSecond(error.message)", "error.message.toLowerCase()"]
    for (const line of wrong) expect(patternsOnMessage('made-up.ts', line), line).toEqual([1])
    const right = ['/taken/.test(error.english)', "error.message === 'push-denied'", 'toast(error.message)', 'error.message !== error.english', '/x/.test(issue.message)']
    for (const line of right) expect(patternsOnMessage('made-up.ts', line), line).toEqual([])
  })
  it('in the whole web', () => {
    const found = filesOf(SRC).flatMap((path) => {
      const file = relative(SRC, path)
      return FREE.has(file) ? [] : patternsOnMessage(file, readFileSync(path, 'utf8')).map((line) => `${file}:${line}`)
    })
    expect(found, 'ask for the code or the path of an issue, or for error.english').toEqual([])
  })
})
