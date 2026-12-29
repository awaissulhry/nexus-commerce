/**
 * Every box with − and + of the ads, in one table: what a person types stays as it is typed, what cannot be sent says why, the page
 * holds nothing of it, and its button is held. The table knows every place: a new one, or another least or most, is red until it
 * stands here.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { act, createElement, useState } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { smallPage, type SmallElement } from '@/lib/testing/small-dom'
import { typedNumber, type Bounds } from './percentBox'

const ROOT = join(__dirname, '..'), code = (f: string) => readFileSync(join(ROOT, f), 'utf8')
const MAKER = '_parts/MakerPage.tsx', PCT = { unit: '%' }
interface Place {
  file: string; name: string; /** As it stands in the code: least · most · step. */ code: string
  /** The same as numbers; where the code has a variable, one that is possible. */ box: Bounds
  start: number; good: [typed: string, told: number]; bad: Array<[typed: string, why: string]>
  /** Who holds the button; null: nothing is sent from there, or it saves by itself only what it is told. */ held: readonly string[] | null
}
const rate = { box: { min: 2, max: 100, step: 0.5, ...PCT }, start: 8, good: ['12', 12] as [string, number], bad: [['1', 'At least 2%'], ['1000', 'At most 100%'], ['0,45', 'One digit after the point at most']] as Array<[string, string]>, code: '2 · 100 · 0.5' }
const more = { box: { min: 0, max: 900, step: 5, ...PCT }, start: 150, good: ['300', 300] as [string, number], bad: [['1000', 'At most 900%'], ['0,45', 'Only whole numbers']] as Array<[string, string]> }
const PLACES: Place[] = [
  { ...rate, file: 'campaigns/_one/windows/AddListingsWindow.tsx', name: 'Rate', held: ['campaigns/_one/windows/AddListingsWindow.tsx'] },
  { ...rate, file: 'campaigns/_manager/windows/EbayWindows.tsx', name: 'Rate', held: ['campaigns/_manager/windows/EbayWindows.tsx'] },
  { ...rate, file: 'campaigns/_manager/windows/EbayWindows.tsx', name: 'Rate', held: ['campaigns/_manager/windows/EbayWindows.tsx'] },
  { ...rate, file: 'campaigns/_one/Settings.tsx', name: 'Never over', held: ['campaigns/_one/Settings.tsx'] },
  { ...rate, file: 'campaigns/_one/Settings.tsx', name: 'Rate for all', held: ['campaigns/_one/Settings.tsx'] },
  { ...rate, file: 'create/ebay/General.tsx', name: 'Never over', held: [MAKER] },
  { file: 'create/ebay/General.tsx', name: 'Part of what a sale earns', code: '5 · 100 · 5', box: { min: 5, max: 100, step: 5, ...PCT }, start: 40, good: ['25', 25], bad: [['2', 'At least 5%'], ['101', 'At most 100%']], held: [MAKER] },
  { file: 'create/simple/SimpleMaker.tsx', name: 'Budget a day', code: '4 · 500 · 1', box: { min: 4, max: 500, step: 1, unit: '€' }, start: 12, good: ['20', 20], bad: [['2', 'At least €4'], ['501', 'At most €500'], ['20,5', 'Only whole numbers']], held: [MAKER] },
  { file: '_parts/OwnNumber.tsx', name: 'Your own number, in percent', code: 'min · max · ', box: { min: 5, max: 300, ...PCT }, start: 20, good: ['30', 30], bad: [['3', 'At least 5%'], ['301', 'At most 300%'], ['0.45', 'Only whole numbers']], held: ['_overview/_windows/GoalWindow.tsx', 'products/_one/MoneyTab.tsx', MAKER] },
  { file: 'campaigns/_one/PageOne.tsx', name: 'How much of page one you want for', code: '0 · 100 · 5', box: { min: 0, max: 100, step: 5, ...PCT }, start: 20, good: ['30', 30], bad: [['300', 'At most 100%']], held: null },
  { file: 'campaigns/_one/PageOne.tsx', name: 'How much you want for', code: '5 · 100 · 5', box: { min: 5, max: 100, step: 5, ...PCT }, start: 40, good: ['30', 30], bad: [['3', 'At least 5%'], ['300', 'At most 100%']], held: ['campaigns/_one/PageOne.tsx'] },
  { ...more, code: '0 · 900 · 5', file: 'campaigns/_one/Settings.tsx', name: 'words', held: ['campaigns/_one/Settings.tsx'] },
  { ...more, code: '0 · 900 · 5', file: 'campaigns/_manager/windows/ChangeWindow.tsx', name: '${words}, percent', held: ['campaigns/_manager/windows/ChangeWindow.tsx'] },
  { ...more, code: '0 · 900 · 5', file: 'rules-automation/placement/_parts/PlaceWindow.tsx', name: '${p.name}, percent', held: ['rules-automation/placement/_parts/PlaceWindow.tsx'] },
  { ...more, code: '0 · 900 · 5', file: 'rules-automation/placement/_parts/Send.tsx', name: '${p.name}, percent', held: ['rules-automation/placement/_parts/Send.tsx'] },
  { ...more, code: 'LIMITS.place[0] · LIMITS.place[1] · 5', file: 'rules-automation/dayparting/_parts/LevelForm.tsx', name: '${p.name}, plus percent', held: [MAKER, 'rules-automation/dayparting/_parts/AllLevels.tsx'] },
  { file: 'rules-automation/dayparting/_parts/LevelForm.tsx', name: 'Bids plus or minus percent', code: 'LIMITS.pct[0] · LIMITS.pct[1] · 5', box: { min: -90, max: 300, step: 5, ...PCT }, start: 10, good: ['-20', -20], bad: [['-', 'Type a number'], ['-91', 'At least -90%'], ['301', 'At most 300%']], held: [MAKER, 'rules-automation/dayparting/_parts/AllLevels.tsx'] },
  { file: 'rules-automation/control-room/_room/HelperWindow.tsx', name: 'Its place in the order', code: '1 · 999 · ', box: { min: 1, max: 999 }, start: 100, good: ['20', 20], bad: [['0', 'At least 1'], ['1000', 'At most 999']], held: ['rules-automation/control-room/_room/HelperWindow.tsx'] },
  { file: 'budget-manager/_month/DaysCard.tsx', name: 'Part of what is left', code: '0 · 100 · 1', box: { min: 0, max: 100, step: 1, decimals: 1, ...PCT }, start: 3.2, good: ['4,5', 4.5], bad: [['101', 'At most 100%'], ['0,45', 'One digit after the point at most']], held: ['budget-manager/_month/MonthWindow.tsx', 'budget-manager/_month/OtherMonth.tsx'] },
  { file: 'budget-manager/_pools/PoolMaker.tsx', name: 'Part of ${c.line.name}', code: '0 · 100 · 5', box: { min: 0, max: 100, step: 5, ...PCT }, start: 50, good: ['35', 35], bad: [['101', 'At most 100%']], held: [MAKER] },
  { file: 'budget-manager/_camps/AllBids.tsx', name: 'Percent', code: '-95 · 300 · 5', box: { min: -95, max: 300, step: 5, ...PCT }, start: -10, good: ['-20', -20], bad: [['-', 'Type a number'], ['-96', 'At least -95%'], ['301', 'At most 300%']], held: ['budget-manager/_camps/AllBids.tsx'] },
  { file: 'budget-manager/_camps/MoveMoney.tsx', name: 'How much a day', code: '1 · most · 1', box: { min: 1, max: 35, step: 1, unit: '€' }, start: 3, good: ['20', 20], bad: [['0', 'At least €1'], ['100', 'At most €35']], held: ['budget-manager/_camps/MoveMoney.tsx'] },
  { file: 'products/_one/MoneyTab.tsx', name: 'Price to try', code: '1 · Math.round(was * 3) · was > 60 ? 5 : 1', box: { min: 1, max: 90, step: 1, decimals: 2, unit: '€' }, start: 30, good: ['29,90', 29.9], bad: [['0', 'At least €1'], ['100', 'At most €90']], held: null },
  { file: 'suggestions/AskOne.tsx', name: 'New value', code: 'eur ? 0.01 : 0 · eur ? 100_000 : 900 · !eur ? 5 : a.does === \'budget\' ? 0.5 : 0.01', box: { min: 0.01, max: 100_000, step: 0.01, decimals: 2, unit: '€' }, start: 0.35, good: ['0,45', 0.45], bad: [['0', 'At least €0.01'], ['0,456', 'Two digits after the point at most'], ['100001', 'At most €100000']], held: ['suggestions/AskOne.tsx'] },
]

describe('what a text in the box is', () => {
  it('a comma is a point', () => { expect([typedNumber('0,45', { step: 0.01 }), typedNumber('0.45', { step: 0.01 })]).toEqual([{ n: 0.45, why: null }, { n: 0.45, why: null }]) })
  it('on its way to a number with a comma it is the number', () => { expect(typedNumber('12,', { step: 0.5 })).toEqual({ n: 12, why: null }) })
  it('a zero at the end is no digit more', () => { expect(typedNumber('8,50', { step: 0.5 })).toEqual({ n: 8.5, why: null }) })
  it('empty, a word, two numbers', () => { expect(['', ' ', '15x', '1 5', '1,2,3'].map((t) => typedNumber(t, {}).why)).toEqual(['Type a number', 'Type a number', 'Only a number', 'Only a number', 'Only a number']) })
})

describe('every place with such a box', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
  const all = files(ROOT).map((f) => relative(ROOT, f))
  /** The words between `name={` and its closing brace. */
  const attr = (tag: string, name: string): string => { const i = tag.indexOf(` ${name}={`); if (i < 0) return ''; let n = 1, j = i + name.length + 3; const from = j; for (; n; j++) n += tag[j] === '{' ? 1 : tag[j] === '}' ? -1 : 0; return tag.slice(from, j - 1) }
  const tags = (f: string): string[] => code(f).split('<PercentStepper').slice(1).map((s) => ` ${s.slice(0, s.indexOf('/>'))}`)
  it('takes this box, never the shared one bare', () => { expect(all.filter((f) => /\bNumberStepper\b/.test(code(f)))).toEqual(['_parts/PercentStepper.tsx']) })
  it('stands in the table, with the least, the most and the step of its code', () => {
    const here = all.filter((f) => f !== '_parts/PercentStepper.tsx').flatMap((f) => tags(f).map((t) => `${f}: ${attr(t, 'min')} · ${attr(t, 'max')} · ${attr(t, 'step')}`)).sort()
    expect(here).toEqual(PLACES.map((p) => `${p.file}: ${p.code}`).sort())
    for (const p of PLACES) expect(tags(p.file).some((t) => t.includes('aria-label') && t.includes(p.name)), `${p.file}: ${p.name}`).toBe(true)
  })
  it.each(PLACES.filter((p) => p.held).flatMap((p) => p.held!.map((h) => [p.file, p.name, h])))('%s, “%s”: the button in %s is held by it', (_file, _name, holder) => {
    expect(code(holder)).toMatch(/<BoxesOf boxes=\{boxes\}>/); expect(code(holder)).toMatch(/boxes\.why/)
  })
})

describe('typed letter by letter', () => {
  let doc: ReturnType<typeof smallPage>['document']
  // `oninput` in the page is how React sees that a browser tells of each letter.
  beforeAll(() => { doc = smallPage('http://localhost:3000/marketing/ads').document; (doc as unknown as { oninput: null }).oninput = null })
  /** The page of a person: it holds the number, and its button is held by the box. */
  async function open(p: Place) {
    const { createRoot } = await import('react-dom/client'), { PercentStepper } = await import('./PercentStepper'), { BoxesOf, useBoxes } = await import('./boxes')
    const now = { page: p.start as number, held: null as string | null, set: (_: number) => {} }, { min, max, step, decimals, unit } = p.box
    function Page() {
      const boxes = useBoxes(), [v, setV] = useState(p.start); now.page = v; now.held = boxes.why; now.set = setV
      return createElement(BoxesOf, { boxes, children: createElement(PercentStepper, { value: v, onChange: setV, min, max, step, decimals, unit, 'aria-label': 'box' }) })
    }
    doc.body.replaceChildren(); const at = doc.body.appendChild(doc.createElement('div')), root = createRoot(at as unknown as Element)
    await act(async () => { root.render(createElement(Page)) })
    const box = () => at.querySelector('input') as SmallElement, fire = async (type: string) => { await act(async () => { box().dispatchEvent(new (globalThis as unknown as { Event: new (t: string) => Event }).Event(type) as never) }) }
    const write = async (text: string) => { box().value = text; await fire('input') }
    const type = async (text: string) => { const seen: string[] = []; for (let i = 1; i <= text.length; i++) { await write(text.slice(0, i)); seen.push(box().value) } return seen }
    await fire('focusin')
    return { now, box, type, write, leave: () => fire('focusout'), press: async (which: 'inc' | 'dec') => { await act(async () => { at.querySelector(`button.${which}`)!.click() }) }, close: async () => { await act(async () => { root.unmount() }) } }
  }
  const letters = (t: string) => [...t].map((_, i) => t.slice(0, i + 1))

  it.each(PLACES.map((p) => [`${p.file.split('/').pop()} · ${p.name}`, p] as const))('%s', async (_name, p) => {
    const x = await open(p)
    // the good one: each digit stands as it was typed, and the page has it at the end
    expect(await x.type(p.good[0])).toEqual(letters(p.good[0])); expect([x.now.page, x.now.held]).toEqual([p.good[1], null])
    await x.close()
    for (const [text, why] of [...p.bad, ['', 'Type a number'], ['7x', 'Only a number']] as Array<[string, string]>) {
      const y = await open(p)
      if (text) expect(await y.type(text), text).toEqual(letters(text)); else { await y.type('3'); await y.write(''); expect(y.box().value).toBe('') }
      // held with the reason, and the page has the number of before: no part of the new one
      expect([text, y.now.held, y.now.page]).toEqual([text, why, p.start])
      expect([y.box().getAttribute('aria-invalid'), y.box().getAttribute('aria-description'), y.box().parentElement!.className.includes('ads-badnum')]).toEqual(['true', why, true])
      await y.leave(); expect([y.box().value, y.now.held, y.now.page], `${text}: left`).toEqual([text, why, p.start])
      // corrected, everything is free again
      await y.write(p.good[0]); expect([y.box().value, y.now.held, y.now.page]).toEqual([p.good[0], null, p.good[1]])
      await y.close()
    }
  })
  it('“0,45” and “0.45” are the same price', async () => {
    const ask = PLACES.at(-1)!
    for (const t of ['0,45', '0.45']) { const x = await open(ask); expect(await x.type(t)).toEqual(letters(t)); expect([x.now.page, x.now.held]).toEqual([0.45, null]); await x.close() }
  })
  it('− and + go on from the number that stands there, and stay inside', async () => {
    const x = await open(PLACES[0]!)
    await x.type('1'); expect(x.now.held).toBe('At least 2%'); await x.press('inc'); expect([x.box().value, x.now.page, x.now.held]).toEqual(['2', 2, null])
    await x.press('dec'); expect(x.now.page).toBe(2); await x.close()
  })
  it('another number of the page takes the place of a wrong text', async () => {
    const x = await open(PLACES[0]!)
    await x.write(''); expect(x.now.held).toBe('Type a number'); await act(async () => { x.now.set(15) }); expect([x.box().value, x.now.held]).toEqual(['15', null]); await x.close()
  })
  it('a box that goes away holds nothing any more, and leaves the number of before', async () => {
    const x = await open(PLACES[0]!)
    await x.type('30'); await x.write('3'); await x.write(''); expect(x.now.page).toBe(8); await x.close(); vi.restoreAllMocks()
  })
})
