import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { leatherCosts, priceAgainstCost } from './api'
import { leatherChipsOf, leatherStandardOf, priceInLeatherOf } from './leathers'
import {
  COST_PARTS,
  costOfOne,
  costSizeOf,
  costTabOpen,
  flagOf,
  howOf,
  KEEP_REFUSALS,
  keepDoneOf,
  keepHeldOf,
  linesOfPart,
  marginBarOf,
  partOf,
  keepsAlone,
  kindWord,
  priceAgainstCostOpen,
  refusalOf,
  roughOf,
  topLineOf,
  type ComponentLine,
  // owr-s4-15c
  isNoColourway,
  nowReadOf,
  overheadOf,
  overheadWordsOf,
  problemKeyOf,
} from './model'
import { CostNowCard, type CostNowModel } from './view/CostNowCard'
import { PriceCard, priceToneOf, stepsOf } from './view/PriceCard'
import { rich } from './view/rich'
import { inRouteOrder, lineDepartmentOf, referenceLeatherOf, routeRatesWordsOf, stepDepartmentsOf } from './route-lines'
import { sizeCostsOf } from '../bysize/model'
import { SizeCostCard } from '../bysize/view/SizeCostCard'
import { readProblem, writeProblem } from '../versions/model'
import { ApiError } from '../../../../../lib/api/errors'
import { deptRatesOf } from '../rates/model'
import type { RateRow } from '../rates/api'
import { DEPT_ROWS } from '../../routing/route/fixtures'
import { deptLooksOf } from '../../routing/route/model'

/**
 * owb-pd5b step 5.3 (S4; design plan § 5zh) — the Cost tab: the 9 categories in 4 parts (MATERIAL + LEATHER → Materials, LABOUR → Work,
 * OVERHEAD → Overhead, the rest → Other costs), "known so far" honest, the top line, the price-against-cost flags and bar, Keep's rules
 * and answers, and no tab without the cost grain. Written, not run (Owner rule). Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-cost'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))
const euro = (amount: string | null | undefined) => (amount == null ? '—' : `€${amount}`)
/** A figure of the components answer, marked with the cost grain as the API's handler marks it. */
const costAmount = (value: string) => asMoney('cost', value)

/** A line written with plain figures; its money fields are marked as the API sends them. */
type PlainLine = Omit<ComponentLine, 'unitCost' | 'cost' | 'pct'> & { unitCost: string; cost: string; pct: string | null }
const line = (over: Partial<PlainLine>): ComponentLine => {
  const plain = plainLine(over)
  return { ...plain, unitCost: asMoney('cost', plain.unitCost), cost: asMoney('cost', plain.cost), pct: asMoney('cost', plain.pct) }
}
const plainLine = (over: Partial<PlainLine>): PlainLine => ({
  seq: null,
  category: 'MATERIAL',
  source: 'BOM_LINE',
  sourceRecordType: null,
  sourceRecordId: null,
  itemId: null,
  workCentreKind: null,
  label: 'Demo lining',
  size: null,
  quantity: '1',
  uom: 'M',
  unitCost: '1',
  cost: '1',
  pct: null,
  note: null,
  ...over,
})

const LINES: ComponentLine[] = [
  line({ category: 'LEATHER', label: 'Demo cowhide', quantity: '8.732', uom: 'FT2', unitCost: '3.2', cost: '27.94', sourceRecordId: 'l1' }),
  line({ category: 'MATERIAL', label: 'Demo lining', cost: '4.5', sourceRecordId: 'l2' }),
  line({ category: 'MATERIAL', label: 'Demo zip', cost: '2.75', sourceRecordId: 'l3' }),
  line({ category: 'MATERIAL', label: 'Demo label', cost: '0.18', sourceRecordId: 'l4' }),
  line({ category: 'MATERIAL', label: 'Demo protector size 58', size: '58', cost: '9', sourceRecordId: 'l5' }),
  line({ category: 'LABOUR', source: 'ROUTING', workCentreKind: 'SEWING', label: null, quantity: '64', uom: null, unitCost: '0.6875', cost: '44', sourceRecordId: 'r1' }),
  line({ category: 'LABOUR', source: 'ROUTING', workCentreKind: 'CUTTING', label: null, quantity: '12.5', uom: null, unitCost: '0.62', cost: '7.75', sourceRecordId: 'r2' }),
  line({ category: 'OVERHEAD', source: 'COSTING_SETTINGS', label: null, quantity: '1', uom: null, unitCost: '10.36', cost: '10.36', pct: '12', sourceRecordId: 'o1' }),
  line({ category: 'FREIGHT', source: 'UPLIFT', label: 'Freight on the material', uom: null, cost: '1.2', sourceRecordId: 'f1' }),
  line({ category: 'COMMISSION', source: 'TYPED', label: 'Agent', uom: null, cost: '3', sourceRecordId: 'c1' }),
]

const SPLIT = [
  {
    size: '52',
    categories: [
      { category: 'LEATHER' as const, amount: costAmount('27.94') },
      { category: 'MATERIAL' as const, amount: costAmount('7.43') },
      { category: 'LABOUR' as const, amount: costAmount('51.75') },
      { category: 'OVERHEAD' as const, amount: costAmount('10.36') },
      { category: 'FREIGHT' as const, amount: costAmount('1.2') },
      { category: 'COMMISSION' as const, amount: costAmount('3') },
    ],
    knownTotal: costAmount('101.68'),
    total: costAmount('101.68'),
    complete: true,
  },
  { size: '58', categories: [{ category: 'LEATHER' as const, amount: costAmount('30') }, { category: 'LABOUR' as const, amount: costAmount('51.75') }], knownTotal: costAmount('81.75'), total: asMoney('cost', null), complete: false },
]

describe('the 9 categories in 4 parts', () => {
  it('MATERIAL + LEATHER → Materials · LABOUR → Work · OVERHEAD → Overhead · the rest → Other costs (a new one too)', () => {
    expect(['MATERIAL', 'LEATHER', 'LABOUR', 'OVERHEAD', 'SUBCONTRACT', 'FREIGHT', 'DUTY', 'PACKAGING', 'COMMISSION', 'LATER'].map(partOf)).toEqual(['materials', 'materials', 'work', 'overhead', 'other', 'other', 'other', 'other', 'other', 'other'])
    expect(partOf('toString')).toBe('other')
  })

  it('the cost of one piece: each part summed, its share of what is known, the total when complete', () => {
    const cost = costOfOne({ split: SPLIT }, '52')!
    expect(cost.parts.map((part) => [part.part, part.amount, part.share])).toEqual([
      ['materials', '35.37', 35],
      ['work', '51.75', 51],
      ['overhead', '10.36', 10],
      ['other', '4.20', 4],
    ])
    expect(cost).toMatchObject({ knownTotal: '101.68', total: '101.68', complete: true })
    expect(cost.parts.map((part) => part.part)).toEqual([...COST_PARTS])
  })

  it('"known so far" stays honest: a size missing an input has no total, only what is known', () => {
    expect(costOfOne({ split: SPLIT }, '58')).toMatchObject({ knownTotal: '81.75', total: null, complete: false })
    expect(costOfOne({ split: SPLIT }, '99')).toBeNull()
    // Without the cost grain the server drops the figures: nothing to draw.
    expect(costOfOne({ split: [{ ...SPLIT[0]!, knownTotal: undefined }] }, '52')).toBeNull()
  })

  it('the size shown: the asked one when costed, else the base size, else the first', () => {
    expect(costSizeOf({ sizes: ['52', '58'] }, '58', '52')).toBe('58')
    expect(costSizeOf({ sizes: ['52', '58'] }, '60', '52')).toBe('52')
    expect(costSizeOf({ sizes: ['52', '58'] }, null, null)).toBe('52')
    expect(costSizeOf({ sizes: [] }, null, null)).toBeNull()
  })

  it('a part\'s lines in a size, the biggest first; how each part is worked out', () => {
    expect(linesOfPart({ lines: LINES }, '52', 'materials').map((entry) => entry.label)).toEqual(['Demo cowhide', 'Demo lining', 'Demo zip', 'Demo label'])
    expect(linesOfPart({ lines: LINES }, '58', 'materials')).toHaveLength(5)
    expect(howOf({ lines: LINES }, '52', 'materials')).toEqual({ key: 'now.how.materials', params: { count: 4 } })
    expect(howOf({ lines: LINES }, '52', 'work')).toEqual({ key: 'now.how.work', params: { minutes: 76.5 } })
    expect(howOf({ lines: LINES }, '52', 'overhead')).toEqual({ key: 'now.how.overheadPct', params: { pct: 12 } })
    expect(howOf({ lines: LINES }, '52', 'other')).toEqual({ key: 'now.how.other', params: { count: 2 } })
    expect(howOf({ lines: [] }, '52', 'other')).toEqual({ key: 'now.how.otherNone' })
  })
})

describe('no tab without the cost grain', () => {
  it('costing.view AND money.cost; either alone opens nothing', () => {
    expect(costTabOpen({ costView: true }, { cost: true })).toBe(true)
    expect(costTabOpen({ costView: true }, { cost: false })).toBe(false)
    expect(costTabOpen({ costView: false }, { cost: true })).toBe(false)
  })

  it('owb-pd8b: Keep keeps it alone only with the company\'s own switch AND the right to approve cost sheets', () => {
    expect(keepsAlone(true, (permission) => permission === 'costing.sheets.approve')).toBe(true)
    expect(keepsAlone(true, () => false)).toBe(false)
    expect(keepsAlone(false, () => true)).toBe(false)
    // owr-s4-19 (S4-folder run on main cdd76efa8d): the settings read's callback names its value `read` since owr-s4-15c (one overhead read).
    expect(readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')).toContain('(read) => setAlone(keepsAlone(settingsInForce(read).oneKeeper, can))')
  })

  it('owb-pd8b: price against cost only with the price, the cost AND the margin grain; without one the page does not ask and says why', () => {
    expect(priceAgainstCostOpen({ price: true, cost: true, margin: true })).toBe(true)
    expect(priceAgainstCostOpen({ price: true, cost: true, margin: false })).toBe(false)
    expect(priceAgainstCostOpen({ price: false, cost: true, margin: true })).toBe(false)
    const page = readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')
    expect(page).toContain('const pricesOpen = priceAgainstCostOpen(model.grains)')
    expect(page).toContain("if (!revisionId || !pricesOpen) return")
    expect(page).toContain("const price: Read<PriceAgainstCost> = pricesOpen ? priceRead : { status: 'failed', problem: 'problem.forbidden' }")
    expect(page).toContain("!pricesOpen ? { key: 'keep.held.noGrains' }")
    expect(textOf(render(createElement(PriceCard, { model: { state: 'failed', problem: 'problem.forbidden', targetPct: '35', rows: [], lowest: null, money: (amount) => amount ?? '' }, onRetry: () => undefined })))).toContain('the margin right')
  })

  it('the tab mounts the new page only with the grain; the record\'s cost-sheets slot draws nothing then (read once)', () => {
    const tab = readFileSync(join(HERE, '../view/CostTab.tsx'), 'utf8')
    expect(tab).toContain('if (!costTabOpen(model.can, model.grains)) return sheet')
    expect(tab).toContain('<CostPage style={style} model={model} actions={actions} detail={sheet} fallback={sheet} />')
    expect(readFileSync(join(HERE, '../versions/CostSheets.tsx'), 'utf8')).toContain('if (costTabOpen(abilitiesOf(session.permissions), grainsOf(session.permissions))) return null')
  })
})

describe('the top line', () => {
  const rows = [{ flag: 'OK' as const }, { flag: 'UNDER_TARGET' as const }, { flag: 'UNDER_COST' as const }]
  it('standard cost · cost now and the difference · how many agreed prices are under the target', () => {
    expect(topLineOf({ kept: { amount: '190', version: 1, keptAt: '2026-11-01T09:00:00Z' }, costNow: '185.6', rows, targetPct: '35' }, euro)).toEqual([
      { key: 'top.kept', params: { amount: '€190', version: 1 } },
      { key: 'top.nowLower', params: { amount: '€185.6', diff: '€4.40' } },
      { key: 'top.under', params: { count: 2, total: 3, target: 35 } },
    ])
  })
  it('no kept version: the rough standard of its kind; every price keeps the target; nothing to compare', () => {
    expect(topLineOf({ kept: null, costNow: '185.6', rows: [{ flag: 'OK' }], targetPct: '35' }, euro)).toEqual([{ key: 'top.rough' }, { key: 'top.now', params: { amount: '€185.6' } }, { key: 'top.allKeep', params: { count: 1, target: 35 } }])
    expect(topLineOf({ kept: null, costNow: null, rows: [], targetPct: '35' }, euro).map((entry) => entry.key)).toEqual(['top.rough', 'top.nowUnknown', 'top.noPrices'])
  })
  it('what could not be read is left out, never guessed', () => {
    expect(topLineOf({ kept: undefined, costNow: '101.68', rows: null, targetPct: '0' }, euro)).toEqual([{ key: 'top.now', params: { amount: '€101.68' } }])
  })
})

describe('price against cost', () => {
  it('the flags in words and tone; the bar\'s fill and the target mark', () => {
    expect(flagOf('UNDER_COST')).toEqual({ key: 'price.flag.UNDER_COST', tone: 'danger' })
    expect(flagOf('UNDER_TARGET').tone).toBe('warning')
    expect(flagOf(null).key).toBe('price.flag.none')
    expect(marginBarOf('41.5', '35')).toEqual({ fill: 41.5, mark: 35 })
    expect(marginBarOf('-12', '35').fill).toBe(0)
    expect(marginBarOf(null, '35').fill).toBe(0)
  })

  // owr-s4-14a (D3, moved pin): "the margin is a share of the PRICE" moved from a line under the table into the card's ONE ⓘ, as the design
  // (prototype js/cost.js:69 `info`, :71 the body = the table only) — pinned in the ⓘ's words below.
  it('the pd3 answer is read with this web\'s zod; the card says the margin is a share of the PRICE (in its ⓘ)', () => {
    const answer = priceAgainstCost.parse({
      currency: 'EUR',
      targetPct: '35',
      costNow: '185.60',
      kept: { amount: '190.00', version: 1, keptAt: '2026-11-01T09:00:00Z' },
      rows: [
        { customer: { id: 'p1', code: 'ALPHA', name: 'Brand Alpha' }, material: 'Cowhide', minQty: 50, price: '320.00', cost: '190.00', earned: '130.00', marginPct: '40.6', flag: 'OK' },
        { customer: { id: 'p2', code: 'BETA', name: 'Brand Beta' }, material: null, minQty: 1, price: '250.00', cost: '190.00', earned: '60.00', marginPct: '24.0', flag: 'UNDER_TARGET' },
      ],
      lowestPriceForTarget: '292.31',
      extra: 'a field this web does not know',
    })
    const html = render(createElement(PriceCard, { model: { state: 'ready', problem: null, targetPct: answer.targetPct, rows: answer.rows, lowest: answer.lowestPriceForTarget, money: euro }, onRetry: () => undefined }))
    const text = textOf(html)
    // owr-s4-10 (D3, moved pins): the pieces as the design's quantity step ("50 and more", was "from 50 pieces"); the customer by its name only.
    for (const part of ['Price against cost', 'Brand Alpha', '50 and more', '1 and more', 'keeps the target', 'under the target', 'The lowest price that keeps 35 %: €292.31.']) expect(text, part).toContain(part)
    expect(words('en')['price.info']).toBe('Each agreed price of this product against its standard cost. The target is a margin of {target} %. The margin is a share of the PRICE, not of the cost.')
    expect(words('it')['price.info']).toContain('Il margine è una quota del PREZZO, non del costo.')
    expect(html).not.toContain('fw-ct-hint')
    expect(text).not.toContain('ALPHA')
    expect(text).not.toContain('Against the target')
    expect(html).toContain('aria-label="Against the target"')
    expect(html.match(/class="fw-ct-mbar"/g)?.length).toBe(2)
  })

  it('owr-s4-f2 (PRODUCTS row 10; P cost.js:71): an OFFERED price carries the "offer" tag before it; an agreed one (or an older answer) none', () => {
    const answer = priceAgainstCost.parse({
      currency: 'EUR',
      targetPct: '35',
      costNow: '185.60',
      kept: null,
      rows: [
        { customer: { id: 'p1', code: 'ALPHA', name: 'Brand Alpha' }, material: 'Cowhide', minQty: 1, price: '320.00', offer: true, cost: '190.00', earned: '130.00', marginPct: '40.6', flag: 'OK' },
        { customer: { id: 'p2', code: 'BETA', name: 'Brand Beta' }, material: 'Cowhide', minQty: 1, price: '330.00', cost: '190.00', earned: '140.00', marginPct: '42.4', flag: 'OK' },
      ],
      lowestPriceForTarget: '292.31',
    })
    expect(answer.rows.map((row) => row.offer)).toEqual([true, false])
    const html = render(createElement(PriceCard, { model: { state: 'ready', problem: null, targetPct: answer.targetPct, rows: answer.rows, lowest: answer.lowestPriceForTarget, money: euro }, onRetry: () => undefined }))
    const cells = [...html.matchAll(/data-label="Price">(.*?)<\/td>/g)].map((match) => textOf(match[1]!))
    expect(cells).toEqual(['offer €320.00', '€330.00'])
    for (const locale of ['en', 'it'] as const) expect(words(locale)['price.offer'], locale).toBeTruthy()
  })

  it('owr-s4-10 (D3): each row reads its quantity step as the design — "1 – 50", "51 – 100", "101 and more" — per customer and material', () => {
    const row = (id: string, material: string | null, minQty: number) => ({ customer: { id, code: id.toUpperCase(), name: id }, material, minQty })
    const rows = [row('seed', 'Cowhide', 1), row('seed', 'Cowhide', 51), row('seed', 'Cowhide', 101), row('volta', 'Cowhide', 1), row('volta', 'Cowhide', 21), row('seed', 'Kangaroo', 1)]
    expect(stepsOf(rows)).toEqual([
      { from: 1, upTo: 50 },
      { from: 51, upTo: 100 },
      { from: 101, upTo: null },
      { from: 1, upTo: 20 },
      { from: 21, upTo: null },
      { from: 1, upTo: null },
    ])
    expect([words('en')['price.step.range'], words('en')['price.step.open']]).toEqual(['{from} – {upTo}', '{from} and more'])
    expect([words('it')['price.step.range'], words('it')['price.step.open']]).toEqual(['{from} – {upTo}', '{from} e oltre'])
  })

  it('without the price or the cost grain the server refuses: the card says so plainly, no Try again', () => {
    const text = textOf(render(createElement(PriceCard, { model: { state: 'failed', problem: 'problem.forbidden', targetPct: '35', rows: [], lowest: null, money: euro }, onRetry: () => undefined })))
    expect(text).toContain('Prices against costs need the price, the cost and the margin right')
    expect(text).not.toContain('Try again')
  })
})

describe('Keep', () => {
  const kept = { amount: '190', version: 1, keptAt: '2026-11-01T09:00:00Z' }
  it('held: a write running, no cost now, the same as kept, no reason; else it keeps', () => {
    expect(keepHeldOf({ costNow: '185.6', kept, reason: 'leather went up', busy: true })).toEqual({ key: 'keep.held.busy' })
    expect(keepHeldOf({ costNow: null, kept, reason: 'x', busy: false })).toEqual({ key: 'keep.held.unknown' })
    expect(keepHeldOf({ costNow: '190.00', kept, reason: 'x', busy: false })).toEqual({ key: 'keep.held.same' })
    expect(keepHeldOf({ costNow: '185.6', kept, reason: '  ', busy: false })).toEqual({ key: 'keep.held.reason' })
    expect(keepHeldOf({ costNow: '185.6', kept: null, reason: 'first cost', busy: false })).toBeNull()
  })
  it('the answer: kept (version n) or sent for approval to Finance', () => {
    expect(keepDoneOf({ mode: 'KEPT', kept: { amount: '185.60', version: 2, keptAt: 'x' } }, euro)).toEqual({ key: 'keep.done.kept', params: { version: 2, amount: '€185.60' } })
    expect(keepDoneOf({ mode: 'SENT_FOR_APPROVAL', kept: null }, euro)).toEqual({ key: 'keep.done.sent' })
  })
  it('the refusals in words: the same cost, the cost moved, parts missing; else the kind of answer', () => {
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/SAME_AS_KEPT' }] })).toEqual({ key: 'refusal.SAME_AS_KEPT' })
    expect(refusalOf({ kind: 'conflict', code: 'TOTAL_MOVED' })).toEqual({ key: 'refusal.TOTAL_MOVED' })
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ code: 'MISSING_PARTS' }] })).toEqual({ key: 'refusal.MISSING_PARTS' })
    // owb-pd8b: pd3 as landed — a second Keep the same day; nobody to approve (four eyes).
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/KEPT_TODAY' }] })).toEqual({ key: 'refusal.KEPT_TODAY' })
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/NO_APPROVER' }] })).toEqual({ key: 'refusal.NO_APPROVER' })
    expect(refusalOf({ kind: 'forbidden' })).toEqual({ key: 'problem.forbidden' })
  })
})

describe('the card of the cost now draws its model', () => {
  const cost = costOfOne({ split: SPLIT }, '52')!
  const model: CostNowModel = {
    state: 'ready',
    problem: null,
    cost,
    rows: cost.parts.map((part) => ({ part: part.part, amount: part.amount, share: part.share, how: howOf({ lines: LINES }, '52', part.part), lines: [], more: 0 })),
    missing: 0,
    money: (amount) => (amount ? `€${amount}` : '—'),
    keepHeld: null,
  }
  // owb-pd-lm5 (LOOK MATCH, prototype `ckeep`): Keep is an inline row at the card's foot, no longer a primary in the head opening a window.
  const keep = { counts: { key: 'keep.counts', params: { amount: '€190.00' } }, costNow: '€101.68', same: false, reason: '', alone: true, held: { key: 'keep.held.reason' }, busy: false, problem: null }
  it('ONE bar of the parts with their percent (in words too), the table, the total, the Keep row at the foot', () => {
    const html = render(createElement(CostNowCard, { model, keep, onKeep: () => undefined, onRetry: () => undefined }))
    const text = textOf(html)
    for (const part of ['Cost of one piece, now', 'Materials', 'Work', 'Overhead', 'Other costs', '76.5 minutes of the route', '€101.68', 'The factory counts with €190.00.', 'The cost now is €101.68. The margin of every order with this product reads the standard cost.', 'Keep €101.68 as the standard cost']) expect(text, part).toContain(part)
    expect(html).toContain('placeholder="Why? For example: leather went up"')
    expect(html).toContain('role="img" aria-label="The parts of the cost: Materials 35 %, Work 51 %, Overhead 10 %, Other costs 4 %"')
    // four eyes: the button sends it for approval, and says so before the press
    expect(textOf(render(createElement(CostNowCard, { model, keep: { ...keep, alone: false }, onKeep: () => undefined, onRetry: () => undefined })))).toContain('Send €101.68 for approval')
  })
  it('the cost now is the standard cost: the green row, no field, no button', () => {
    const html = render(createElement(CostNowCard, { model, keep: { ...keep, same: true }, onKeep: () => undefined, onRetry: () => undefined }))
    expect(textOf(html)).toContain('The standard cost is the cost now: €101.68.')
    expect(html).not.toContain('placeholder="Why?')
  })
  it('incomplete: "known so far" and how many inputs are missing, never 0', () => {
    const partial = costOfOne({ split: SPLIT }, '58')!
    const text = textOf(render(createElement(CostNowCard, { model: { ...model, cost: partial, missing: 2 }, onKeep: () => undefined, onRetry: () => undefined })))
    expect(text).toContain('known so far €81.75')
    expect(text).toContain('2 inputs missing')
  })
})

describe('words and looks', () => {
  it('products-cost has the same keys in it and en', () => {
    expect(Object.keys(words('it')).sort()).toEqual(Object.keys(words('en')).sort())
  })
  it('every key the Cost tab names exists in both languages', () => {
    const files = ['model.ts', 'view/CostNowCard.tsx', 'view/PriceCard.tsx', 'view/KeepRow.tsx', '../page/CostPage.tsx', '../page/view/CostPageView.tsx', '../whatif/model.ts', '../whatif/view/WhatIfCard.tsx']
    const sources = files.map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:top|part|now|price|keep|whatif|more|common|refusal|problem)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    const built = [...['materials', 'work', 'overhead', 'other'].map((part) => `part.${part}`), ...['KEEPS', 'UNDER_TARGET', 'UNDER_COST'].map((verdict) => `whatif.verdict.${verdict}`), ...KEEP_REFUSALS.map((code) => `refusal.${code}`)]
    const named = [...new Set([...keys, ...built])]
    expect(named.length).toBeGreaterThan(60)
    for (const locale of LOCALES) expect(named.filter((key) => !has(locale, key)), locale).toEqual([])
  })
  it('layout only, DS tokens only; the room decides (container queries, no media query)', () => {
    const css = readFileSync(join(HERE, 'cost.css'), 'utf8')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    expect(css).toContain('@container fw-ct (max-width: 560px)')
    expect(css).not.toContain('@media')
  })
})

// owr-s4-6 (C11 + C9; prototype cost.js:46-49, 85-87): the rough standard of its kind on the answer line, and the cost "in <leather>".
describe('the rough standard and the cost in each leather', () => {
  const money = (amount: string) => `€${amount}`
  it('none kept: "Standard cost € x for one piece · the rough standard of its kind." and the cost now against it', () => {
    expect(roughOf({ from: 'ROUGH', amount: '160', kind: 'Race suit' })).toEqual({ amount: '160', kind: 'Race suit' })
    expect(roughOf({ from: 'KEPT', amount: '190', kind: 'Race suit' })).toBeNull()
    expect(roughOf({ from: null, amount: null, kind: 'suit' })).toBeNull()
    expect(roughOf(undefined)).toBeNull()
    expect(topLineOf({ kept: null, rough: { amount: '160', kind: 'Race suit' }, costNow: '170', rows: null, targetPct: '35' }, money)).toEqual([
      { key: 'top.roughAmount', params: { amount: '€160' } },
      { key: 'top.nowHigher', params: { amount: '€170', diff: '€10.00' } },
    ])
    // A kept version wins over the rough standard.
    expect(topLineOf({ kept: { amount: '190', version: 1, keptAt: 'x' }, rough: { amount: '160', kind: 'Race suit' }, costNow: '190', rows: null, targetPct: '35' }, money)[0]).toEqual({ key: 'top.kept', params: { amount: '€190', version: 1 } })
    expect(kindWord('Race suit')).toBe('race suit')
    expect(kindWord('CE jacket')).toBe('CE jacket')
  })
  it('with several leathers the line names the leather; the chips only with more than one', () => {
    expect(topLineOf({ kept: { amount: '190', version: 2, keptAt: 'x' }, leather: 'Kangaroo', costNow: '190', rows: null, targetPct: '35' }, money)[0]).toEqual({ key: 'top.keptIn', params: { amount: '€190', version: 2, leather: 'Kangaroo' } })
    const costs = leatherCosts.parse({
      currency: 'EUR',
      baseSize: '52',
      kept: { version: 2, keptAt: '2026-11-20T10:00:00Z' },
      leathers: [
        { valueId: 'v-cow', itemId: 'cow', name: 'Cowhide', main: true, costNow: '185.60', standard: '190.00', from: 'KEPT', workedOut: false },
        { valueId: 'v-kan', itemId: 'kan', name: 'Kangaroo', main: false, costNow: '205.60', standard: '210.00', from: 'KEPT', workedOut: true },
      ],
    })
    expect(leatherChipsOf(costs, null)?.picked.valueId).toBe('v-cow')
    expect(leatherChipsOf(costs, 'v-kan')?.picked.name).toBe('Kangaroo')
    expect(leatherChipsOf({ ...costs, leathers: costs.leathers.slice(0, 1) }, null)).toBeNull()
    expect(leatherStandardOf(costs.leathers[1]!, costs, 'Race suit')).toEqual({ kept: { amount: '210.00', version: 2, keptAt: '2026-11-20T10:00:00Z' }, rough: null })
    expect(leatherStandardOf({ ...costs.leathers[1]!, from: 'ROUGH', standard: '175.00' }, costs, 'Race suit')).toEqual({ kept: null, rough: { amount: '175.00', kind: 'Race suit' } })
  })
  it('Price against cost in another leather: the prices that name it, against its standard — the server\'s own rules (margin of the price)', () => {
    const pac = priceAgainstCost.parse({
      currency: 'EUR',
      targetPct: '35',
      costNow: '185.60',
      kept: { amount: '190.00', version: 2, keptAt: '2026-11-20T10:00:00Z' },
      rows: [
        { customer: { id: 'c1', code: 'C1', name: 'Seed Racing' }, material: 'Cowhide', minQty: 1, price: '320.00', cost: '190.00', earned: '130.00', marginPct: '40.6', flag: 'OK' },
        { customer: { id: 'c1', code: 'C1', name: 'Seed Racing' }, material: 'Kangaroo', minQty: 1, price: '300.00', cost: '190.00', earned: '110.00', marginPct: '36.7', flag: 'OK' },
      ],
      lowestPriceForTarget: '292.31',
    })
    const kangaroo = { valueId: 'v-kan', itemId: 'kan', name: 'Kangaroo', main: false, costNow: '205.60', standard: '210.00', from: 'KEPT', workedOut: true }
    const shown = priceInLeatherOf(pac, kangaroo)
    expect(shown.rows).toHaveLength(1)
    expect(shown.rows[0]).toMatchObject({ material: 'Kangaroo', cost: '210.00', earned: '90.00', marginPct: '30.0', flag: 'UNDER_TARGET' })
    expect(shown.costNow).toBe('205.60')
    expect(shown.lowestPriceForTarget).toBe('323.08')
  })
})

// ---- owr-s4-14c (look round 2 SP-15, SP-16, SP-17; prototype js/cost.js:48, :55-64, :74, :80, :86, :89-90, css/v2.css:1232-1233) --------
describe('owr-s4-14c — the Cost tab as the design (look round 2)', () => {
  const looks = deptLooksOf(DEPT_ROWS, 'en')
  const read = (file: string) => readFileSync(join(HERE, file), 'utf8')

  it('the answer line is the shared AnswerLine with the bold lead "Standard cost € x" (en + it); the tone is yellow while there is no standard or no cost now', () => {
    const view = read('../page/view/CostPageView.tsx')
    expect(view).toContain('<AnswerLine')
    expect(view).toContain("{rich(model.top.map(say).join(' '))}")
    expect(view).not.toContain('className="fw-ct-line"')
    for (const locale of LOCALES) for (const key of ['top.kept', 'top.keptIn', 'top.roughAmount', 'top.roughAmountIn']) expect(words(locale)[key], `${locale} ${key}`).toMatch(/^\*\*[^*]+\{amount\}\*\*/)
    expect(words('en')['top.kept']).toBe('**Standard cost {amount}** for one piece · version {version}.')
    const html = render(createElement('p', null, rich('**Standard cost €190** for one piece · version 1.')))
    expect(html).toContain('<b>Standard cost €190</b> for one piece · version 1.')
    expect(render(createElement('p', null, rich('No mark here.')))).toContain('<p>No mark here.</p>')
    const page = read('../page/CostPage.tsx')
    expect(page).toContain("flags.includes('UNDER_TARGET') || shownAmount === null || costNow === null || Number(costNow) > Number(shownAmount) + 0.005")
  })

  it('every card has the section kit\'s head: its icon tile and ⓘ, no subtitle (Cost of one piece now · Cost by size · What if · Standard cost kept · The factory\'s rates)', () => {
    const cards: Array<[string, string, string]> = [
      ['view/CostNowCard.tsx', '<ChartColumn />', 'tone="slate"'],
      ['../bysize/view/BySizeCard.tsx', '<Ruler />', 'tone="blue"'],
      ['../whatif/view/WhatIfCard.tsx', '<SlidersHorizontal />', 'tone="violet"'],
      ['../kept/view/KeptCard.tsx', '<History />', 'tone="emerald"'],
      ['../page/view/CostPageView.tsx', '<SlidersHorizontal />', 'tone="orange"'],
    ]
    for (const [file, icon, tone] of cards) {
      const source = read(file)
      expect(source, file).toContain('<Section')
      expect(source, file).toContain(`icon={${icon}}`)
      expect(source, file).toContain(tone)
      expect(source, file).toMatch(/info=\{/)
      // owr-s4-19: no subtitle on the card's head — `description=` only on the DS EmptyState (its body words: By size's "no version" /
      // "could not read", design cost.js), never on <Section> or any other part: the tag that owns each `description={` is EmptyState.
      const owners = [...source.matchAll(/description=\{/g)].map((match) => source.slice(0, match.index).match(/<([A-Z][A-Za-z]*)\b[^<]*$/)?.[1] ?? '?')
      expect(owners.filter((owner) => owner !== 'EmptyState'), file).toEqual([])
      expect(source, file).not.toContain('<Card header=')
    }
    // the rendered card: the slate tile, the title, its three doors on ONE row in the head (no Card description)
    const cost = costOfOne({ split: SPLIT }, '52')!
    const model: CostNowModel = { state: 'ready', problem: null, cost, rows: [], missing: 0, money: euro, keepHeld: null, tabs: { materials: '/m', route: '/r' } }
    const html = render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined, ratesDoor: createElement('button', { type: 'button' }, 'The factory\'s rates…') }))
    expect(html).toContain('fw-sec-tile fw-sec-tone-slate')
    expect(html).toContain('lucide-chart-column')
    const head = html.slice(html.indexOf('fw-pt-head-r'), html.indexOf('fw-pt-head-i'))
    for (const door of ['Materials', 'Route', 'The factory\'s rates…']) expect(textOf(head), door).toContain(door)
    expect(textOf(html)).not.toContain('What ONE piece costs today in size 52')
  })

  it('the share bar: each part in its tone\'s SOLID step with white numbers (v2.css:1232); the legend\'s squares solid too', () => {
    const css = read('cost.css')
    const seg = css.slice(css.indexOf('.fw-ct-seg {'))
    expect(seg).toContain('background: var(--fw-ct-solid, var(--fw-ct-fg));')
    expect(seg).toContain('color: var(--nds-white);')
    expect(seg).toContain('font-weight: var(--nds-font-weight-bold);')
    expect(css).toContain('.fw-ct-bar {\n  display: flex;\n  gap: 3px;\n  height: 26px;')
    for (const [part, tone] of [['materials', 'blue'], ['work', 'orange'], ['overhead', 'purple'], ['other', 'cyan']]) expect(css, part).toContain(`--fw-ct-solid: var(--nds-grid-tone-${tone}-solid);`)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })

  it('a Work line is its routing step\'s department as the toned flag (never a work centre); Overhead is ONE line; a material line says the name without its code', () => {
    const steps = stepDepartmentsOf([{ id: 'op-1', department: { id: 'dept-1', number: 1 } }, { id: 'op-2', department: { id: 'gone', number: 5 } }, { id: 'op-3', department: null }], looks)
    expect(steps.get('op-1')?.shortName).toBe('Pattern')
    expect(steps.get('op-2')?.shortName).toBe('Quality') // by its number when the id is not known
    expect(steps.has('op-3')).toBe(false)
    expect(lineDepartmentOf({ category: 'LABOUR', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-1' }, steps)?.tone).toBe('blue')
    expect(lineDepartmentOf({ category: 'LABOUR', sourceRecordType: 'PieceRateEntry', sourceRecordId: 'op-1' }, steps)).toBeNull()
    expect(lineDepartmentOf({ category: 'MATERIAL', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-1' }, steps)).toBeNull()
    const cost = costOfOne({ split: SPLIT }, '52')!
    const dept = steps.get('op-1')!
    const model: CostNowModel = { state: 'ready', problem: null, cost, rows: [{ part: 'work', amount: '20', share: 50, how: { key: 'now.how.work', params: { minutes: 40 } }, lines: [{ key: 'w1', dept, name: 'Sewing', how: '40 min × €0.50', amount: '20' }], more: 0 }], missing: 0, money: euro, keepHeld: null }
    const html = render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined }))
    expect(html).toContain('class="fw-dept-flag fw-dept-tone-blue"')
    expect(textOf(html)).not.toContain('Sewing')
    const page = read('../page/CostPage.tsx')
    expect(page).toContain("const limit = part.part === 'work' ? lines.length : part.part === 'overhead' ? 0 : 3")
    expect(page).toContain("more: part.part === 'overhead' ? 0 : Math.max(0, lines.length - limit)")
    expect(page).toContain('bomItems?.find((entry) => entry.item.id === line.itemId)?.item.name')
    expect(page).toContain('dept: lineDepartmentOf(line, stepDepts)')
  })

  it('SP-17: the product\'s own other costs stay editable rows with × (owb-pd-lm6 + the PATCH / DELETE of owb-pd-lm7s); a line that is not the product\'s own says how it is counted', () => {
    expect(read('view/OtherCosts.tsx')).toContain('<EditRow key={`${row.id}:${row.version}`} row={row} busy={model.busy} actions={actions} />')
    expect(read('../page/CostPage.tsx')).toContain("? t('now.line.pctCovers', { pct: number(line.pct) })")
    for (const locale of LOCALES) expect(has(locale, 'now.line.pctCovers'), locale).toBe(true)
  })

  it('the rates card\'s ONE sentence: the cost of one minute on THIS route, the efficiency, the overhead — from the rates in force, never made up', () => {
    const rate = (over: Partial<RateRow>): RateRow => ({ id: 'r', companyId: 'c1', workCentreKind: 'CUTTING', departmentId: null, costPerMinute: '0.08', currency: 'EUR', plannedEfficiencyPct: '70', validFrom: '2026-01-01', status: 'ACTIVE', inForce: true, version: 1, ...over })
    const rows = deptRatesOf(looks, [rate({ id: 'a', departmentId: 'dept-1', costPerMinute: '0.04' }), rate({ id: 'b', departmentId: 'dept-2', costPerMinute: '0.08' }), rate({ id: 'c', departmentId: 'dept-7', costPerMinute: '0.50' })])
    const money = (amount: string) => `€${Number(amount).toFixed(2)}`
    // owr-s4-15c (look round 3 SP-15 b): moved — the overhead is the live cost's own (overheadOf), no longer the costing settings' row.
    expect(routeRatesWordsOf({ routeDepartments: ['dept-1', 'dept-2'], rows, overhead: { onWork: null, onAll: 60, fixed: null } }, money)).toEqual([
      { key: 'ratesCard.cpmRange', params: { low: '€0.04', high: '€0.08' } },
      { key: 'ratesCard.eff', params: { pct: 70 } },
      { key: 'ratesCard.overhead', params: { pct: 60 } },
    ])
    expect(routeRatesWordsOf({ routeDepartments: [], rows, overhead: null }, money)).toBeNull()
    expect(routeRatesWordsOf({ routeDepartments: ['dept-6'], rows, overhead: null }, money)).toEqual([{ key: 'ratesCard.cpmNone' }, { key: 'ratesCard.noOverhead' }])
    for (const locale of LOCALES) for (const key of ['ratesCard.line', 'ratesCard.cpmOne', 'ratesCard.cpmRange', 'ratesCard.cpmNone', 'ratesCard.eff', 'ratesCard.effRange', 'ratesCard.overhead', 'ratesCard.noOverhead', 'now.introNoSize']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
  })

  // owr-s4-20b (look round 4 SP-13 a): moved — the reference is the ONE main-material rule's (the leathers read's `mainMaterial`), no longer
  // "the cost in each leather's `main`, else a main line of kind LEATHER" (a second rule: it missed JKT-01 / JKT-02). The new pins are
  // in the owr-s4-20b block below (prototype js/cost.js:98 `ref`, :109).
  it('SP-13: the rates window\'s reference leather is the product\'s main leather — the leathers read\'s main one first (owr-s4-20b: the ONE rule)', () => {
    const view = { mainMaterial: ['Cowhide', 'Kangaroo'], leathers: [{ valueId: 'v2', itemId: 'cow', code: 'COW', name: 'Cowhide', nameI18n: null, main: true }, { valueId: 'v1', itemId: 'kan', code: 'KAN', name: 'Kangaroo', nameI18n: null, main: false }] }
    expect(referenceLeatherOf(view, [])).toEqual({ itemId: 'cow', name: 'Cowhide' })
    expect(referenceLeatherOf(null, [])).toBeUndefined()
    expect(referenceLeatherOf({ mainMaterial: [], leathers: [] }, [])).toBeNull()
  })
})

// owr-s4-14a (look S4 D3; prototype js/cost.js:69-70 `sec({ title:'Price against cost', icon:'tag', tone, n:rows.length || null, acts:sbtn('go',
// 'office|pricelist', 'Agreed prices', 'tag'), info, answer })`): the card's head on the section kit (lib/record-sections Section).
describe('owr-s4-14a — the Price against cost card head (D3)', () => {
  const money = (amount: string | null | undefined) => (amount == null ? '—' : `€${amount}`)
  const row = (name: string, flag: 'OK' | 'UNDER_TARGET' | 'UNDER_COST', minQty = 1) => ({ customer: { id: name, code: name.toUpperCase(), name }, material: 'Cowhide', minQty, price: asMoney('price', '210.00'), cost: asMoney('cost', '190.00'), earned: asMoney('price', '20.00'), marginPct: '9.5', flag })
  const card = (over: Record<string, unknown>) => render(createElement(PriceCard, { model: { state: 'ready', problem: null, targetPct: '35', rows: [], lowest: null, money, ...over } as never, onRetry: () => undefined }))

  it('the tile’s tone: red when a price is under the cost, yellow when one is under the target, else green (js/cost.js:46, :69)', () => {
    expect(priceToneOf([])).toBe('emerald')
    expect(priceToneOf([{ flag: 'OK' }])).toBe('emerald')
    expect(priceToneOf([{ flag: 'OK' }, { flag: 'UNDER_TARGET' }])).toBe('yellow')
    expect(priceToneOf([{ flag: 'UNDER_TARGET' }, { flag: 'UNDER_COST' }])).toBe('red')
    expect(priceToneOf([{ flag: null }])).toBe('emerald')
  })

  it('also when no price is agreed yet: the tag tile, the title, "Agreed prices" (the door to Finance › Agreed prices) and ONE ⓘ; the answer in the second colour', () => {
    const html = card({ agreedHref: '/w/demo/finance/agreed-prices' })
    expect(html).toContain('<span class="fw-sec-tile fw-sec-tone-emerald" aria-hidden="true"><svg')
    expect(html).toContain('lucide-tag')
    expect(html).toContain('<h2 class="fw-pt-h2"')
    const door = html.match(/<a [^>]*href="\/w\/demo\/finance\/agreed-prices"[^>]*>[\s\S]*?<\/a>/)?.[0] ?? ''
    expect(textOf(door)).toBe('Agreed prices')
    expect(door).toContain('lucide-tag')
    expect(html).toContain('aria-label="About Price against cost"')
    expect(html.match(/fw-pt-head-i/g)?.length).toBe(1)
    expect(html).toContain('fw-pt-answer is-lead is-quiet')
    expect(textOf(html)).toContain('No customer has an agreed price for this product yet.')
    expect(html).not.toContain('class="fw-sec-n"')
  })

  it('the door only for a person who may open the page (no address: no button); the count = the agreed prices; the tile in the rows’ tone', () => {
    expect(textOf(card({ agreedHref: null }))).not.toContain('Agreed prices')
    expect(textOf(card({}))).not.toContain('Agreed prices')
    const full = card({ rows: [row('Seed Racing', 'UNDER_TARGET'), row('Volta Riders', 'OK')], lowest: asMoney('price', '293.00'), agreedHref: '/x' })
    expect(full).toContain('<span class="fw-sec-n">2</span>')
    expect(full).toContain('fw-sec-tone-yellow')
    expect(textOf(full)).toContain('The lowest price that keeps 35 %: €293.00.')
    const page = readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')
    expect(page).toContain("agreedHref: can('pricelists.view') && model.grains.price ? `${model.prefix}${AGREED_PATH}` : null")
    expect(page).toContain("'products-cost', /* owr-s4-14a: the section kit's ⓘ (Price against cost) */ 'orders'")
    expect([words('en')['price.agreed'], words('it')['price.agreed']]).toEqual(['Agreed prices', 'Prezzi concordati'])
  })
})

// ---- owr-s4-15c (look round 3 SP-13, SP-15, SP-16; prototype js/cost.js:61-62, :73-76, :80-82, :90, css/q-office.css:44, css/v2.css:1234-1239) --
describe('owr-s4-15c — the Cost tab, look round 3 (bugs first)', () => {
  const looks = deptLooksOf(DEPT_ROWS, 'en')
  const read = (file: string) => readFileSync(join(HERE, file), 'utf8')
  const money = (amount: string | null | undefined) => (amount == null ? '—' : `€${amount}`)
  const NO_COLOURWAY = new ApiError('not_found', 404, 'not_found', 'The style has no active colourway to cost.', null, [{ path: 'refusal/NO_COLOURWAY', message: 'The style has no active colourway to cost.' }])

  it('SP-16: the API\'s "no active colourway" is its own answer — nothing to cost yet, what is missing and where to add it; never "something went wrong on the server"', () => {
    expect(isNoColourway(NO_COLOURWAY)).toBe(true)
    expect(isNoColourway({ kind: 'not_found', issues: [{ path: ['refusal', 'NO_COLOURWAY'] }] })).toBe(true)
    expect(isNoColourway(new ApiError('not_found', 404, 'not_found', 'Style not found.'))).toBe(false)
    expect(isNoColourway({ kind: 'conflict', issues: [{ path: 'refusal/NO_COLOURWAY' }] })).toBe(false)
    expect(problemKeyOf(NO_COLOURWAY)).toBe('problem.noColourway')
    expect(problemKeyOf({ kind: 'not_found' })).toBe('problem.notFound')
    // the live components' read problem (cost-sheets words) → the card's state and words
    expect(readProblem(NO_COLOURWAY)).toBe('verProblem.read.noColourway')
    expect(readProblem(new ApiError('not_found', 404, 'not_found', 'Style not found.'))).toBe('verProblem.read.notFound')
    expect(nowReadOf('verProblem.read.noColourway')).toEqual({ state: 'empty', problem: 'problem.noColourway' })
    expect(nowReadOf('verProblem.read.forbidden')).toEqual({ state: 'failed', problem: 'problem.forbidden' })
    expect(nowReadOf('verProblem.read.notFound')).toEqual({ state: 'failed', problem: 'problem.notFound' })
    expect(nowReadOf('verProblem.read.unavailable')).toEqual({ state: 'failed', problem: 'problem.unavailable' })
    const page = read('../page/CostPage.tsx')
    expect(page).toContain("components.status === 'error' ? nowReadOf(components.problem).state")
    expect(page).toContain("problem: components?.status === 'error' ? nowReadOf(components.problem).problem : null")
    expect(page).not.toContain("problem: components?.status === 'error' ? 'problem.unavailable' : null")
    expect(page).toContain("overview: recordHref('overview')")
    // the card: the words and the door to Overview & variants — no danger banner, no "could not be worked out", no Try again
    const model: CostNowModel = { state: 'empty', problem: 'problem.noColourway', cost: null, rows: [], missing: 0, money, keepHeld: null, tabs: { materials: '/m', route: '/r', overview: '/w/demo/products/styles/s1?tab=overview' } }
    const html = render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined }))
    const text = textOf(html)
    expect(text).toContain('Nothing to cost yet: this product has no colourway. Add one on Overview & variants.')
    expect(html).toMatch(/<a [^>]*href="\/w\/demo\/products\/styles\/s1\?tab=overview"[^>]*>Overview &amp; variants<\/a>/)
    expect(text).not.toContain('could not be worked out')
    expect(text).not.toContain('Something went wrong on the server')
    expect(text).not.toContain('Try again')
    // the empty route / material list keeps its own words
    expect(textOf(render(createElement(CostNowCard, { model: { ...model, problem: null }, onKeep: () => undefined, onRetry: () => undefined })))).toContain('Nothing to cost yet: the material list or the route is empty.')
    for (const locale of LOCALES) for (const key of ['problem.noColourway', 'now.toOverview']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
    for (const locale of LOCALES) expect(CATALOGUE[locale]['cost-sheets']?.['verProblem.read.noColourway'], `${locale} cost-sheets`).toBeTruthy()
    expect(words('it')['problem.noColourway']).toContain('Panoramica e varianti')
  })

  it('SP-15 b: the Overhead line and the rates card say the SAME overhead — the live cost\'s own lines (a rule\'s % on the work, its amounts), never the settings\' percent alone', () => {
    const rule = (over: Partial<PlainLine>) => line({ category: 'OVERHEAD', source: 'OVERHEAD_RULE', sourceRecordType: 'OverheadRule', label: null, quantity: '1', uom: null, pct: null, ...over })
    const ruled: ComponentLine[] = [
      ...LINES.filter((entry) => entry.category !== 'OVERHEAD'),
      rule({ sourceRecordId: 'rule-labour', workCentreKind: 'SEWING', unitCost: '11', cost: '11', pct: '25' }),
      rule({ sourceRecordId: 'rule-labour', workCentreKind: 'CUTTING', unitCost: '1.94', cost: '1.94', pct: '25' }),
      rule({ sourceRecordId: 'rule-minute', workCentreKind: 'SEWING', quantity: '64', unitCost: '0.05', cost: '3.2' }),
      rule({ sourceRecordId: 'rule-piece', unitCost: '2.75', cost: '2.75' }),
    ]
    const facts = overheadOf({ lines: ruled }, '52')
    expect(facts).toEqual({ onWork: { low: 25, high: 25 }, onAll: null, fixed: '5.95' })
    expect(overheadWordsOf(facts, 'how', money)).toEqual({ key: 'now.how.overheadWorkPlus', params: { pct: 25, amount: '€5.95' } })
    expect(overheadWordsOf(facts, 'card', money)).toEqual({ key: 'ratesCard.overheadWorkPlus', params: { pct: 25, amount: '€5.95' } })
    expect(howOf({ lines: ruled }, '52', 'overhead', money)).toEqual({ key: 'now.how.overheadWorkPlus', params: { pct: 25, amount: '€5.95' } })
    // a rule's percent alone: "25 % on the work" (the design's words, cost.js:62 / :90)
    const workOnly = ruled.filter((entry) => entry.sourceRecordId !== 'rule-minute' && entry.sourceRecordId !== 'rule-piece')
    expect(howOf({ lines: workOnly }, '52', 'overhead')).toEqual({ key: 'now.how.overheadWork', params: { pct: 25 } })
    expect(overheadWordsOf(overheadOf({ lines: workOnly }, '52'), 'card')).toEqual({ key: 'ratesCard.overheadWork', params: { pct: 25 } })
    // two rules of different percents: the lowest and the highest
    expect(overheadOf({ lines: [rule({ sourceRecordId: 'a', pct: '20', cost: '1' }), rule({ sourceRecordId: 'b', pct: '25', cost: '1' })] }, '52')?.onWork).toEqual({ low: 20, high: 25 })
    expect(overheadWordsOf({ onWork: { low: 20, high: 25 }, onAll: null, fixed: null }, 'card')).toEqual({ key: 'ratesCard.overheadWork', params: { pct: '20–25' } })
    // amounts only; the settings' percent (no rule in force) keeps "on the materials and the work"; none: no overhead
    expect(overheadWordsOf({ onWork: null, onAll: null, fixed: '2.75' }, 'card', money)).toEqual({ key: 'ratesCard.overheadFixed', params: { amount: '€2.75' } })
    expect(overheadOf({ lines: LINES }, '52')).toEqual({ onWork: null, onAll: 12, fixed: null })
    expect(howOf({ lines: LINES }, '52', 'overhead')).toEqual({ key: 'now.how.overheadPct', params: { pct: 12 } })
    expect(overheadOf({ lines: [] }, '52')).toBeNull()
    expect(overheadWordsOf(null, 'card')).toEqual({ key: 'ratesCard.noOverhead' })
    expect(overheadWordsOf(null, 'how')).toEqual({ key: 'now.how.overhead' })
    // the card: the same facts; not read (undefined) → no overhead words at all, never a made-up figure
    const rows = deptRatesOf(looks, [])
    expect(routeRatesWordsOf({ routeDepartments: ['dept-1'], rows, overhead: facts }, (amount) => `€${amount}`)).toEqual([{ key: 'ratesCard.cpmNone' }, { key: 'ratesCard.overheadWorkPlus', params: { pct: 25, amount: '€5.95' } }])
    expect(routeRatesWordsOf({ routeDepartments: ['dept-1'], rows, overhead: undefined }, (amount) => amount)).toEqual([{ key: 'ratesCard.cpmNone' }])
    const page = read('../page/CostPage.tsx')
    // owr-f1-b (item 3): moved — the same fact, held once for the card and the rates window's Overhead field
    expect(page).toContain('const overheadNow = view && size ? overheadOf(view, size) : undefined')
    expect(page).toContain('rows: deptRatesOf(looks, rateRows), overhead: overheadNow }')
    expect(page).toContain('how: howOf(view, size, part.part, (amount) => money(amount))')
    expect(page).not.toMatch(/setSettings|rows: deptRatesOf\(looks, rateRows\), settings \}/)
    for (const locale of LOCALES) for (const key of ['now.how.overheadWork', 'now.how.overheadWorkPlus', 'now.how.overheadFixed', 'ratesCard.overheadWork', 'ratesCard.overheadWorkPlus', 'ratesCard.overheadFixed']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
    expect(words('en')['now.how.overheadWork']).toBe('{pct} % on the work: rent, power, the people who do not sew')
    expect(words('en')['ratesCard.overheadWork']).toBe('overhead **{pct} %** on the work')
  })

  it('SP-15 a: on a phone the cost sheet is ONE grid a row (part · For one piece 92 px · Share 54 px, the "How" line under it) — no head, no label before a figure', () => {
    const css = read('cost.css')
    const phone = css.slice(css.indexOf('@container fw-ct (max-width: 719px) {'))
    expect(phone.length).toBeGreaterThan(0)
    expect(phone).toContain('.fw-ct-table.fw-ct-sheet thead {\n    display: none;')
    expect(phone).toContain('.fw-ct-table.fw-ct-sheet tr {\n    display: grid;\n    grid-template-columns: minmax(0, 1fr) 92px 54px;')
    expect(phone).toContain('.fw-ct-table.fw-ct-sheet td:nth-child(2) {\n    grid-column: 1 / -1;\n    grid-row: 2;')
    expect(phone).toContain('.fw-ct-table.fw-ct-sheet td:empty {\n    display: none;')
    expect(phone).toContain('.fw-ct-table.fw-ct-sheet td.fw-ct-num {\n    text-align: end;')
    expect(phone).toContain('.fw-ct-table.fw-ct-sheet .fw-ct-cx {\n    grid-template-columns: minmax(0, 1fr) auto 44px;')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    expect(css).not.toContain('@media')
    // the rendered sheet: its class, and no "label before a figure" in a group row any more
    const cost = costOfOne({ split: SPLIT }, '52')!
    const model: CostNowModel = { state: 'ready', problem: null, cost, rows: cost.parts.map((part) => ({ part: part.part, amount: part.amount, share: part.share, how: howOf({ lines: LINES }, '52', part.part), lines: [], more: 0 })), missing: 0, money, keepHeld: null }
    const html = render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined }))
    expect(html).toContain('class="fw-ct-table fw-ct-sheet"')
    expect(html).not.toContain('data-label=')
  })

  it('SP-15 f: the group rows on the grey band, "Cost now" over a strong rule (v2.css:1234-1235)', () => {
    const css = read('cost.css')
    expect(css).toContain('.fw-ct-sheet .fw-ct-group td {\n  background: var(--nds-surface-sunken);\n  border-top: 1px solid var(--nds-border);')
    expect(css).toContain('.fw-ct-sheet .fw-ct-total td {\n  border-top: 2px solid var(--nds-border-strong);')
    expect(css).toContain('font-size: var(--nds-font-size-md);')
  })

  it('SP-15 c: the Work lines in the route\'s order (cost.js:61), not by amount; a line of no step after them', () => {
    const work = [
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-stitch', cost: '48.25' }),
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-cut', cost: '7' }),
      line({ category: 'LABOUR', source: 'PIECE_RATE', sourceRecordType: 'PieceRateEntry', sourceRecordId: 'pr-1', cost: '5' }),
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-quality', cost: '3.6' }),
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-pack', cost: '1.05' }),
    ]
    expect(inRouteOrder(work, ['op-cut', 'op-stitch', 'op-quality', 'op-pack']).map((entry) => entry.sourceRecordId)).toEqual(['op-cut', 'op-stitch', 'op-quality', 'op-pack', 'pr-1'])
    expect(inRouteOrder(work, []).map((entry) => entry.sourceRecordId)).toEqual(work.map((entry) => entry.sourceRecordId))
    expect(read('../page/CostPage.tsx')).toContain("const lines = part.part === 'work' ? inRouteOrder(all, stepIds) : all")
  })

  it('SP-15 e: "By size" as the design — from the live cost, Size · Materials · Cost now · Against <base>, the answer sentence; the version\'s surcharges under More', () => {
    const sized = {
      sizes: ['50', '52', '54'],
      lines: [line({ category: 'LEATHER', size: '54', cost: '30' }), ...LINES.filter((entry) => entry.size === null)],
      split: [
        { size: '50', categories: [{ category: 'LEATHER' as const, amount: costAmount('27') }, { category: 'LABOUR' as const, amount: costAmount('50') }], knownTotal: costAmount('77'), total: costAmount('77'), complete: true },
        { size: '52', categories: [{ category: 'LEATHER' as const, amount: costAmount('28') }, { category: 'MATERIAL' as const, amount: costAmount('2') }, { category: 'LABOUR' as const, amount: costAmount('50') }], knownTotal: costAmount('80'), total: costAmount('80'), complete: true },
        { size: '54', categories: [{ category: 'LEATHER' as const, amount: costAmount('32') }, { category: 'LABOUR' as const, amount: costAmount('50') }], knownTotal: costAmount('82'), total: costAmount('82'), complete: true },
      ],
    }
    const costs = sizeCostsOf(sized, '52', (amount) => `€${amount}`)!
    expect(costs.base).toBe('52')
    expect(costs.rows).toEqual([
      { size: '50', base: false, materials: '27.00', total: '77.00', against: '-3.00' },
      { size: '52', base: true, materials: '30.00', total: '80.00', against: '0.00' },
      { size: '54', base: false, materials: '32.00', total: '82.00', against: '2.00' },
    ])
    expect(costs.answer).toEqual({ key: 'size.answer', params: { size: '54', amount: '€2.00' } })
    // not sized: one size, or no line that differs by size → no card
    expect(sizeCostsOf({ ...sized, sizes: ['52'] }, '52')).toBeNull()
    expect(sizeCostsOf({ ...sized, lines: LINES.filter((entry) => entry.size === null) }, '52')).toBeNull()
    // no size far from the base (≥ € 1 and 2 %); the base not known
    expect(sizeCostsOf({ ...sized, split: sized.split.map((cell) => ({ ...cell, total: costAmount('80'), knownTotal: costAmount('80') })) }, '52')?.answer).toEqual({ key: 'size.near' })
    expect(sizeCostsOf({ ...sized, split: sized.split.map((cell) => (cell.size === '52' ? { ...cell, total: asMoney('cost', null), complete: false } : cell)) }, '52')?.answer).toEqual({ key: 'size.baseUnknown' })
    const html = render(createElement(SizeCostCard, { model: { ...costs, money: (amount: string | null | undefined) => `€${amount}` } }))
    const text = textOf(html)
    for (const part of ['By size', 'Size', 'Materials', 'Cost now', 'Against 52', 'From size 54 one piece costs €2.00 or more above the base size. A size surcharge keeps the margin.', 'base', '+ €2', '− €3']) expect(text, part).toContain(part)
    expect(html).toContain('<b>54</b>')
    expect(html).toContain('class="fw-ct-base"')
    expect(html).toContain('fw-sec-tile fw-sec-tone-blue')
    expect(html).toContain('lucide-ruler')
    expect(html).toContain('<span class="fw-sec-n">3</span>')
    expect(text).not.toMatch(/Suggested surcharge|Use/)
    const view = read('../page/view/CostPageView.tsx')
    expect(view).toContain('{model.sizes ? (')
    expect(view).toContain('<SizeCostCard model={model.sizes} />')
    expect(view).toContain('{sheets.bySize && <BySizeCard model={sheets.bySize} actions={actions.sheets?.bySize} />}')
    expect(view.indexOf('<BySizeCard')).toBeGreaterThan(view.indexOf('<Disclosure'))
    const css = read('cost.css')
    expect(css).toContain('.fw-ct-sizes .fw-ct-base td {\n  background: var(--nds-primary-soft);')
    for (const locale of LOCALES) for (const key of ['size.title', 'size.info', 'size.col.size', 'size.col.materials', 'size.col.now', 'size.col.against', 'size.base', 'size.answer', 'size.near', 'size.baseUnknown', 'size.notKnown']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
    expect(words('en')['size.title']).toBe('By size')
  })
})

// ---- owr-s4-20b (look round 4 SP-13 a–b, SP-15 g–j, SP-16; prototype js/cost.js:48, :53, :61, :86-91, :98, :109) ----------------------
describe('owr-s4-20b — the Cost tab and the rates window, look round 4 (bugs first)', () => {
  const looks = deptLooksOf(DEPT_ROWS, 'en')
  const read = (file: string) => readFileSync(join(HERE, file), 'utf8')
  const money = (amount: string | null | undefined) => (amount == null ? '—' : `€${amount}`)
  const RATE_LIMITED = new ApiError('rate_limited', 429, 'rate_limited', 'Too many requests.')

  it('SP-15 i (bug): kept versions in the table but none in force — the line on top says the card\'s words, never "No standard cost is kept yet"', () => {
    // JKT-01: "Standard cost, kept" lists version 2 and version 1, the price against cost has no standard in force, no rough standard
    expect(topLineOf({ kept: null, shownKept: 2, costNow: null, rows: [], targetPct: '20' }, euro)).toEqual([{ key: 'top.notInForce' }, { key: 'top.nowUnknown' }, { key: 'top.noPrices' }])
    // none kept at all: the old words stay true
    expect(topLineOf({ kept: null, shownKept: 0, costNow: null, rows: [], targetPct: '20' }, euro)[0]).toEqual({ key: 'top.rough' })
    expect(topLineOf({ kept: null, costNow: null, rows: [], targetPct: '20' }, euro)[0]).toEqual({ key: 'top.rough' })
    // a rough standard in force: the line names it (the card says "No kept version counts today. The orders count with the rough standard …")
    expect(topLineOf({ kept: null, rough: { amount: '160', kind: 'Jacket' }, shownKept: 2, costNow: null, rows: null, targetPct: '20' }, euro)[0]).toEqual({ key: 'top.roughAmount', params: { amount: '€160' } })
    // a standard in force: its version, whatever the table holds
    expect(topLineOf({ kept: { amount: '377.21', version: 2, keptAt: '2026-11-12T09:15:00Z' }, shownKept: 2, costNow: null, rows: null, targetPct: '20' }, euro)[0]).toEqual({ key: 'top.kept', params: { amount: '€377.21', version: 2 } })
    // ONE state, ONE sentence: the line's words are the card's (without the card's door to Settings › Types)
    expect(words('en')['top.notInForce']).toBe('No kept version counts today, and its kind has no rough standard.')
    expect(words('en')['kept.notInForce']).toBe(words('en')['top.notInForce']!.replace(/\.$/, ' (Products › Product set-up › Kinds of product).'))
    expect(words('it')['top.notInForce']).toBe('Oggi non vale nessuna versione tenuta e il suo tipo non ha uno standard indicativo.')
    expect(words('it')['kept.notInForce']).toBe(words('it')['top.notInForce']!.replace(/\.$/, ' (Prodotti › Impostazione prodotti › Tipi di prodotto).'))
    // the page: the line and the card read the SAME count of kept versions
    const page = read('../page/CostPage.tsx')
    expect(page).toContain('const keptCount = versionRows ? keptVersionsOf(versionRows).length : 0')
    expect(page).toContain('shownKept: keptCount,')
    expect(page).toContain('answer: keptAnswerOf(keptNow, money, day, rough, keptCount),')
  })

  it('SP-13 a (bug): the rates window\'s reference leather is THE main material by the ONE rule (the leathers read\'s `mainMaterial`) — JKT-01 / JKT-02 have one', () => {
    const row = (itemId: string | null, name: string, main = false) => ({ valueId: `v-${name}`, itemId, code: name.slice(0, 3).toUpperCase(), name, nameI18n: null, main })
    const lines = [
      { item: { id: 'lea-100', name: 'Seed cowhide 1.2 mm', kind: 'LEATHER' } },
      { item: { id: 'pro-300', name: 'Seed shoulder protector level 2', kind: 'PROTECTOR' } },
      { item: { id: 'lin-200', name: 'Seed mesh lining', kind: 'TEXTILE' } },
    ]
    // JKT-01 / JKT-02: no leather group, the leather line not marked main — the rule's step 3 names its leather line (was: no reference)
    expect(referenceLeatherOf({ mainMaterial: ['Seed cowhide 1.2 mm'], leathers: [] }, lines)).toEqual({ itemId: 'lea-100', name: 'Seed cowhide 1.2 mm' })
    // the product's leathers (step 1): the main one first, its material from its row
    expect(referenceLeatherOf({ mainMaterial: ['Kangaroo', 'Cowhide'], leathers: [row('kan', 'Kangaroo', true), row('cow', 'Cowhide')] }, lines)).toEqual({ itemId: 'kan', name: 'Kangaroo' })
    // a main line of another kind (step 2: a fabric product): no main LEATHER — the window says so
    expect(referenceLeatherOf({ mainMaterial: ['Seed mesh lining'], leathers: [] }, lines)).toBeNull()
    // a name the material list read here does not hold (another revision in view): the window finds the leather by its name
    expect(referenceLeatherOf({ mainMaterial: [' Demo goat 1.1 mm '], leathers: [] }, lines)).toEqual({ itemId: null, name: 'Demo goat 1.1 mm' })
    // none chosen: null ("no main leather yet"); not read: undefined (nothing said)
    expect(referenceLeatherOf({ mainMaterial: [], leathers: [] }, lines)).toBeNull()
    expect(referenceLeatherOf({ mainMaterial: ['  '], leathers: [] }, lines)).toBeNull()
    expect(referenceLeatherOf(undefined, lines)).toBeUndefined()
    // the page: ONE rule — the leathers read (the record's, else its own), never the cost in each leather's `main` or a main line
    const page = read('../page/CostPage.tsx')
    expect(page).toContain('reference={referenceLeatherOf(leathersView, bomItems ?? [])}')
    expect(page).toContain("const recordLeathers = model.leathers?.status === 'ready' ? model.leathers.value : null")
    expect(page).toContain('getLeathers(api, style.id, control.signal).then(')
    expect(page).toContain('const leathersView = recordLeathers ?? ownLeathers')
    expect(page).not.toContain('mainLeatherOf')
    expect(page).not.toContain('isMainLine')
    expect(page).not.toMatch(/referenceLeatherOf\(leatherRead/)
    expect(read('route-lines.ts')).toContain("const name = leathers.mainMaterial.map((entry) => entry.trim()).find((entry) => entry !== '')")
  })

  it('the 429 words (SP-13 b, SP-16): a rate limit says "Too many requests" in the Cost tab — never "Something went wrong on the server"', () => {
    expect(problemKeyOf(RATE_LIMITED)).toBe('problem.rateLimited')
    expect(problemKeyOf({ kind: 'rate_limited' })).toBe('problem.rateLimited')
    // Keep's and the rates' save refusal fall back to the same key
    expect(refusalOf(RATE_LIMITED)).toEqual({ key: 'problem.rateLimited' })
    expect(refusalOf(RATE_LIMITED, [])).toEqual({ key: 'problem.rateLimited' })
    // the live cost's read (cost-sheets words) → the card's failed state with its own words
    expect(readProblem(RATE_LIMITED)).toBe('verProblem.read.rateLimited')
    expect(nowReadOf('verProblem.read.rateLimited')).toEqual({ state: 'failed', problem: 'problem.rateLimited' })
    expect(writeProblem(RATE_LIMITED)).toEqual({ key: 'verProblem.write.rateLimited', reload: false })
    // the other kinds keep theirs
    expect(problemKeyOf({ kind: 'internal' })).toBe('problem.unavailable')
    expect(readProblem(new ApiError('internal', 500, 'internal', 'x'))).toBe('verProblem.read.unavailable')
    expect(words('en')['problem.rateLimited']).toBe('Too many requests: wait a moment, then try again.')
    expect(words('it')['problem.rateLimited']).toBe('Troppe richieste: attendi un momento, poi riprova.')
    const sheets = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['cost-sheets'] ?? {}
    expect(sheets('en')['verProblem.read.rateLimited']).toBe('Too many requests: wait a moment, then try again.')
    expect(sheets('it')['verProblem.read.rateLimited']).toBe('Troppe richieste: attendi un momento, poi riprova.')
    expect(sheets('en')['verProblem.write.rateLimited']).toBe('Not saved: too many requests. Wait a moment, then try again.')
    expect(sheets('it')['verProblem.write.rateLimited']).toBe('Non salvato: troppe richieste. Attendi un momento, poi riprova.')
    // the card as KS-01 showed it on a 429 (`SP-16-ks01-429-phone-light`): its own words, the Try again stays
    const model: CostNowModel = { state: 'failed', problem: nowReadOf(readProblem(RATE_LIMITED)).problem, cost: null, rows: [], missing: 0, money, keepHeld: null }
    const text = textOf(render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined })))
    expect(text).toContain('Too many requests: wait a moment, then try again.')
    expect(text).not.toContain('Something went wrong on the server')
  })

  it('SP-15 h: the released revision takes the SAME Work-line rule — the route\'s order, the department flags, the rates sentence (no branch on the revision\'s state)', () => {
    // the look's released JKT-02 (`SP-17-pre`) had its BOM and routing reads refused with 429 (the page text's `bad=` list: …/revisions/<id>/bom,
    // …/routing): with no route read the lines fall back to their work centres. The rule itself reads no revision state:
    const page = read('../page/CostPage.tsx')
    const facts = page.slice(page.indexOf('const routeSteps = '), page.indexOf('const bomItems = '))
    expect(facts).toContain("const routeSteps = model.routing.status === 'ready' ? model.routing.value.steps : null")
    expect(facts).not.toMatch(/DRAFT|RELEASED|frozen|revision\.status/)
    // an old released routing: each step's department is its kind's (routing contracts `department`: its own, else its kind's)
    const released = [
      { id: 'op-cut', department: { id: 'dept-2', number: 2 } },
      { id: 'op-stitch', department: { id: 'dept-4', number: 4 } },
      { id: 'op-quality', department: { id: 'dept-5', number: 5 } },
      { id: 'op-pack', department: { id: 'dept-6', number: 6 } },
    ]
    const depts = stepDepartmentsOf(released, looks)
    expect(released.map((step) => depts.get(step.id)?.shortName)).toEqual(['Cutting', 'Stitching', 'Quality', 'Packing'])
    const work = [
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-stitch', workCentreKind: 'SEWING', cost: '48.25' }),
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-cut', workCentreKind: 'CUTTING', cost: '7' }),
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-quality', workCentreKind: 'INSPECTION', cost: '3.6' }),
      line({ category: 'LABOUR', source: 'ROUTING', sourceRecordType: 'RoutingOperation', sourceRecordId: 'op-pack', workCentreKind: 'PACKING', cost: '1.05' }),
    ]
    const ordered = inRouteOrder(work, released.map((step) => step.id))
    expect(ordered.map((entry) => lineDepartmentOf(entry, depts)?.shortName)).toEqual(['Cutting', 'Stitching', 'Quality', 'Packing'])
    const rate = (over: Partial<RateRow>): RateRow => ({ id: 'r', companyId: 'c1', workCentreKind: 'CUTTING', departmentId: null, costPerMinute: '0.50', currency: 'EUR', plannedEfficiencyPct: '100', validFrom: '2026-01-01', status: 'ACTIVE', inForce: true, version: 1, ...over })
    const rows = deptRatesOf(looks, [rate({ id: 'a', departmentId: 'dept-2', costPerMinute: '0.50' }), rate({ id: 'b', departmentId: 'dept-4', costPerMinute: '0.50' }), rate({ id: 'c', departmentId: 'dept-5', costPerMinute: '0.45' }), rate({ id: 'd', departmentId: 'dept-6', costPerMinute: '0.30' })])
    expect(routeRatesWordsOf({ routeDepartments: released.map((step) => step.department.id), rows, overhead: { onWork: { low: 25, high: 25 }, onAll: null, fixed: '7.58' } }, (amount) => `€${Number(amount).toFixed(2)}`)).toEqual([
      { key: 'ratesCard.cpmRange', params: { low: '€0.30', high: '€0.50' } },
      { key: 'ratesCard.eff', params: { pct: 100 } },
      { key: 'ratesCard.overheadWorkPlus', params: { pct: 25, amount: '€7.58' } },
    ])
  })

  it('SP-15 j: a group row\'s "How it is worked out" is regular weight and muted (cost.js:53 `<td class="small muted">`), its name and amount stay bold', () => {
    const css = read('cost.css')
    expect(css).toContain('.fw-ct-group td.fw-ct-how {\n  color: var(--nds-text-2);\n  font-weight: var(--nds-font-weight-normal);\n}')
    expect(css).toContain('.fw-ct-group td {\n  font-weight: var(--nds-font-weight-semibold);\n}')
    const cost = costOfOne({ split: SPLIT }, '52')!
    const model: CostNowModel = { state: 'ready', problem: null, cost, rows: cost.parts.map((part) => ({ part: part.part, amount: part.amount, share: part.share, how: howOf({ lines: LINES }, '52', part.part), lines: [], more: 0 })), missing: 0, money, keepHeld: null }
    const html = render(createElement(CostNowCard, { model, onKeep: () => undefined, onRetry: () => undefined }))
    // one how cell per group row (the four parts), none on a sub row or the total
    expect(html.match(/<td class="fw-ct-how">/g)).toHaveLength(cost.parts.length)
  })

  it('SP-16: with no What if (no cost now — KS-01 has no colourway) the rates card takes the whole row; What if │ rates side by side otherwise (cost.js:91)', () => {
    const view = read('../page/view/CostPageView.tsx')
    expect(view).toContain('{whatIf ? (\n              <div className="fw-ct-pair">\n                {whatIf}\n                {rates}\n              </div>\n            ) : (\n              rates\n            )}\n            <KeptCard model={model.kept} />')
    // the sized product keeps By size │ What if, then the kept versions, then the rates the whole row
    expect(view).toContain('<div className="fw-ct-pair">\n              <SizeCostCard model={model.sizes} />\n              {whatIf}\n            </div>\n            <KeptCard model={model.kept} />\n            {rates}')
    expect(view.match(/className="fw-ct-pair"/g)).toHaveLength(2)
  })
})
