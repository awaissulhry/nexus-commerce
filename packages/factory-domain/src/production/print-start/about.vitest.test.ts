import { describe, expect, it } from 'vitest'
import { isAboutTheSame, lastWordFor, madeWith } from './about'
import type { AskedFile, DesignFacts, PrintingLine, Question, ShownDesign } from './fresh'

/** An order of two products, made up: A and B are drawings of the whole order, ONE and TWO came for one product each. */
const file = (name: string, from: string = name): AskedFile => ({ id: `asked-${name}`, keys: [`sha:${name}`, `id:asked-${name}`], from: [`id:asked-${name}`, `id:${from}`], goneAt: null, prints: true, picture: false })
const ask = (id: string, askedAt: number, files: readonly AskedFile[], over: Partial<Question> = {}): Question => ({ id, line: null, answer: 'YES', askedAt, at: askedAt + 1, files, ...over })
const page = (of: string, at: number): ShownDesign => ({ fileId: `page-of-${of}`, keys: [`sha:page-of-${of}`], at, page: { of: [`sha:${of}`, `id:${of}`], product: null }, several: false, seen: [] })
const line = (id: string, over: Partial<PrintingLine> = {}): PrintingLine => ({ id, product: id, addedAt: 0, productAt: null, shows: null, chosenAt: null, own: [], designs: [], cameFor: [], ...over })
const facts = (questions: readonly Question[], lines: readonly PrintingLine[] = [line('one'), line('two')], printed: DesignFacts['printed'] = []): DesignFacts => ({ questions: [...questions].sort((a, b) => b.askedAt - a.askedAt), picture: null, printed, lines })

describe('for which products a question is the last word', () => {
  it('a question about the whole order takes the place of the one before, for every product', () => {
    const both = facts([ask('a', 10, [file('A')]), ask('b', 20, [file('B')])])
    expect([lastWordFor(both, 'a'), lastWordFor(both, 'b')]).toEqual([[], ['one', 'two']])
  })
  it('a drawing for each product, asked one after the other: each keeps its own answer', () => {
    const each = facts([ask('1', 10, [file('ONE')]), ask('2', 20, [file('TWO')])], [line('one', { cameFor: ['id:ONE'] }), line('two', { cameFor: ['id:TWO'] })])
    expect([lastWordFor(each, '1'), lastWordFor(each, '2')]).toEqual([['one'], ['two']])
    expect([isAboutTheSame(each, '1', ['2']), isAboutTheSame(each, '1', []), isAboutTheSame(each, '1', ['2', '1'])]).toEqual([false, false, true])
  })
  it('a proof of one product takes only its place; a question without a file is about all it was asked on', () => {
    const proof = facts([ask('a', 10, [file('A')]), ask('p', 20, [], { line: 'two' })])
    expect([lastWordFor(proof, 'a'), lastWordFor(proof, 'p')]).toEqual([['one'], ['two']])
    expect(isAboutTheSame(proof, 'a', ['p'])).toBe(true)
    expect(isAboutTheSame(proof, 'a', ['nobody knows it'])).toBe(true)
  })
})

describe('what was made with the drawing of a question', () => {
  const both = ['one', 'two']
  it('nothing that was printed or cut before the customer was asked about it', () => {
    const now = facts([ask('a', 10, [file('A')]), ask('b', 30, [file('B')])], [line('one', { shows: page('A', 12) }), line('two', { shows: page('A', 12) })])
    const done = { prints: [{ at: 15, lines: both }], cuts: [{ line: 'one', at: 18 }] }
    expect(madeWith(now, 'b', done)).toEqual({ print: null, cut: [] })
    expect(madeWith(now, 'a', done)).toEqual({ print: { at: 15, lines: both }, cut: [{ line: 'one', since: 18 }] })
  })
  it('nor a product that had another drawing then: printed after the question, with the drawing before it', () => {
    const now = facts([ask('a', 10, [file('A')]), ask('b', 30, [file('B')])], [line('one', { shows: page('B', 32) }), line('two', { shows: page('A', 12) })])
    expect(madeWith(now, 'b', { prints: [{ at: 40, lines: both }], cuts: [{ line: 'two', at: 41 }, { line: 'one', at: 45 }, { line: 'one', at: 42 }] })).toEqual({ print: { at: 40, lines: ['one'] }, cut: [{ line: 'one', since: 42 }] })
  })
  it('a page that was put on the product later says nothing about the print before: said rather once too often', () => {
    const now = facts([ask('b', 30, [file('B')])], [line('one', { shows: page('C', 50) }), line('two')])
    expect(madeWith(now, 'b', { prints: [{ at: 40, lines: ['one'] }], cuts: [] }).print).toEqual({ at: 40, lines: ['one'] })
  })
  it('the whole drawing that went to the printer, when it is this one; the last print counts', () => {
    const printed = [{ at: 45, files: [['sha:B']] }, { at: 50, files: [['sha:A']] }]
    const now = facts([ask('b', 30, [file('B')])], [line('one', { shows: page('B', 32) }), line('two')], printed)
    expect(madeWith(now, 'b', { prints: [{ at: 40, lines: ['one'] }], cuts: [] }).print).toEqual({ at: 45, lines: [] })
    expect(madeWith(now, 'gone', { prints: [{ at: 40, lines: ['one'] }], cuts: [] })).toEqual({ print: null, cut: [] })
  })
})
