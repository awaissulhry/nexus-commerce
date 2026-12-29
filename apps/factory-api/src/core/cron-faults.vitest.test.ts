import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'
import { heard } from './cron-runs'

/**
 * What a job could not do reaches its run through its log (cron-runs.ts `heard`): a `log.error` in a file with a job makes the run of the business it
 * names FAILED. So each names its business, or says here why it is about every one; and its words are fixed: no name and no figure in them.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url))
/** Said of all businesses alike. */
const OF_ALL = new Set(['the dead-letter queue could not be read; jobs out of tries wait for the next minute'])

const jobFiles = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts') && !file.includes('.test.') && !file.startsWith('core/') && /\bdefineCron\(/.test(readFileSync(SRC + file, 'utf8')))

interface Said {
  readonly file: string
  readonly words: ts.Expression | undefined
  readonly fields: ts.Expression | undefined
}

function errorsOf(file: string): Said[] {
  const source = ts.createSourceFile(file, readFileSync(SRC + file, 'utf8'), ts.ScriptTarget.Latest, true)
  const found: Said[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'error' && /(^|\.)log\??$/.test(node.expression.expression.getText())) found.push({ file, fields: node.arguments[0], words: node.arguments[1] })
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('what a job says it could not do', () => {
  const said = jobFiles.flatMap(errorsOf)

  it('names its business and is said in fixed words', () => {
    expect(jobFiles.length).toBeGreaterThan(60)
    expect(said.length).toBeGreaterThan(90)
    const wrong = said.filter(({ fields, words }) => {
      if (!words || !ts.isStringLiteralLike(words)) return true
      if (OF_ALL.has(words.text)) return false
      return !fields || !ts.isObjectLiteralExpression(fields) || !fields.properties.some((one) => one.name?.getText() === 'tenantId')
    })
    // The alarm's clock writes no run (production/calls/phone-ring/again.ts says why).
    expect(wrong.map(({ file, words }) => `${file}: ${words?.getText()}`).filter((line) => !line.includes('phone-ring/again.ts'))).toEqual([])
  })

  it('the ear lets every line through as it was', () => {
    const lines: unknown[] = []
    const keep = (level: string) => (fields: Record<string, unknown>, message: string) => void lines.push([level, fields, message])
    const log = heard({ info: keep('info'), warn: keep('warn'), error: keep('error') })
    log.info({ a: 1 }, 'one')
    log.warn({ b: 2 }, 'two')
    log.error({ tenantId: 't' }, 'three')
    expect(lines).toEqual([['info', { a: 1 }, 'one'], ['warn', { b: 2 }, 'two'], ['error', { tenantId: 't' }, 'three']])
  })
})
