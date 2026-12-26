/** What a list of waiting questions shows after an answer, and that no page keeps lines beside it. Made-up numbers. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { afterAnswer, inPlace, keeper, linesNow, sameCard, type How } from './waitingList'

interface L { id: string; now: number; next: number; stamp: string; name?: string; read?: object }
/** One reading of the server: its objects are new ones each time, and every list of a page is made of them. */
const reading = (now = 600, next = 480, stamp = 'm.a') => { const items = ['a', 'b', 'c'].map((id) => ({ id })); return () => items.map((read): L => ({ read, id: read.id, now, next, stamp })) }
const HOW: How<L> = { same: (a, n) => a.now === n.now, take: (a, n) => ({ ...a, now: n.now, next: n.next, stamp: n.stamp }) }, of = (x: L | undefined) => x && [x.now, x.next, x.stamp]
/** A yes to a value that is another one by now: what the answer brings. */
const refused = (asked: L[], is: Record<string, [number, number]>) => afterAnswer(asked, (x) => (is[x.id] ? { ...x, now: is[x.id]![0], next: is[x.id]![1], stamp: 'm.b' } : null))

describe('after "changed since you looked"', () => {
  it('🔴 the list was not read again: the line has the numbers of the answer, so the next yes sends these', () => {
    const lines = reading(), r = refused(lines(), { a: [1300, 1040] })
    expect(r.moved).toEqual(['a']); expect(r.lines.map(of)).toEqual([[1300, 1040, 'm.b'], [600, 480, 'm.a'], [600, 480, 'm.a']])
    expect(linesNow(lines(), r.newer, HOW).map(of)).toEqual([[1300, 1040, 'm.b'], [600, 480, 'm.a'], [600, 480, 'm.a']])
  })
  it('🔴 a search, a filter, another tab, the window of a rule: new arrays of new lines, but the same reading, so the numbers of the answer stand', () => {
    const lines = reading(), { newer } = refused(lines().filter((x) => x.id === 'a'), { a: [1300, 1040] })
    for (const list of [lines().filter((x) => x.id !== 'b'), [...lines()].reverse(), lines().slice(0, 1), lines().map((x) => ({ ...x, name: 'drawn again' }))]) expect(of(linesNow(list, newer, HOW).find((x) => x.id === 'a'))).toEqual([1300, 1040, 'm.b'])
  })
  it('🔴 two lists of one reading are asked in one drawing: both have them, whichever came last', () => { const lines = reading(), { newer } = refused(lines(), { a: [1300, 1040] }); expect([linesNow(lines(), newer, HOW), linesNow(lines().slice(0, 1), newer, HOW), linesNow(lines(), newer, HOW)].map((x) => of(x[0]))).toEqual([[1300, 1040, 'm.b'], [1300, 1040, 'm.b'], [1300, 1040, 'm.b']]) })
  it('🔴 a window that was closed and opened again still has them', () => { const kept = keeper<L>(), lines = reading(); kept.add(refused(lines(), { a: [1300, 1040] }).newer); kept.add(refused(lines(), { b: [900, 720] }).newer); expect(linesNow(lines(), kept.now(), HOW).map((x) => x.now)).toEqual([1300, 900, 600]) })
  it('🔴 a second change in between: the numbers of the last answer', () => {
    const lines = reading(), one = refused(lines(), { a: [1300, 1040] }), two = refused(linesNow(lines(), one.newer, HOW), { a: [2000, 1600] })
    expect(of(linesNow(lines(), { ...one.newer, ...two.newer }, HOW)[0])).toEqual([2000, 1600, 'm.b'])
  })
  it('🔴 read again after it: what the reading says; only the new number of a rule may be older there', () => {
    const { newer } = refused(reading()(), { a: [1300, 1040] })
    expect(of(linesNow(reading(1500, 1200, 'm.c')(), newer, HOW)[0])).toEqual([1500, 1200, 'm.c']); expect(of(linesNow(reading(1300, 480)(), newer, HOW)[0])).toEqual([1300, 1040, 'm.b'])
  })
  it('🔴 the rule looked again and asks for something else, over the same value of now: the reading is right, not the older answer', () => {
    const how: How<L> = { ...HOW, same: (x, n) => x.now === n.now && sameCard(x.stamp, n.stamp) }, { newer } = refused(reading(600, 480, 'm.b')(), { a: [1300, 1040] })
    expect(of(linesNow(reading(1300, 1430, 'm.d')(), newer, how)[0])).toEqual([1300, 1430, 'm.d']); expect(of(linesNow(reading(1300, 480, 'm.b')(), newer, how)[0])).toEqual([1300, 1040, 'm.b'])
    expect([sameCard('a', 'b'), sameCard('a', 'a'), sameCard(null, 'a'), sameCard('a', undefined)]).toEqual([false, true, true, true])
  })
  it('the rest of a line comes from the reading; one that did not move keeps its tick', () => { const lines = reading(), { newer } = refused(lines(), { a: [1300, 1040] }); expect(linesNow(lines().map((x) => ({ ...x, name: 'new name' })), newer, HOW)[0]).toMatchObject({ name: 'new name', now: 1300 }); expect(refused(lines(), {})).toEqual({ lines: lines(), newer: {}, moved: [] }) })
  it('a line that does not name its reading is judged by the value of now alone', () => { const { newer } = refused([{ id: 'a', now: 600, next: 480, stamp: 'm.a' }], { a: [1300, 1040] }); expect(of(linesNow([{ id: 'a', now: 600, next: 480, stamp: 'm.a' }], newer, HOW)[0])).toEqual([600, 480, 'm.a']) })
})
describe('a list that was read again', () => {
  const [a, b, c] = reading()() as [L, L, L], d: L = { ...a, id: 'd' }
  it('🔴 an answered line keeps its place, and one that is asked no more says so', () => expect(inPlace([a, c, d], [a, b, c], (id) => id === 'b')).toEqual([{ line: a, gone: false }, { line: b, gone: true }, { line: c, gone: false }, { line: d, gone: false }]))
  it('one that nobody answered here just goes', () => expect(inPlace([a, c], [a, b, c], () => false).map((x) => x.line.id)).toEqual(['a', 'c']))
})
describe('🔴 the source of the advertising pages', () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
  const all = files(root).map((f) => ({ f: relative(root, f), text: readFileSync(f, 'utf8') }))
  // `lineWith`, `askWith`: a line with the numbers of an answer.
  // On Suggestions `send.ts` reads the answer and hands the question with its new numbers on (`Told.fresh`); its list is `useQuestions.ts`, for the AI goals too.
  const draws = all.filter(({ f, text }) => (f !== 'suggestions/send.ts' && /\b(?:lineWith|askWith|freshAsk)\(/.test(text.replace(/export (?:const|function) (?:lineWith|askWith|freshAsk)\b[^\n]*/g, ''))) || f === 'suggestions/useQuestions.ts')
  it('a page that draws the numbers of an answer asks this file what its list is now', () => {
    expect(draws.length).toBeGreaterThanOrEqual(3)
    expect(draws.filter(({ text }) => !/\blinesNow\(/.test(text) || !/\bafterAnswer\(/.test(text)).map(({ f }) => f)).toEqual([])
  })
  it('each line that is made of an answer of the server names its object there', () => {
    const makers = ['rules-automation/_rules/waitingModel.ts', 'rules-automation/_rules/asks.ts', 'rules-automation/_money/asks.ts', 'rules-automation/keyword-harvest/harvestAsks.ts', 'campaigns/_one/waiting.ts', 'suggestions/useQuestions.ts']
    expect(makers.filter((m) => !/\bread: (?:s|p|r|a\.read|a|c)\b/.test(all.find(({ f }) => f === m)?.text ?? ''))).toEqual([])
  })
  it('and the card of a rule is compared by its stamp too', () => expect(all.filter(({ f, text }) => f !== '_shared/waitingList.ts' && /: How<AskLine> = |: How<Ask_> = /.test(text) && !/sameCard\(/.test(text)).map(({ f }) => f)).toEqual([]))
  it('and keeps no lines beside it', () => expect(all.filter(({ f, text }) => f !== '_shared/waitingList.ts' && /\bsetFresh\(/.test(text)).map(({ f }) => f)).toEqual([]))
})
