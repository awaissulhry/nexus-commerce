import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import type { Locale } from '../../../lib/i18n/locales'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BRAND_BETA } from '../../../lib/testing/two-brands'
import { productionOrderSchema, type ProductionOrder } from '../production/api'
import type { OrderRecord } from './api'
import { at, dayAt, ORDER_ID, orderRecord, progressRead, requestsOf, shipmentsRead } from './design-data'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab'

/**
 * owr-s2-where-tiles (the Owner's picture of "Where your order is", 2026-12-02; prototype ui.js:70 deptStrip, rec.js:33 placeWords, :99) —
 * in production at + Progress the card draws the order's departments as tiles (the pieces there, "1 piece", the baskets' pictures, the
 * current one tinted), says "In production · Patch & print" in the answer and the step, and takes the department's tone; at Status
 * (no departments in the read) none of it. Made-up data only.
 */
const w = (en: string, it = en) => ({ it, en })
const look = (no: number, en: string, it: string, short: string, tone: string, icon: string) => ({ no, name: w(en, it), shortName: w(short, it), tone, icon })
const PATCH = look(3, 'Patchwork & printing', 'Patchwork e stampa', 'Patch & print', 'pink', 'layers')
const TILES = [
  { ...look(1, 'Pattern', 'Cartamodello', 'Pattern', 'blue', 'ruler'), pieces: 0, pictures: [] },
  { ...look(2, 'Cutting', 'Taglio', 'Cutting', 'orange', 'scissors'), pieces: 0, pictures: [] },
  { ...PATCH, pieces: 1, pictures: [{ small: { url: 'https://files.example.com/tiles/rider-19.png', expiresAt: at(1) } }] },
  { ...look(4, 'Stitching', 'Cucitura', 'Stitching', 'cyan', 'shirt'), pieces: 0, pictures: [] },
  { ...look(5, 'Quality check', 'Controllo qualità', 'Quality', 'purple', 'shield-check'), pieces: 0, pictures: [] },
  { ...look(6, 'Packing', 'Imballaggio', 'Packing', 'yellow', 'package'), pieces: 0, pictures: [] },
]

function production(over: Partial<ProductionOrder> = {}): ProductionOrder {
  return productionOrderSchema.parse({
    asOf: at(0),
    level: 'PROGRESS',
    levelWords: w('+ Progress', '+ Avanzamento'),
    urgencyOn: false,
    urgentUse: null,
    order: { id: ORDER_ID, customerRef: BRAND_BETA.customerRef, number: null, yourNumber: customerNumberOf('ORDER', 13), orderedOn: dayAt(-20), promiseDate: dayAt(10), originalPromiseDate: dayAt(10), promiseMoved: false },
    inProduction: true,
    stage: { code: 'SEWING', words: w('Sewing', 'Confezione'), since: dayAt(-3), next: null, ahead: 0, aheadWords: null, sewingNotCounted: false, sewingNotCountedWords: null, department: PATCH },
    health: null,
    waiting: { code: 'US', words: w('Waiting on us', 'Tocca a noi'), since: null },
    marks: { onHold: false, paused: false, partlyShipped: false, changePending: false, words: [] },
    holds: [],
    urgency: null,
    promiseHistory: [],
    progress: { asOf: at(0), refreshSeconds: 60, lines: [], whole: { ordered: 1, cut: 1, sewn: 0, inspected: 0, packed: 0 }, percent: 20 },
    departments: TILES,
    live: { events: [] },
    ...over,
  })
}

const record = (): OrderRecord => orderRecord({ yourNumber: customerNumberOf('ORDER', 13), status: 'IN_PRODUCTION' })
function model(read: ProductionOrder): OrderRecordViewModel {
  return {
    state: 'ready',
    record: record(),
    tab: 'overview',
    prefix: `/p/${BRAND_BETA.code}`,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'ready', read: progressRead() },
    requests: { state: 'ready', items: requestsOf() },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'ready', read },
  }
}
const where = (read: ProductionOrder, locale: Locale = 'en') => {
  const html = render(createElement(OverviewTab, { model: model(read), record: { ...record(), productionLevel: read.level }, actions: {} }), locale)
  return html.slice(html.indexOf('<section id="where"'), html.indexOf('</section>', html.indexOf('<section id="where"')))
}

describe('the portal card’s department tiles (+ Progress)', () => {
  it('the six tiles in route order: the pieces there, "—" where none, the baskets’ pictures, the current one tinted', () => {
    const html = where(production())
    expect(html.match(/class="fw-dept-tile /g)?.length).toBe(6)
    expect(textOf(html)).toMatch(/Pattern\s*Department 1:\s*0\s*pieces/)
    expect(textOf(html)).toMatch(/Patch & print\s*Department 3:\s*1\s*piece\b/)
    expect(html.match(/data-has="true"/g)?.length).toBe(1)
    expect(html).toContain('<span class="fw-dept-pic"><img src="https://files.example.com/tiles/rider-19.png" alt="" loading="lazy"/></span>')
  })

  it('the answer and the step name the department; the card takes its tone; Italian takes the catalogue’s short name', () => {
    const html = where(production())
    expect(textOf(html)).toContain('In production · Patch & print.')
    expect(html).toContain('fw-pord-sec-tile fw-pord-tone-pink')
    expect(textOf(where(production(), 'it'))).toContain('Patch e stampa')
  })

  it('at Status (the read sends no department): no tile, no department word, the life’s tone', () => {
    const html = where(production({ level: 'STATUS', departments: undefined, stage: { ...production().stage!, department: undefined } }))
    expect(html).not.toContain('fw-dept-tile')
    expect(textOf(html)).not.toContain('Patch & print')
    expect(html).toContain('fw-pord-sec-tile fw-pord-tone-orange')
  })

  it('the read parses an older answer without the new fields', () => {
    const older = { ...production(), departments: undefined, stage: { ...production().stage!, department: undefined } }
    expect(productionOrderSchema.parse(older).departments).toBeUndefined()
  })
})
