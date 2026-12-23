import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * One word for a product's state in time: "version" (it: "versione"), on the pages and in every sentence the server says about it. The code
 * keeps its own names (StyleRevision, `revision`); this reads only the texts of more than one word.
 */
const API = path.resolve(__dirname, '../..')
const DOMAIN = path.resolve(__dirname, '../../../../../../packages/factory-domain/src')
const COMPLIANCE = ['declarations', 'gates', 'label-artwork', 'label-rules', 'labels', 'ppe-texts', 'substances', 'textile-rules', 'type-changes', 'user-information'].map((part) => `compliance/${part}`)
const FOLDERS = ['product', 'production', 'planning', 'sales/samples', 'sales/sample-decisions', 'sales/quote-warnings', 'quality/final', 'quality/release', 'shipping/documents', ...COMPLIANCE]

/** Not read: names for programs, and what has two things to tell apart or a word of its own. */
const FILES_LEFT = [
  /(events|manifest|permissions)\.ts$/, // descriptions for programs and rights
  /\/template\.ts$/, // the declaration and the leaflet say "revision" of themselves: papers of the law
  /\/techpack\//, // a tech pack has versions of its own: "version 3 of revision 2" stays readable
  /\btesting\b|\.test\.ts$/,
]
const TEXTS_LEFT = [
  /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/, // SQL
  /\/revisions\b|:revisionId/, // addresses
  /measurement profile revision|measures \(revision/, // a rider's measures: another thing, which its pages call so
  /of the quote not found/, // a quote's
  /torna in revisione/, // Italian: goes back to be reviewed
]

const textsOf = (file: string): { line: number; text: string }[] => {
  const code = readFileSync(file, 'utf8')
  if (!/revision/i.test(code)) return []
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const found: { line: number; text: string }[] = []
  const visit = (node: ts.Node): void => {
    const text = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join('') : null
    if (text !== null) found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text })
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}
const says = (text: string): boolean => /\s/.test(text.trim()) && /(?<![\w./{])revision(s|e|i)?(?![\w/}])/i.test(text) && !TEXTS_LEFT.some((left) => left.test(text))

describe('one word for the version of a product', () => {
  it('knows a sentence with the other word, and leaves names, SQL and a rider’s measures', () => {
    expect(['Revision 2 is released.', 'an older revision: upload', 'Nessuna revisione vale.'].map(says)).toEqual([true, true, true])
    expect(['revision', 'SELECT revision FROM "StyleRevision"', 'GET /styles/:styleId/revisions/:revisionId', 'It names no measurement profile revision.', 'Version 2 is released.'].map(says)).toEqual([false, false, false, false, false])
  })

  it('no sentence of the server says "revision" of a product', () => {
    const files = [API, DOMAIN].flatMap((root) =>
      FOLDERS.flatMap((folder) => {
        try {
          return readdirSync(path.join(root, folder), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => path.join(root, folder, name))
        } catch {
          return [] // a folder of one of the two only
        }
      }),
    ).filter((file) => !FILES_LEFT.some((left) => left.test(file)))
    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap((file) => textsOf(file).filter(({ text }) => says(text)).map(({ line, text }) => `${path.relative(path.resolve(API, '../../../..'), file)}:${line} ${text.slice(0, 120)}`))).toEqual([])
  }, 60_000)
})
