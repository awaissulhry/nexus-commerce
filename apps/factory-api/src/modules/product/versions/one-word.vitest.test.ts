import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * One word for a state in time of a product, a rider's measures, an order, a purchase order, a quote or a repair estimate: "version" (it:
 * "versione"), on the pages (factory-web lib/i18n/one-word-version) and in every sentence the server says. The code keeps its own names
 * (StyleRevision, `revision`); this reads only what a person reads: texts of more than one word, and the one-word labels of a paper.
 */
const API = path.resolve(__dirname, '../../..')
const DOMAIN = path.resolve(__dirname, '../../../../../../packages/factory-domain/src')

/** Not read: names for programs, papers with a word of their own, and what has two things to tell apart. */
const FILES_LEFT = [
  /(events|manifest)\.ts$/, // descriptions for programs
  /\/(testing|seed)\b|\.test\.ts$/,
  /\/template\.ts$/, // the declaration and the leaflet say "revision" of themselves: papers of the law
  /\/techfiles\//, // the risk assessment and the technical file: papers of the law
  /\/subcontract-depth\//, // the signed subcontract terms
  /\/earnings\//, // the earnings statement
  /\/safety-reports\//, // the accident log
  /\/safety\/chemicals\//, // the safety data sheet's own revision day
  /\/techpack\//, // a tech pack has versions of its own: "version 3 of revision 2" stays readable
  /\/costing\//, // a cost sheet has versions of its own too: "say which revision the version costs"
]
const TEXTS_LEFT = [
  /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/, // SQL
  /torna in revisione|^In revisione$|attesa della revisione|Revisione di fabbrica|Note della revisione:|Revisione della valutazione|revisioni con la risposta|revisione dello standard|«revisione 2026»|giorno della revisione/, // Italian: a review
]

const parse = (file: string): { line: number; text: string; label: boolean }[] => {
  const code = readFileSync(file, 'utf8')
  if (!/\brev(ision|\b)/i.test(code)) return []
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const found: { line: number; text: string; label: boolean }[] = []
  const visit = (node: ts.Node): void => {
    const text = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join('') : null
    if (text !== null) found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text, label: /^(Revisions?|[Rr]evision[ei]|[Rr]ev\.)$/.test(text) })
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}
const says = (text: string): boolean =>
  /\s/.test(text.trim()) && (/(?<![\w./{])revision(s|e|i)?(?![\w/}])/i.test(text) || /(?<![\w./{])rev\.? ?…/i.test(text)) && !TEXTS_LEFT.some((left) => left.test(text))
/** "PO-1 rev. 2" is the number of a purchase order sent again: printed on papers and named in mails already out. */
const PURCHASE_NUMBER = /\/purchasing\/document\.ts$/

describe('one word for a version', () => {
  it('knows a sentence with the other word, and leaves names, SQL and a review', () => {
    expect(['Revision 2 is released.', 'an older revision: upload', 'Nessuna revisione vale.', '… rev. …', 'Rev …'].map(says)).toEqual([true, true, true, true, true])
    expect(['revision', 'SELECT revision FROM "StyleRevision"', 'GET /styles/:styleId/revisions/:revisionId', 'Il giro torna in revisione.', 'Version 2 is released.'].map(says)).toEqual([false, false, false, false, false])
  })

  it('no sentence and no label of the server says "revision"', () => {
    const files = [API, DOMAIN].flatMap((root) => readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => path.join(root, name))).filter((file) => !FILES_LEFT.some((left) => left.test(file)) && !PURCHASE_NUMBER.test(file))
    expect(files.length).toBeGreaterThan(2000)
    const root = path.resolve(API, '../../..')
    expect(files.flatMap((file) => parse(file).filter(({ text, label }) => label || says(text)).map(({ line, text }) => `${path.relative(root, file)}:${line} ${text.slice(0, 120)}`))).toEqual([])
  }, 120_000)
})

/** Italian: a quote is "offerta" (its paper, its mails, its pages). Here "preventivo" stays only in what is not a quote of ours. */
const ESTIMATES_LEFT = [
  /\/(repairs[\w-]*|email-in|safety|quality|plant)\//, // a repair's estimate; a customer's own mail; the plant's preventive work
  /\/files\/priced-name\.ts$/, // the words a customer's file name is searched for
]
const quoteOld = (text: string): boolean => /preventiv(o|i|at[oiae])(?![a-z])/i.test(text)

describe('one Italian word for a quote', () => {
  it('no sentence of the server says "preventivo" of a quote', () => {
    const root = path.resolve(API, '../../..')
    const files = [API, DOMAIN].flatMap((from) => readdirSync(from, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts')).map((name) => path.join(from, name))).filter((file) => !ESTIMATES_LEFT.some((left) => left.test(file)))
    const found = files.flatMap((file) => {
      const code = readFileSync(file, 'utf8')
      if (!quoteOld(code)) return []
      const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
      const at: string[] = []
      const visit = (node: ts.Node): void => {
        const text = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join('') : null
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line
        if (text !== null && quoteOld(text) && !/\bESTIMATED\b/.test(code.split('\n')[line]!)) at.push(`${path.relative(root, file)}:${line + 1} ${text.slice(0, 120)}`)
        ts.forEachChild(node, visit)
      }
      visit(source)
      return at
    })
    expect(found).toEqual([])
  }, 120_000)
})
