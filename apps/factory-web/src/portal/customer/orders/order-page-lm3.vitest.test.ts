import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { OrderLine } from './api'
import { bandChipsOf, orderBandOf, orderTabsOf } from './band'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { chargesOf, LIFE_STEPS, lifeOf, lifeSteps, lineGroupsOf, linesAnswerOf, nextStepOf, whereAnswerOf } from './overview/look'
import { designScreen as recordScreen } from './record/fixtures'

/**
 * owb-po-lm3 — the order page matches the prototype (LM.md; look/S1.md row 4; design `rec.js orderBand / orderBody('portal') /
 * linesTab`, `ui.js lifeLine / mockViewer`): the band (Orders, the subject, Late only), the tab row (a dot, a tinted count, no zero),
 * Overview in the design's order (the five steps, NEXT STEP, PROGRESS BY LINE, the flowing sections with an icon tile each) and Lines
 * (the answer band, one card per product + material, Charges, Totals). Run through heavy.sh.
 */

const draw = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === id)!.model }), locale)
const en = orderWords('en')
const it_ = orderWords('it')
const FACTS = { ask: { held: null }, cancelHeld: null, reconfirm: null, confirmation: true, pay: null }

describe('the five steps and the next step (design lifeLine, nextBox)', () => {
  it('Sent · Confirmed · In production · Shipped · Delivered — never "Requested" or "Ready" as a step', () => {
    expect([...LIFE_STEPS]).toEqual(['sent', 'confirmed', 'production', 'shipped', 'delivered'])
    expect(lifeSteps({ life: 'confirmed', stage: null, shipped: 0, total: 3, partly: false }, en).map((step) => [step.label, step.state, step.sub])).toEqual([
      ['Sent', 'done', 'Done'],
      ['Confirmed', 'now', 'Now'],
      ['In production', 'next', 'To come'],
      ['Shipped', 'next', 'To come'],
      ['Delivered', 'next', 'To come'],
    ])
    expect(lifeSteps({ life: 'production', stage: 'Sewing', shipped: 0, total: 3, partly: false }, en)[2]).toMatchObject({ state: 'now', sub: 'Sewing' })
    expect(lifeSteps({ life: 'production', stage: null, shipped: 0, total: 3, partly: false }, en)[2]!.sub).toBe('Now')
    expect(lifeSteps({ life: 'ready', stage: null, shipped: 0, total: 3, partly: false }, en)[2]!.sub).toBe('Ready to ship')
    expect(lifeSteps({ life: 'shipped', stage: null, shipped: 2, total: 7, partly: true }, en)[3]!.sub).toBe('2 of 7 shipped')
    expect(lifeSteps({ life: 'delivered', stage: null, shipped: 7, total: 7, partly: false }, en).every((step) => step.state === 'done')).toBe(true)
    for (const step of lifeSteps({ life: 'sent', stage: null, shipped: 0, total: 1, partly: false }, it_)) expect(step.label + step.sub).not.toMatch(/look\./)
  })

  it('every status has its place; the answer and the next step are the design’s words', () => {
    expect(CUSTOMER_ORDER_STATUSES.map((status) => lifeOf(status))).toEqual(['sent', 'confirmed', 'production', 'ready', 'shipped', 'shipped', 'delivered', 'gone'])
    // owb-po-lm6 (look round 3, on purpose): a partly shipped order stands on Shipped as its chip says ("Shipped · 2 of 7"); the pieces
    // still made keep In production "now" with their note.
    expect(lifeOf('PARTLY_SHIPPED')).toBe('shipped')
    expect(whereAnswerOf({ life: 'shipped', stage: 'Sewing', partly: { shipped: 2, total: 7 } }, en).head).toBe('Shipped · 2 of 7')
    const steps = lifeSteps({ life: 'shipped', stage: 'Sewing', stageNote: 'Sewing · 32 of 40 sewn', shipped: 2, total: 7, partly: true, productionNow: true }, en)
    expect(steps[2]).toMatchObject({ state: 'now', sub: 'Sewing · 32 of 40 sewn' })
    expect(steps[3]).toMatchObject({ state: 'now', sub: '2 of 7 shipped' })
    expect(whereAnswerOf({ life: 'confirmed', stage: null }, en)).toEqual({ head: 'Confirmed', line: 'The factory prepares the work.' })
    expect(whereAnswerOf({ life: 'production', stage: 'Sewing' }, en).head).toBe('In production · Sewing')
    expect(nextStepOf('confirmed', false, en)).toBe('The factory prints the pages and starts the work.')
    expect(nextStepOf('production', true, en)).toBe('The factory makes your pieces.')
    expect(nextStepOf('sent', false, en)).toBe('The factory reads it and confirms it.')
  })
})

describe('the band and the tab row (design orderBand, recTabs)', () => {
  it('"‹ Orders", the subject in the title, ONE extra chip: Late (no Urgent, no Made from)', () => {
    const band = orderBandOf({ words: en, record: orderRecord({ subject: 'Race suits 2027' } as never), prefix: PREFIX, facts: FACTS })
    expect(band.back?.label).toBe('Orders')
    expect(band.title).toMatch(/ · Race suits 2027$/)
    const late = { health: { code: 'LATE', words: { en: 'Late', it: 'In ritardo' }, reason: null }, urgency: { code: 'URGENT' } } as never
    expect(bandChipsOf({ production: late }, 'IN_PRODUCTION')).toEqual({ health: { computed: 'LATE', raised: null } })
    expect(bandChipsOf({ production: late }, 'DELIVERED')).toBeNull()
    expect(readFileSync(new URL('./band.ts', import.meta.url), 'utf8')).not.toMatch(/madeFrom|band\.urgent/)
  })

  it('a zero is no count; an open payment tints Money’s count; a revised order or a late one puts a dot after Overview', () => {
    const record = orderRecord()
    const tabs = orderTabsOf({ words: en, record: { ...record, shipments: { shown: 0, onTheWay: 0 } }, prefix: PREFIX, toConfirm: false, files: 0, money: true })
    expect(tabs.find((tab) => tab.id === 'shipments')!.count).toBeNull()
    expect(tabs.find((tab) => tab.id === 'files')!.count).toBeNull()
    const open = { ...record, deposits: [{ id: 'd1', kind: 'DEPOSIT', status: 'OPEN', amount: 100, currency: 'EUR', dueDate: '2026-12-01', paidAt: null, paidAmount: 0 }] }
    const money = orderTabsOf({ words: en, record: open, prefix: PREFIX, toConfirm: true, files: 3, money: true })
    expect(textOf(render(money.find((tab) => tab.id === 'money')!.label as never))).toBe('Money 1')
    expect(render(money.find((tab) => tab.id === 'overview')!.label as never)).toContain('class="fw-ptab-dot t-yellow"')
    const late = orderTabsOf({ words: en, record, prefix: PREFIX, toConfirm: false, files: null, late: true })
    expect(render(late[0]!.label as never)).toContain('class="fw-ptab-dot t-red"')
  })
})

describe('Overview in the design’s order (orderBody portal › overview)', () => {
  it('Where your order is (wide) → NEXT STEP → the flow: Asks & changes · Next dates · What you pay · Order facts; each head an icon tile', () => {
    for (const id of ['overview', 'ov-early', 'ov-prod', 'ov-delivered']) {
      const html = draw(id)
      const text = textOf(html)
      const order = ['Where your order is', 'Next step', 'Asks &amp; changes', 'Next dates', 'What you pay', 'Order facts'].map((title) => html.indexOf(title))
      expect(order.every((index) => index >= 0), id).toBe(true)
      expect([...order].sort((a, b) => a - b), id).toEqual(order)
      for (const step of ['Sent', 'Confirmed', 'In production', 'Shipped', 'Delivered']) expect(text, `${id} ${step}`).toContain(step)
      expect(text, id).not.toContain('Requested')
      expect(text, id).not.toContain('Made from your')
      expect(html.match(/class="fw-pord-sec-tile fw-pord-tone-/g)?.length ?? 0, id).toBeGreaterThanOrEqual(5)
    }
  })

  it('a confirmed order: "Confirmed. The factory prepares the work.", PROGRESS BY LINE with each line, All lines; Pieces · Promised · Open points', () => {
    const text = textOf(draw('ov-early'))
    expect(text).toContain('Confirmed. The factory prepares the work.')
    expect(text).toContain('Progress by line')
    expect(text).toContain('The factory prepares it')
    expect(text).toContain('All lines')
    for (const fact of ['Pieces', 'Promised', 'Open points']) expect(text).toContain(fact)
  })

  // owr-s2-6 (G2, walks 44 + 50; moved on purpose — was "Review and confirm"): the design's notice (P/rec.js:89) — "Please accept the new
  // order." · See the lines · Accept the new order; its window keeps the typed name (D14).
  it('a revised order: ONE notice line above everything — "Please accept the new order.", See the lines, Accept the new order; a reader without prices reads what you pay in words', () => {
    const html = draw('overview-reconfirm')
    expect(html.indexOf('The factory changed your order.')).toBeLessThan(html.indexOf('Where your order is'))
    for (const words of ['Please accept the new order.', 'See the lines', 'Accept the new order']) expect(textOf(html)).toContain(words)
    expect(textOf(html)).not.toContain('Review and confirm')
    expect(textOf(draw('overview-reconfirm', 'it'))).toContain('Accettate il nuovo ordine')
    expect(textOf(draw('overview-no-prices'))).toContain('Prices are not part of your access.')
    expect(textOf(draw('overview-no-prices', 'it'))).toContain('I prezzi non fanno parte del vostro accesso.')
  })
})

describe('Lines in the design’s look (linesTab)', () => {
  const line = (over: Partial<OrderLine>): OrderLine => ({ ...orderRecord().lines[0]!, ...over })

  // owr-b-83 (F16, W3): the card's material is the line's LEATHER (`material`), never its colourway (a Black and a Red Kangaroo line: one card).
  it('one card per product + material, a charge is no line; the answer counts pieces, lines and charges', () => {
    const style = { code: 'RS', name: 'Race suit' }
    const lines = [line({ id: 'a', seq: 1, style, colourway: { code: 'BLK', name: 'Black' }, material: { name: 'Kangaroo' }, quantity: 1 }), line({ id: 'b', seq: 2, style, colourway: { code: 'RED', name: 'Red' }, material: { name: 'Kangaroo' }, quantity: 2 }), line({ id: 'c', seq: 3, style, colourway: { code: 'BLK', name: 'Black' }, material: null, quantity: 1 }), line({ id: 'f', seq: 4, kind: 'FEE', description: 'Rush fee', netAmount: 5000 } as never)]
    const groups = lineGroupsOf(lines, en)
    expect(groups.map((group) => [group.product, group.material, group.pieces])).toEqual([
      ['Race suit', 'Kangaroo', 3],
      ['Race suit', null, 1],
    ])
    expect(chargesOf(lines)).toEqual([{ id: 'f', label: 'Rush fee', amount: 5000 }])
    const answer = linesAnswerOf({ ...orderRecord(), lines }, en)
    expect(answer.pieces).toBe('4 pieces')
    expect(answer.rest).toBe('3 lines · 1 charge')
  })

  it('the tab: the answer band, "After Confirm a change is an ask", a card per product with its material, Charges and Totals', () => {
    const text = textOf(draw('lines'))
    expect(text).toMatch(/\d+ pieces? · \d+ lines? · \d+ charges?/)
    expect(text).toContain('After Confirm a change is an ask')
    expect(text).toContain('Charges')
    expect(text).toContain('No extra charge.')
    expect(text).toContain('Totals')
    expect(draw('lines')).toContain('id="line-group-1"')
    expect(textOf(draw('lines', 'it'))).toContain('Dopo la conferma una modifica è una richiesta')
  })
})

describe('the reads asked of the S1 lead, drawn behind .optional() the day they come', () => {
  it('the design waits: ONE notice, a pink dot on Overview, a WAITING ON YOU row; the mockup’s name; Remake of; the delivery way', () => {
    const html = draw('lm3-asked-reads')
    const text = textOf(html)
    expect(html.indexOf('The designer waits for your approval of the design.')).toBeLessThan(html.indexOf('Where your order is'))
    expect(text).toContain('The design waits for your approval')
    expect(html).toContain('class="fw-ptab-dot t-pink"')
    expect(text).toContain('Race-suits-mockup-1.pdf')
    // owr-s2-6 (P11 a; P/ui.js mockViewer — moved on purpose, the sub-line was the line's name): the file's name, then the page it is.
    expect(text).toContain('Race-suits-mockup-1.pdf A4 page · front and back on one page')
    expect(html).toContain('https://files.example.com/line-1.png')
    expect(text).toContain('Remake of Your order 9')
    expect(text).toContain('Alone, in its own box')
    expect(text).not.toContain('Need help with the graphics?')
    expect(textOf(draw('lm3-asked-reads', 'it'))).toContain('Il designer aspetta la vostra approvazione del disegno.')
  })

  it('absent (today’s reads): no notice, no dot, no Linked records — the place stays calm', () => {
    const html = draw('ov-early')
    expect(html).not.toContain('The designer waits')
    expect(html).not.toContain('fw-ptab-dot')
    expect(textOf(html)).not.toContain('Linked records')
  })
})

