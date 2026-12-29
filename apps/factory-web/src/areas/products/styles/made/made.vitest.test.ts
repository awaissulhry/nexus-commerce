import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { leftKeys, render, textOf } from '../../../../lib/record-thread/parts/testing'
import type { BomView } from '../api'
import { actions, base, bom, changed, departments, draft, facts, look, model, old, plain, routing, started } from './fixtures'
import { added, amountOf, byColourOf, changesOf, knownStops, moved, mustBeSeen, NO_CHANGE, orderCount, placed, PRODUCT_COLOUR, refusedBecause, rowColourOf, sameRoute, savedWords, saveOut, swapOf, takesIt, taken, ticksOut, tilesOf, usualColour, usualRoute, without, wrongRows, type Tile } from './model'
import { mayTick, STAY_WHYS } from '@nexus/factory-domain/product/save-and-use/rules'
import { MadeView, type MadeModel } from './view/MadeView'

/** "How it is made": the rules of the page (./model.ts) and the page as it is drawn. Every name is made up. */

const nos = (tiles: readonly Tile[]) => tiles.map((one) => Number(one.departmentId.slice(1)))
const at = { revisionId: 'r1', version: 3 }

describe('the route', () => {
  it('a step nobody here makes locks the page’s route; the full list changes it', () => {
    expect(tilesOf(routing)).toEqual(base)
    expect(tilesOf({ steps: [...routing.steps, { ...routing.steps[0]!, department: null }] })).toBeNull()
    expect(tilesOf(null)).toBeNull()
  })

  it('moves one place, to a place, and never over the end', () => {
    expect(nos(moved(base, 's2', 1))).toEqual([1, 4, 2, 5, 6])
    expect(nos(moved(base, 's2', -1))).toEqual([2, 1, 4, 5, 6])
    expect(moved(base, 's1', -1)).toBe(base)
    expect(moved(base, 's6', 1)).toBe(base)
    expect(nos(placed(base, 's6', 0))).toEqual([6, 1, 2, 4, 5])
    expect(nos(placed(base, 's1', 4))).toEqual([2, 4, 5, 6, 1])
    expect(placed(base, 'nobody', 1)).toBe(base)
  })

  it('a new department stands where it does in a usual route, in whatever order they are pressed; nothing stands behind Packing', () => {
    expect(nos(added(base, 'd3', 'new-1', departments))).toEqual([1, 2, 3, 4, 5, 6])
    expect(nos(added([], 'd6', 'new-1', departments))).toEqual([6])
    for (const order of [[1, 2, 3, 4, 5, 6], [6, 5, 4, 3, 2, 1], [6, 1, 2, 3, 4, 5], [4, 2, 6, 1, 5, 3]])
      expect(nos(order.reduce<Tile[]>((route, no) => added(route, `d${no}`, `new-${no}`, departments), []))).toEqual([1, 2, 3, 4, 5, 6])
    // One the factory gave a place of its own goes in there; one that has none yet (behind Packing) before Quality; one that is there comes in again behind itself.
    const design = departments.find((one) => one.no === 8)!
    const own = [design, ...departments.filter((one) => one !== design)]
    expect(nos(added(base, 'd8', 'new-1', own))).toEqual([8, 1, 2, 4, 5, 6])
    expect(nos(added(base, 'd8', 'new-1', [...own.slice(1, 4), design, ...own.slice(4)]))).toEqual([1, 2, 8, 4, 5, 6])
    expect(nos(added(base, 'd8', 'new-1', departments))).toEqual([1, 2, 4, 8, 5, 6])
    expect(nos(added(base, 'd2', 'new-1', departments))).toEqual([1, 2, 2, 4, 5, 6])
    expect(nos(added(moved(base, 's2', 1), 'd6', 'new-1', departments))).toEqual([1, 4, 2, 5, 6, 6])
    expect(nos(added(placed(base, 's4', 4), 'd5', 'new-1', departments))).toEqual([1, 2, 5, 6, 4, 5])
    expect(nos(without(base, 's4'))).toEqual([1, 2, 5, 6])
  })

  it('the usual route: the open ones of the six from Pattern to Packing, in the factory’s order', () => {
    const closed = departments.map((one) => (one.no === 3 ? { ...one, closed: true } : one))
    expect(usualRoute(closed)).toEqual(['d1', 'd2', 'd4', 'd5', 'd6'].map((departmentId) => ({ departmentId })))
    expect(sameRoute(taken(base, usualRoute(closed), String), base)).toBe(true)
    expect(usualRoute([])).toEqual([])
  })

  it('minutes on a tile: said, sent with the whole route, and nothing else of it moves', () => {
    const withOwn: Tile[] = base.map((one) => (one.stepId === 's2' ? { ...one, minutes: '25' } : one))
    const own = { ...facts, routing: { ...routing, steps: routing.steps.map((step) => (step.id === 's2' ? { ...step, standardMinutes: '25' } : step)) } }
    expect(tilesOf(own.routing)).toEqual(withOwn)
    const typed = draft({ minutes: { s2: '25,0', s4: '180', s5: ' ' } })
    // The same again and an empty field are nothing new.
    expect(changesOf(typed, own)).toEqual([{ key: 'change.minutes', params: { name: 'D4', minutes: '180 min' } }])
    expect(saveOut(typed, own, at, true)).toEqual({ ...at, use: true, route: base.map((one) => ({ stepId: one.stepId, departmentId: one.departmentId, ...(one.stepId === 's4' ? { minutes: '180' } : {}) })) })
    expect(saveOut(draft({ minutes: { s2: '25' } }), own, at, true)).toEqual({ ...at, use: true })
    // A new department goes with the minutes typed on it.
    expect(saveOut(draft({ route: added(base, 'd3', 'new-1', departments), minutes: { 'new-1': '12,5' } }), facts, at, true).route![2]).toEqual({ departmentId: 'd3', minutes: '12.5' })
    expect(wrongRows(draft({ minutes: { s2: 'much', s4: '0', s5: '' } }))).toEqual(['s2', 's4'])
    // Taken out, nothing of it is on the page any more: it holds nothing back.
    expect(wrongRows(draft({ route: without(base, 's2'), minutes: { s2: 'much', s4: '0' } }))).toEqual(['s4'])
    expect(wrongRows(draft({ out: [plain.id], amounts: { [plain.id]: 'much' }, sizes: { [plain.id]: { M: 'much' } } }))).toEqual([])
  })

  it('a ready route keeps the step of every department that was there, each once', () => {
    const next = taken(base, [{ departmentId: 'd1', minutes: '9' }, { departmentId: 'd3', minutes: '12.5' }, { departmentId: 'd4' }, { departmentId: 'd4', minutes: '0' }, { departmentId: 'd6' }], (index) => `new-${index}`)
    expect(next.map((one) => one.stepId)).toEqual(['s1', null, 's4', null, 's6'])
    // A new one brings the ready route's minutes; one that was there keeps its own; 0 is no minutes.
    expect(next.map((one) => one.minutes)).toEqual([undefined, '12.5', undefined, undefined, undefined])
    expect(saveOut(draft({ route: next }), facts, at, true).route).toEqual([{ stepId: 's1', departmentId: 'd1' }, { departmentId: 'd3', minutes: '12.5' }, { stepId: 's4', departmentId: 'd4' }, { departmentId: 'd4' }, { stepId: 's6', departmentId: 'd6' }])
    expect(sameRoute(taken(base, ['d1', 'd2', 'd4', 'd5', 'd6'].map((departmentId) => ({ departmentId })), String), base)).toBe(true)
  })
})

describe('the changes', () => {
  it('nothing typed, or the same typed again, is no change and sends nothing', () => {
    expect(changesOf(NO_CHANGE, facts)).toEqual([])
    const same = draft({ route: [...base], amounts: { [plain.id]: `${plain.qty}0`.includes('.') ? `${plain.qty}0` : plain.qty } })
    expect(changesOf(same, facts)).toEqual([])
    expect(saveOut(same, facts, at, true)).toEqual({ ...at, use: true })
  })

  it('says each in a few words and sends only what changed', () => {
    const other = bom.lines.find((line) => line.id !== plain.id && !line.isMain)!
    const change = draft({ route: added(without(base, 's4'), 'd3', 'new-1', departments), amounts: { [plain.id]: '7,25' }, out: [other.id], add: [{ key: 'new-2', itemId: 'i9', name: 'Made-up thread', qty: '3', uom: 'M', placement: ' back ', colour: null }] })
    expect(changesOf(change, facts).map((one) => one.key)).toEqual(['change.departmentIn', 'change.departmentOut', 'change.amount', 'change.materialOut', 'change.materialIn'])
    expect(changesOf(change, facts)[2]!.params).toMatchObject({ to: `7.25 ${plain.uom}` })
    expect(saveOut(change, facts, at, true, 'Look at it')).toEqual({
      ...at,
      use: true,
      route: [{ stepId: 's1', departmentId: 'd1' }, { stepId: 's2', departmentId: 'd2' }, { departmentId: 'd3' }, { stepId: 's5', departmentId: 'd5' }, { stepId: 's6', departmentId: 'd6' }],
      materials: { change: [{ lineId: plain.id, qty: '7.25' }], add: [{ itemId: 'i9', qty: '3', uom: 'M', placement: 'back' }], remove: [other.id] },
    })
    // The card for who may use it goes only with a version that nobody uses yet.
    expect(saveOut(change, facts, at, false, 'Look at it')).toMatchObject({ use: false, ask: 'Look at it' })
  })

  it('only the order changed: one word', () => {
    expect(changesOf(draft({ route: moved(base, 's2', 1) }), facts)).toEqual([{ key: 'change.order' }])
  })

  it('an amount for each size: only the sizes that changed; empty takes a size out', () => {
    const sized = { ...plain, sizeDependent: true, sizes: [{ size: '50', qty: '1' }, { size: '52', qty: '1.1' }] }
    const with_ = { ...facts, bom: { ...bom, lines: [sized] } as BomView }
    const change = draft({ sizes: { [sized.id]: { '50': '1', '52': '1,3', '54': '1.4' } } })
    expect(changesOf(change, with_)).toEqual([{ key: 'change.sizes', params: { name: sized.item.name, sizes: '52, 54' } }])
    expect(saveOut(change, with_, at, true).materials).toEqual({ change: [{ lineId: sized.id, sizes: [{ size: '52', qty: '1.3' }, { size: '54', qty: '1.4' }] }] })
    expect(saveOut(draft({ sizes: { [sized.id]: { '50': '' } } }), with_, at, true).materials).toEqual({ change: [{ lineId: sized.id, sizes: [{ size: '50', qty: null }] }] })
  })

  it('a wrong amount holds the press and is never sent', () => {
    for (const bad of ['', '0', 'abc', '-1', '1.23456']) expect(amountOf(bad), bad).toBeNull()
    const change = draft({ amounts: { [plain.id]: 'abc' } })
    expect(wrongRows(change)).toEqual([plain.id])
    expect(changesOf(change, facts)).toEqual([])
    expect(saveOut(change, facts, at, true)).toEqual({ ...at, use: true })
  })
})

const draw = (made: MadeModel, locale: 'en' | 'it' = 'en') => render(createElement(MadeView, { model: made, actions }), locale)
const says = (made: MadeModel, locale: 'en' | 'it' = 'en') => textOf(draw(made, locale))

describe('why the server said no', () => {
  const error = (status: number, issues: { path: string; message?: string; words?: { en: string; it: string } }[]) => new ApiError('invalid', status, 'validation_failed', 'The server’s own words.', null, issues)
  const out = saveOut(draft({ amounts: { [plain.id]: '7' }, add: [{ key: 'n1', itemId: 'i9', name: 'Made-up thread', qty: '3', uom: 'M', placement: '', colour: null }] }), facts, at, true)
  const sent = { out, nameOf: (id: string) => bom.lines.find((line) => line.id === id)?.item.name ?? '', added: ['Made-up thread'] }

  it('a rule of the route, in the reader’s language', () => {
    expect(refusedBecause(error(400, [{ path: 'refusal/LAST_NOT_PACKING', message: 'x' }]), 'en', sent)).toEqual(['The last step of a route is Packing.'])
    expect(refusedBecause(error(400, [{ path: 'refusal/LAST_NOT_PACKING', message: 'x' }]), 'it', sent)).toEqual(['L’ultimo passaggio di un percorso è l’Imballaggio.'])
    expect(refusedBecause(error(400, [{ path: 'body/steps/2/departmentId', message: 'x' }]), 'en', sent)).toEqual([{ key: 'routeRefused' }])
  })

  it('a material by its name, once; a started version in its own words', () => {
    expect(refusedBecause(error(400, [{ path: 'body/materials/change/0/qty', message: 'x' }, { path: 'body/materials/change/0/uom', message: 'y' }, { path: 'body/materials/add/0/uom', message: 'z' }]), 'en', sent)).toEqual([{ key: 'rowRefused', params: { name: plain.item.name } }, { key: 'rowRefused', params: { name: 'Made-up thread' } }])
    expect(refusedBecause(error(409, [{ path: 'refusal/VERSION_STARTED', message: 'x', words: { en: 'Version 4 is started already.', it: 'La versione 4 è già iniziata.' } }]), 'it', sent)).toEqual(['La versione 4 è già iniziata.'])
  })

  it('a stop of the release that nobody may pass is said as the server says it, never as "somebody was faster"', () => {
    expect(refusedBecause(error(409, [{ path: 'bom/lines/1/itemId', message: 'The leather is blocked.' }]), 'en', sent)).toEqual(['The leather is blocked.'])
  })

  it('somebody was faster: said, and the page reads again; anything else is no word of this page', () => {
    expect(refusedBecause(error(409, []), 'en', sent)).toEqual([{ key: 'newer' }])
    expect(refusedBecause(error(400, [{ path: 'body/note', message: 'x' }]), 'en', sent)).toBeNull()
    expect(refusedBecause(error(500, []), 'en', sent)).toBeNull()
    expect(refusedBecause(new Error('no answer'), 'en', sent)).toBeNull()
  })
})

describe('the colour of a material', () => {
  const product = [{ id: 'c1', code: 'BLK', name: 'Black' }, { id: 'c2', code: 'RED', name: 'Red' }]
  const both = [{ id: 'm1', name: 'black ' }, { id: 'm2', name: 'Red' }, { id: 'm3', name: 'White' }]
  const cells = [{ colourwayId: 'c1', itemColourId: 'm1' }, { colourwayId: 'c2', itemColourId: 'm2' }]

  it('goes by the product’s colour where the material has each of them; one colour is that one; else nobody chose', () => {
    expect(byColourOf(product, both)).toEqual(cells)
    expect(byColourOf(product, both.slice(1))).toBeNull()
    expect(byColourOf([], both)).toBeNull()
    // A row for one colour of the product only names its own: "the product's colour" is no answer there.
    const only = (name: string) => rowColourOf({ colourway: { id: 'cw', code: 'X', name } as never }, product, both)
    expect(only(both[1]!.name.toUpperCase())).toEqual({ colours: both, byColour: null, pick: both[1]!.id })
    expect(only('No such colour').pick).toBeNull()
    expect(rowColourOf({ colourway: null }, product, both)).toEqual({ colours: both, byColour: cells, pick: PRODUCT_COLOUR })
    expect([usualColour(both, cells), usualColour([both[2]!], null), usualColour(both.slice(1), null), usualColour([], null)]).toEqual([PRODUCT_COLOUR, 'm3', null, null])
  })

  it('of a row that had none is one change in words and one in the press; a new material brings it along', () => {
    const row = { colours: both, byColour: cells, pick: PRODUCT_COLOUR }
    expect(changesOf(draft({ colours: { [plain.id]: row } }), facts).map((one) => one.key)).toEqual(['change.colour'])
    expect(saveOut(draft({ colours: { [plain.id]: row } }), facts, at, true).materials).toEqual({ change: [{ lineId: plain.id, colourDependent: true, colours: cells }] })
    expect(saveOut(draft({ colours: { [plain.id]: { ...row, pick: 'm3' } } }), facts, at, true).materials).toEqual({ change: [{ lineId: plain.id, itemColourId: 'm3' }] })
    // Nobody chose, or the row goes out: nothing is sent.
    expect(saveOut(draft({ colours: { [plain.id]: { ...row, pick: null } } }), facts, at, true)).toEqual({ ...at, use: true })
    expect(saveOut(draft({ colours: { [plain.id]: row }, out: [plain.id] }), facts, at, true).materials).toEqual({ remove: [plain.id] })
    const fresh = { key: 'new-1', itemId: 'i9', name: 'Made-up leather', qty: '30', uom: 'FT2' as const, placement: '', colour: null, byColour: cells }
    expect(saveOut(draft({ add: [fresh] }), facts, at, true).materials).toEqual({ add: [{ itemId: 'i9', qty: '30', uom: 'FT2', colourDependent: true, colours: cells }] })
  })
})

describe('another material on a row', () => {
  const line = { ...plain, colourDependent: false, itemColour: { id: 'c1', code: 'BLK', name: 'Black' }, colours: [] } as unknown as (typeof bom.lines)[number]
  const black = { id: 'n1', name: 'black' }
  it('takes the same colour of the new material by its name; one colour only is that one; no such colour: none', () => {
    expect(swapOf(line, { id: 'i9', name: 'Other' }, [{ id: 'n0', name: 'Red' }, black])).toMatchObject({ itemId: 'i9', colourId: 'n1', byColour: null })
    expect(swapOf(line, { id: 'i9', name: 'Other' }, [{ id: 'n0', name: 'Red' }]).colourId).toBe('n0')
    expect(swapOf(line, { id: 'i9', name: 'Other' }, [{ id: 'n0', name: 'Red' }, { id: 'n2', name: 'Blue' }]).colourId).toBeNull()
    const byColour = { ...line, colourDependent: true, itemColour: null, colours: [{ colourwayId: 'w1', itemColour: { id: 'c1', code: 'BLK', name: 'Black' } }, { colourwayId: 'w2', itemColour: { id: 'c2', code: 'GRN', name: 'Green' } }] } as unknown as (typeof bom.lines)[number]
    expect(swapOf(byColour, { id: 'i9', name: 'Other' }, [black, { id: 'n0', name: 'Red' }]).byColour).toEqual([{ colourwayId: 'w1', itemColourId: 'n1' }, { colourwayId: 'w2', itemColourId: null }])
  })

  it('is one change in words, sent before the row’s new amount; a row that goes out sends none', () => {
    const swaps = { [plain.id]: swapOf(plain, { id: 'i9', name: 'Other zip' }, [black]) }
    const change = draft({ swaps, amounts: { [plain.id]: '7' } })
    expect(changesOf(change, facts).map((one) => one.key)).toEqual(['change.amount', 'change.swap'])
    expect(saveOut(change, facts, at, true).materials).toEqual({ change: [{ lineId: plain.id, itemId: 'i9', itemColourId: 'n1' }, { lineId: plain.id, qty: '7' }] })
    expect(changesOf(draft({ swaps, out: [plain.id] }), facts).map((one) => one.key)).toEqual(['change.materialOut'])
    expect(saveOut(draft({ swaps, out: [plain.id] }), facts, at, true).materials).toEqual({ remove: [plain.id] })
    const text = says(model({ draft: change, changes: changesOf(change, facts) }))
    expect(text).toContain('Other zip')
    expect(text).toContain(`instead of ${plain.item.name}`)
  })
})

describe('the orders that wait', () => {
  it('go by the rule until a person ticks; a fact has no tick; only what was touched is sent', () => {
    const [plainOne, yes, shipped] = look.orders
    expect([plainOne!, yes!, shipped!].map((order) => takesIt(order, {}))).toEqual([true, false, false])
    expect([plainOne!, yes!, shipped!].map((order) => takesIt(order, { [plainOne!.id]: false, [yes!.id]: true, [shipped!.id]: true }))).toEqual([false, true, false])
    expect(orderCount(look, {})).toEqual({ take: 1, stay: 2 })
    expect(ticksOut({})).toEqual({})
    expect(ticksOut({ a: true, b: false, c: true })).toEqual({ orders: { take: ['a', 'c'], leave: ['b'] } })
    expect(ticksOut({ b: false })).toEqual({ orders: { leave: ['b'] } })
  })

  it('the press waits for the eyes when a customer said yes to something else or a certificate is touched, never else', () => {
    expect(mustBeSeen({ ...look, orders: [look.orders[0]!, look.orders[2]!] })).toBe(false)
    expect(mustBeSeen(look)).toBe(true)
    expect(mustBeSeen({ orders: [], certificates: [{ number: 'CE-DEMO-1' }], empty: [], checker: null, stops: [] })).toBe(true)
  })

  it('what will ask a reason is known before the press, so one window asks all of it; what must be repaired first is not among it', () => {
    const said = { en: 'It has no CE class yet.', it: 'Non ha ancora una classe CE.' }
    const stops = [{ code: 'NEEDS_CHANGE_ORDER', words: 'the server', said: null, asks: true }, { code: 'NO_CE_CLASS', words: 'the server too', said, asks: true }, { code: 'NO_MAIN', words: 'repair it', said: null, asks: false }]
    expect(knownStops({ ...look, stops })).toEqual([{ code: 'NEEDS_CHANGE_ORDER', words: 'the server' }, { code: 'NO_CE_CLASS', words: 'the server too', said }])
    expect(knownStops(null)).toEqual([])
    // The bar says it in the reader's language, where there is a sentence in both.
    expect(says(model({ ...changed, look: { ...look, orders: [], stops: [stops[1]!] } }))).toContain('It has no CE class yet.')
  })

  it('a leather a customer can pick though the list does not follow: said over the list, with what is cut then and the place to repair it', () => {
    const rows = [{ valueId: 'v-cow', name: 'Cowhide', nameI18n: null, cut: ['Kangaroo 1.0 mm'] }]
    const text = says(model({ leathers: { rows, library: null } }))
    expect(text).toContain('A customer can pick Cowhide, and this list does not change')
    expect(text).toContain('Kangaroo 1.0 mm is cut then. To repair it: The materials in full')
    // Leathers that stand in the library for many products are repaired there: the product's own page is locked for them.
    expect(says(model({ leathers: { rows, library: 'group-1' } }))).toContain('To repair it: The library of options')
    expect(says(model())).not.toContain('this list does not change')
  })

  it('the message says who took it, who kept theirs by number, and who checks the certificate', () => {
    const stayed = ['SO-1', 'SO-2', 'SO-3', 'SO-4'].map((number) => ({ id: number, number, version: 1, yesTo: null, why: 'SHIPPED' as const }))
    expect(savedWords({ ordersMoved: 0, ordersStayed: [], certificates: [], check: null })).toEqual([])
    expect(savedWords({ ordersMoved: 2, ordersStayed: stayed, certificates: [{ number: 'CE-DEMO-1' }], check: { asked: 'Quinta', failed: false } })).toEqual([
      { key: 'said.orders', params: { count: 2 } },
      { key: 'said.stayed', params: { count: 4, orders: 'SO-1, SO-2, SO-3 …' } },
      { key: 'said.check', params: { name: 'Quinta' } },
    ])
    expect(savedWords({ ordersMoved: 0, ordersStayed: [], certificates: [], check: { asked: null, failed: false } })).toEqual([{ key: 'said.checkNobody' }])
    expect(savedWords({ ordersMoved: 0, ordersStayed: [], certificates: [], check: { asked: null, failed: true } })).toEqual([{ key: 'said.checkFailed' }])
  })

  it('an order on an older version is named, with one button for who may; what is still empty is said at the foot', () => {
    const older = [{ id: 'o7', number: 'SO-7', version: 1, yesTo: 1, why: 'YES' as const, mayTake: true }, { id: 'o9', number: 'SO-9', version: 1, yesTo: null, why: 'SHIPPED' as const, mayTake: false }]
    const who = { ...model().who!, older }
    const text = says(model({ who }))
    for (const words of ['2 orders stand on an older version', 'SO-7', 'The customer said yes to version 1.', 'Take version 3', 'A part of it left already.']) expect(text, words).toContain(words)
    expect(text.match(/Take version 3/g)).toHaveLength(1)
    expect(says(model({ who: { ...who, may: { ...who.may, use: false } } }))).not.toContain('Take version')
    expect(says({ ...changed, look: { ...look, empty: ['COLOUR', 'MINUTES'] } })).toContain('Still empty: the colour of a material, the minutes of a department. It goes into use all the same.')
  })

  it('on the page, before the press: a tick for each, a reason for each that stays, the certificate and who checks it', () => {
    const made = { ...changed, look: { ...look, certificates: [{ number: 'CE-DEMO-1' }], checker: 'Quinta' } }
    const text = says(made)
    for (const words of ['3 orders that are not printed yet', 'The customer said yes to version 2.', 'A part of it left already. The rest is made like it: version 1.', 'This changes what certificate CE-DEMO-1 covers', 'Quinta gets a card to check it.', 'It changes what certificate CE-DEMO-1 covers: 1 order waits for the check.', '1 order that is not printed yet takes it. 2 orders keep their version.']) expect(text, words).toContain(words)
    expect(draw(made).match(/type="checkbox"/g)).toHaveLength(2)
    expect(says({ ...made, lookFirst: true })).toContain('then press again')
  })
})

describe('the page', () => {
  it.each(['en', 'it'] as const)('%s: every word is there', (locale) => {
    for (const made of [model(), changed, { ...changed, look: { ...look, certificates: [{ number: 'CE-DEMO-1' }], checker: 'Quinta' }, lookFirst: true }, { ...changed, look: { ...look, orders: STAY_WHYS.map((why) => ({ ...look.orders[0]!, id: why, why, takes: false, mayTick: mayTick(why) })), certificates: [{ number: 'CE-DEMO-1' }] } }, old, started, model({ stops: ['Made-up stop'], changes: [{ key: 'change.order' }] }), model({ who: null }), model({ route: null }), model({ route: [] })]) {
      expect(leftKeys(draw(made, locale), ['route', 'materials', 'who', 'stay', 'bar', 'empty', 'change', 'more', 'old', 'held', 'patterns', 'place', 'said', 'uom'])).toEqual([])
      expect(says(made, locale)).not.toContain('{')
    }
  })

  it('nothing changed: no press at the foot; the route and the amounts are fields', () => {
    const html = draw(model())
    expect(textOf(html)).not.toContain('Save and use it')
    expect(html).toContain('aria-label="Take D2 out of the route"')
    expect(html).toContain(`aria-label="${plain.item.name}, for one piece"`)
  })

  it('three changes: each in words, Undo all, and one press', () => {
    const text = says(changed)
    for (const words of ['3 changes', 'D2: 25 min', 'D3 is new', 'Undo all', 'Save and use it']) expect(text, words).toContain(words)
    // The picked department has its own buttons: no drag needed, by touch and by keyboard.
    for (const words of ['Earlier', 'Later', 'Take out']) expect(text, words).toContain(words)
  })

  it('who gets it: the orders in work by number, the rest as a count', () => {
    const text = says(model())
    expect(text).toContain('5 orders in work keep the old way')
    expect(text).toContain('SO-1 · SO-2 · SO-3 and 2 more')
    expect(text).toContain('1 order that is not printed yet takes it too')
  })

  it('who may not use it saves it and asks; who may change nothing reads only', () => {
    const who = model().who!
    const designer = says({ ...changed, who: { ...who, may: { use: false, materials: true, route: false } } })
    expect(designer).toContain('Save and ask to use it')
    expect(designer).not.toContain('Save and use it')
    const reader = draw({ ...changed, who: { ...who, may: { use: false, materials: false, route: false } } })
    expect(reader).not.toContain('<input')
    expect(reader).not.toContain('Take out')
    expect(textOf(reader)).not.toContain('Save')
  })

  it('an old version is read only and offers the way back; a started one offers to use it', () => {
    expect(says(old)).toContain('Go back to this one')
    expect(draw(old)).not.toContain('<input')
    expect(says(started)).toContain('is started. Nobody uses it yet.')
    expect(says(started)).toContain('Use it')
  })

  it('a stop is said, what was typed stays, and it can be kept for later', () => {
    const text = says(model({ ...changed, stops: ['Made-up: the law stops it.'] }))
    expect(text).toContain('Made-up: the law stops it.')
    expect(text).toContain('Save it, do not use it yet')
  })

  it('no amount of money anywhere', () => {
    expect(says(changed)).not.toMatch(/€|EUR|price|cost/i)
  })
})
