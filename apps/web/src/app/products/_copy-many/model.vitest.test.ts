import { describe, expect, it } from 'vitest'
import { withWords } from '../[id]/edit/_studio/copy-markets/model'
import { canGo, countOf, firstTo, isOpen, jobsOf, leftLines, placeWords, planBody, putLook, questionsOf, readyItems, ticksAfter, ticksFor, withoutWritten, writesOf, type Look, type ManyItem, type ManyPlace, type ManyStart } from './model'

const item = (product: string, fact: string, more: Partial<ManyItem> = {}): ManyItem => ({ spot: 'EBAY:DE', fact, key: `${more.spot ?? 'EBAY:DE'}|${fact}|${product}`, state: 'NEW', open: false, label: fact, productIds: [product], sizes: 1, whole: true, was: '', value: 'X', from: 'X', note: null, list: null, long: false, max: null, ...more })
const place = (spot: string, language: string, products: number): ManyPlace => ({ spot, market: spot, name: spot, account: 'Shop', accountId: 'a', language, languageName: language, products })
const product = (id: string, at: string[]) => ({ id, name: `Jacket ${id}`, sku: id, photo: null, productIds: [], sizes: 1, at })
const start: ManyStart = { products: [product('p1', ['AMAZON:IT', 'EBAY:IT']), product('p2', ['EBAY:IT'])], places: [place('AMAZON:IT', 'it', 1), place('EBAY:IT', 'it', 2), place('AMAZON:CH', 'it', 0), place('EBAY:DE', 'de', 1)], from: 'EBAY:IT', gone: 0, aiProblem: null, last: null }
const word = (p: string, more: Partial<ManyItem> = {}) => item(p, 'material', { state: 'WORD', value: '', from: 'Pelle', list: 'L', ...more })
const looks: Look[] = [{ id: 'p1', items: [item('p1', 'style'), word('p1'), item('p1', 'season', { state: 'KEEPS', was: 'Winter' })], problem: null }, { id: 'p2', items: [word('p2'), word('p2', { spot: 'AMAZON:DE', key: 'AMAZON:DE|material|p2' })], problem: null }]

describe('Copy to other markets, many products', () => {
  it('🔴 starts with places of the same language where something is listed; never one that would only get drafts', () => {
    expect([firstTo(start, 'EBAY:IT'), firstTo(start, 'EBAY:DE')]).toEqual([['AMAZON:IT'], []])
    expect(canGo(start, 'AMAZON:IT').map((p) => p.id)).toEqual(['p1'])
    expect(start.places.map((p) => placeWords(p, 2))).toEqual(['1 of 2 listed there, the others get a draft', 'all 2 are listed there', 'not listed yet: they get drafts', '1 of 2 listed there, the others get a draft'])
    expect(planBody(start.products[0], start.places, { from: 'EBAY:IT', to: ['EBAY:DE'], onlyEmpty: true, texts: false })).toMatchObject({ many: true, from: 'EBAY:IT', account: 'a', to: ['EBAY:DE'] })
  })
  it('🔴 one word is asked once for all products that say the same, and never for another place', () => {
    const questions = questionsOf(looks)
    expect(questions.map((q) => [q.spot, q.from, q.products])).toEqual([['EBAY:DE', 'Pelle', ['p1', 'p2']], ['AMAZON:DE', 'Pelle', ['p2']]])
    const [q] = questions, ticks = ticksFor(new Set(), q, 'leder')
    expect([...ticks]).toEqual(['EBAY:DE|material|p1', 'EBAY:DE|material|p2'])
    expect(jobsOf(looks, ticks, { [q.key]: 'leder' }).map((j) => [j.look.id, j.writes])).toEqual([['p1', [{ spot: 'EBAY:DE', fact: 'material', productIds: ['p1'], value: 'leder', was: '' }]], ['p2', [{ spot: 'EBAY:DE', fact: 'material', productIds: ['p2'], value: 'leder', was: '' }]]])
    expect([...ticksFor(ticks, q, '')]).toEqual([])
    expect([isOpen(q, {}), isOpen(q, { [q.key]: 'leder' })]).toEqual([true, false])
  })
  it('🔴 the AI fills only what is still empty: a word typed meanwhile stays', () => {
    expect(withWords({ a: 'Leder', b: ' ' }, { a: 'Kunstleder', b: 'Wolle', c: 'Seide', d: '' })).toEqual({ typed: { a: 'Leder', b: 'Wolle', c: 'Seide' }, taken: ['b', 'c'] })
  })
  it('🔴 a tick stays only on a value that still says the same after it was read again; other products keep theirs', () => {
    const before = [item('p1', 'style'), item('p1', 'fit')], now = [item('p1', 'style'), item('p1', 'fit', { was: 'Slim', state: 'REPLACES' })]
    expect([...ticksAfter(new Set(['EBAY:DE|style|p1', 'EBAY:DE|fit|p1', 'EBAY:DE|style|p9']), before, now)].sort()).toEqual(['EBAY:DE|style|p1', 'EBAY:DE|style|p9'])
  })
  it('🔴 what is left out can never be written, ticked or not; each reason stands once with its fields', () => {
    const look: Look = { id: 'p', problem: null, items: [item('p', 'a', { state: 'SAME', was: 'X' }), item('p', 'b', { state: 'LOCKED', note: 'It is locked' }), item('p', 'c', { state: 'NONE', note: 'eBay DE has no such field' }), item('p', 'd', { state: 'NONE', note: 'eBay DE has no such field' }), item('p', 'e', { state: 'LANGUAGE', value: '', from: 'x'.repeat(301), note: 'A long text: write it in AI texts' })] }
    expect(writesOf(look, new Set(look.items.map((i) => i.key)), {})).toEqual([])
    expect(leftLines(look.items, 'EBAY:DE')).toEqual(['a: the same already', 'b: It is locked', 'c, d: eBay DE has no such field', 'e: A long text: write it in AI texts'])
    expect([readyItems([look]), questionsOf([look])]).toEqual([[], []])
  })
  it('counts what goes, and takes away what was written; a product read again keeps its line', () => {
    const ticks = new Set(['EBAY:DE|style|p1'])
    expect(countOf(looks, ticks, {})).toEqual({ values: 1, products: 1 })
    expect(withoutWritten(looks[0], writesOf(looks[0], ticks, {})).items.map((i) => i.fact)).toEqual(['material', 'season'])
    expect(putLook(looks, { id: 'p1', items: [], problem: 'No answer' }).map((l) => [l.id, l.problem])).toEqual([['p1', 'No answer'], ['p2', null]])
  })
})
