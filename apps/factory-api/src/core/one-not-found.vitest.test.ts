import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { NOT_THERE } from '@nexus/factory-domain/core/not-found'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * "Order not found." is said for an order that is not there and for one of another customer. So it must be the same sentence for both, in Italian too:
 * said in two ways, or here in both languages and there in one, it tells which of the two it is. `NotFoundError` takes the Italian of its sentence from
 * NOT_THERE, whatever the place gives. This reads the code: a sentence that has Italian at one place and none (or another) at a second one is on the list,
 * and nobody writes a second Italian beside it.
 */
const ROOT = resolve(import.meta.dirname, '../../../..')
const TREES = ['packages/factory-domain/src', 'apps/factory-api/src']

/** Said by the code of the answer alone: it never carries words of its own (domain core/not-found.vitest.test.ts). */
const ALONE = 'Not found.'

interface Said {
  readonly en: string
  readonly it: string | null
  readonly at: string
}

/** The Italian of `{ en, it }`, or the plain second word. */
const italianOf = (words: ts.Expression | undefined): ts.Expression | undefined =>
  words && ts.isObjectLiteralExpression(words) ? words.properties.flatMap((one) => (ts.isPropertyAssignment(one) && one.name.getText() === 'it' ? [one.initializer] : []))[0] : words
const text = (node: ts.Expression | undefined): string | null => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null)

/** The refusals of a file, and its other sentences in both languages. */
function read(file: string, source: string): { readonly refusals: Said[]; readonly pairs: Said[] } {
  const refusals: Said[] = []
  const pairs: Said[] = []
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const say = (list: Said[], en: ts.Expression | undefined, it: ts.Expression | undefined): void => {
    const sentence = text(en)
    if (sentence !== null && (it === undefined || text(it) !== null)) list.push({ en: sentence, it: text(it), at: file })
  }
  const walk = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && node.expression.getText() === 'NotFoundError' && node.arguments && node.arguments.length > 0) say(refusals, node.arguments[0], node.arguments[1])
    // The same answer by another class: the list decides for it too, when the answer goes out.
    if (ts.isNewExpression(node) && node.expression.getText() === 'DomainError' && text(node.arguments?.[0]) === 'not_found') say(refusals, node.arguments![1], italianOf(node.arguments![3]))
    if (ts.isCallExpression(node) && node.expression.getText() === 'inWords') say(pairs, node.arguments[0], node.arguments[1])
    if (ts.isObjectLiteralExpression(node)) {
      const of = (name: string) => node.properties.flatMap((property) => (ts.isPropertyAssignment(property) && property.name.getText() === name ? [property.initializer] : []))[0]
      if (of('en') && of('it')) say(pairs, of('en'), of('it'))
    }
    ts.forEachChild(node, walk)
  }
  walk(tree)
  return { refusals, pairs }
}

const filesOf = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === 'generated' || entry.name === 'node_modules' ? [] : filesOf(path)
    return path.endsWith('.ts') && !path.includes('.test.') ? [path] : []
  })

describe('what is not there is said in one way', () => {
  it('the sentence decides, not the place that says it', () => {
    const named = new NotFoundError('Order not found.', 'Un altro modo di dirlo.')
    expect(new NotFoundError('Order not found.').words).toEqual({ en: 'Order not found.', it: 'L’ordine non si trova.' })
    expect(named.words).toEqual(new NotFoundError('Order not found.').words)
    // A sentence that is said in English only, everywhere, stays so; a new one brings its own.
    expect(new NotFoundError('Oven not found.').words).toBeUndefined()
    expect(new NotFoundError('Oven not found.', 'Il forno non si trova.').words).toEqual({ en: 'Oven not found.', it: 'Il forno non si trova.' })
  })

  it('no sentence has two Italians, or Italian at one place only, anywhere in the code', () => {
    const all = TREES.flatMap((tree) => filesOf(join(ROOT, tree))).map((path) => ({ path: relative(ROOT, path), source: readFileSync(path, 'utf8') }))
    const seen = all.filter(({ source }) => /NotFoundError|inWords|en:/.test(source)).map(({ path, source }) => read(path, source))
    const refusals = seen.flatMap((file) => file.refusals)
    expect(refusals.length).toBeGreaterThan(1000)
    const listed = [...refusals, ...seen.flatMap((file) => file.pairs)].filter((said) => said.it !== null && NOT_THERE[said.en] !== undefined && NOT_THERE[said.en] !== said.it)
    expect(listed, 'the Italian of these is another one than NOT_THERE has').toEqual([])
    const waysOf = (said: readonly Said[]): number => new Set(said.map((one) => one.it)).size
    const by = (key: (said: Said) => string, of: readonly Said[]): Said[][] => {
      const groups = new Map<string, Said[]>()
      for (const said of of) groups.set(key(said), [...(groups.get(key(said)) ?? []), said])
      return [...groups.values()]
    }
    const mixed = by((said) => said.en, refusals).filter((group) => NOT_THERE[group[0]!.en] === undefined && group[0]!.en !== ALONE && waysOf(group) > 1)
    expect(mixed.map((group) => group[0]!.en), 'these are said in more than one way: put them into NOT_THERE').toEqual([])
  }, 60_000)
})
