/** What a list of waiting questions shows after an answer, and that no page keeps lines beside it. Made-up numbers. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { afterAnswer, inPlace, linesNow, type How, type Newer } from './waitingList'

interface L { id: string; now: number; next: number; stamp: string; name?: string }
const l = (id: string, now = 600, next = 480, stamp = 'm.a'): L => ({ id, now, next, stamp }), HOW: How<L> = { same: (a, n) => a.now === n.now, take: (a, n) => ({ ...a, now: n.now, next: n.next, stamp: n.stamp }) }
/** A yes to a value that is another one by now: what the answer brings. */
const refused = (asked: L[], is: Record<string, [number, number]>, over: unknown) => afterAnswer(asked, (x) => (is[x.id] ? { ...x, now: is[x.id]![0], next: is[x.id]![1], stamp: 'm.b' } : null), over)

describe('after "changed since you looked"', () => {
  it('🔴 the list was not read again: the line has the numbers of the answer, so the next yes sends these', () => {
    const read = [l('a'), l('b')], r = refused(read, { a: [1300, 1040] }, read)
    expect(r.moved).toEqual(['a']); expect(r.lines).toEqual([l('a', 1300, 1040, 'm.b'), l('b')])
    expect(linesNow(read, read, r.newer, HOW)).toEqual([l('a', 1300, 1040, 'm.b'), l('b')])
  })
  it('🔴 a second change in between: the numbers of the last answer', () => {
    const read = [l('a')], one = refused(read, { a: [1300, 1040] }, read), two = refused(linesNow(read, read, one.newer, HOW), { a: [2000, 1600] }, read), newer: Newer<L> = { ...one.newer, ...two.newer }
    expect(linesNow(read, read, newer, HOW)).toEqual([l('a', 2000, 1600, 'm.b')])
  })
  it('🔴 read again after it: what the reading says; only the new number of a rule may be older there', () => {
    const read = [l('a')], { newer } = refused(read, { a: [1300, 1040] }, read), later = (x: L) => { const again = [x]; return linesNow(again, again, newer, HOW)[0] }
    expect(later(l('a', 1500, 1200, 'm.c'))).toEqual(l('a', 1500, 1200, 'm.c')); expect(later(l('a', 1300, 480))).toEqual(l('a', 1300, 1040, 'm.b'))
  })
  it('the rest of a line comes from the reading', () => { const read = [l('a')], { newer } = refused(read, { a: [1300, 1040] }, read); expect(linesNow([{ ...l('a'), name: 'new name' }], read, newer, HOW)[0]).toMatchObject({ name: 'new name', now: 1300 }) })
  it('one that did not move keeps its tick and its numbers', () => { const read = [l('a')]; expect(refused(read, {}, read)).toEqual({ lines: read, newer: {}, moved: [] }) })
})
describe('a list that was read again', () => {
  const a = l('a'), b = l('b'), c = l('c'), d = l('d')
  it('🔴 an answered line keeps its place, and one that is asked no more says so', () => expect(inPlace([a, c, d], [a, b, c], (id) => id === 'b')).toEqual([{ line: a, gone: false }, { line: b, gone: true }, { line: c, gone: false }, { line: d, gone: false }]))
  it('one that nobody answered here just goes', () => expect(inPlace([a, c], [a, b, c], () => false).map((x) => x.line.id)).toEqual(['a', 'c']))
})
describe('🔴 the source of the advertising pages', () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
  const all = files(root).map((f) => ({ f: relative(root, f), text: readFileSync(f, 'utf8') }))
  // `lineWith`, `askWith`: a line with the numbers of an answer.
  const draws = all.filter(({ text }) => /\b(?:lineWith|askWith|freshAsk)\(/.test(text.replace(/export (?:const|function) (?:lineWith|askWith|freshAsk)\b[^\n]*/g, '')))
  it('a page that draws the numbers of an answer asks this file what its list is now', () => {
    expect(draws.length).toBeGreaterThanOrEqual(3)
    expect(draws.filter(({ text }) => !/\blinesNow\(/.test(text) || !/\bafterAnswer\(/.test(text)).map(({ f }) => f)).toEqual([])
  })
  it('and keeps no lines beside it', () => expect(all.filter(({ f, text }) => f !== '_shared/waitingList.ts' && /\bsetFresh\(/.test(text)).map(({ f }) => f)).toEqual([]))
})
