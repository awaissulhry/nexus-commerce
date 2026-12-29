import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * "Go on anyway?" speaks the reader's language: every check that a person may pass is made with its sentence in both languages (`said`, or
 * core/overrides `inBoth`). This reads the code: an object with `code`, `words` and an `overridable` that is not plainly false, and no `said`
 * and nothing spread into it, is a question somebody reads in English only.
 *
 * QUIET lists the files whose checks no person reads as a question, with why. A file leaves the list when its last one is gone.
 */
const ROOT = resolve(import.meta.dirname, '../../../../..')
const TREES = ['packages/factory-domain/src', 'apps/factory-api/src']

const PAGE = 'the page says it in its own words, by the code'
const PRESS = 'the press names the code itself: nobody reads a question here'
const QUIET: Readonly<Record<string, string>> = {
  'packages/factory-domain/src/invoicing/checks.ts': PAGE,
  'packages/factory-domain/src/receivables/reminders.ts': PAGE,
  'packages/factory-domain/src/sales/orders/order-stops.ts': PAGE,
  'apps/factory-api/src/modules/production/baskets/check-once.ts': PAGE,
  'apps/factory-api/src/modules/production/scans/correction-guards.ts': PAGE,
  'apps/factory-api/src/modules/production/baskets/pass-declare.ts': PRESS,
  'apps/factory-api/src/modules/production/print-start/start.ts': PRESS,
  'apps/factory-api/src/modules/production/work-orders/release.ts': PRESS,
  'apps/factory-api/src/modules/sales/mtm/orders.ts': PRESS,
  'apps/factory-api/src/modules/sales/portal-ordering/office.ts': PRESS,
  'apps/factory-api/src/modules/sales/quotes/send.ts': PRESS,
  'apps/factory-api/src/modules/sales/sample-decisions/change.ts': PRESS,
  'apps/factory-api/src/modules/shipping/cells.ts': PRESS,
  'apps/factory-api/src/platform/overrides/overrides.ts': PRESS,
  'apps/factory-api/src/platform/imports/jobs.ts': 'STILL TO DO: the rows of a sheet that is brought in are said in English',
  'apps/factory-api/src/platform/imports/worker.ts': 'STILL TO DO: the rows of a sheet that is brought in are said in English',
}

const nameOf = (property: ts.ObjectLiteralElementLike): string | null => (property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : null)

/** `withSaid({ … })` puts the second language in; `words: z.string()` is a contract, not a check. */
const addedAfter = (node: ts.Node): boolean => ts.isCallExpression(node.parent) && ts.isIdentifier(node.parent.expression) && node.parent.expression.text === 'withSaid'
const isShape = (words: ts.ObjectLiteralElementLike): boolean => ts.isPropertyAssignment(words) && words.initializer.getText().startsWith('z.')

/** The lines of the file with a check that has one language only. */
export function oneLanguage(file: string, text: string): number[] {
  if (!text.includes('overridable')) return []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const lines: number[] = []
  const walk = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const names = new Map(node.properties.flatMap((property) => (nameOf(property) === null ? [] : [[nameOf(property)!, property] as const])))
      const overridable = names.get('overridable')
      const never = overridable !== undefined && ts.isPropertyAssignment(overridable) && overridable.initializer.kind === ts.SyntaxKind.FalseKeyword
      const spread = node.properties.some((property) => ts.isSpreadAssignment(property))
      if (names.has('code') && names.has('words') && overridable !== undefined && !never && !names.has('said') && !spread && !addedAfter(node) && !isShape(names.get('words')!)) lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return lines
}

const filesOf = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === 'generated' ? [] : filesOf(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

describe('a question that a person may answer with "go on anyway"', () => {
  it('finds a check with one language, and leaves one with both, a hard stop and a spread alone', () => {
    const text = [
      "const a = { code: 'A', words: 'Only English.', overridable: true }",
      "const b = { code: 'B', words: 'x', said: { en: 'x', it: 'y' }, overridable: may }",
      "const c = { code: 'C', words: 'x', overridable: false }",
      "const d = { code: 'D', ...inBoth('x', 'y'), overridable: true }",
      "const e = { code: 'E', words, overridable: may && !held }",
    ].join('\n')
    expect(oneLanguage('made-up.ts', text)).toEqual([1, 5])
  })

  it('has its sentence in English and in Italian, everywhere', () => {
    const found = TREES.flatMap((tree) => filesOf(join(ROOT, tree))).flatMap((path) => {
      const file = relative(ROOT, path)
      return oneLanguage(file, readFileSync(path, 'utf8')).map((line) => ({ file, line }))
    })
    expect(found.filter(({ file }) => QUIET[file] === undefined).map(({ file, line }) => `${file}:${line}`)).toEqual([])
    expect(Object.keys(QUIET).filter((file) => !found.some((one) => one.file === file)), 'these files have none any more: take them off the list').toEqual([])
  })
})
