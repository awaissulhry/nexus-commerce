import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { recordSchema as draftRecordSchema } from '../../../../lib/order-draft/schema'
import { NOTHING_WRITTEN, textCardOf } from '../../../../lib/order-draft/written'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { LINE_BLK, LINE_RED, order } from '../_demo/fixtures'
import { orderSchema, type Order } from '../api'
import { DraftOverview } from '../draft/view/DraftOverview'
import { bandTagsOf } from './band/model'
import { base } from './fixtures'
import { flowWordsFor, ORDER_FLOW_NS } from './flow-words'
import { noMockupOf, waitingLinesOf } from './overview/waits'
import { promiseSinceOf } from './production/history'
import type { OrderRecordModel } from './record-model'
import { MockupViewer, OrderTextCard, remakeLinkOf, remakeOfWordsOf } from './view/overview/FlowParts'
import { LinkedCard } from './view/overview/LinkedCard'

/**
 * owr-buildc-f5f6s web (finish audit OFFICE-ORDERS rows 13, 21 + walk W15 "since"; plan-BUILD-C-f5f6.md, the lead's D1 A; P =
 * design/order-workflow-2026-11-25/prototype/js):
 *   row 13  Remake — the band's violet "Remake" tag on both bands (rec.js:81), Linked records' first row "Remake of <number> ›" (rec.js:110),
 *           the written card drawn for a remake even with nothing written, its head the violet flag "Remake of <number>" (ui.js:239-241);
 *           every door only with the office number the server gave (never a door from an id alone)
 *   row 21  the empty mockup viewer: "No mockup yet" + "An A4 PDF, a JPG or a PNG. It can come later." + "Attach a mockup" (ui.js:232-234),
 *           S2's ONE act (owr-s2-f3c) on the first line that waits for its mockup
 *   W15     Production › Dates & plan "since dd/mm": the SET row, else the order's confirm time (rec.js:455 `conf.t`)
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const PREFIX = '/w/demo'
const PAST = { id: '0190f0e2-1313-7000-8000-000000000013', number: 'SEED-SO-0013' }
type Flow = NonNullable<OrderRecordModel['flow']>
const FLOW = { legs: null, baskets: null } as unknown as Flow

describe('owr-buildc-f5f6s row 13: the schemas carry the server\'s remakeOf and confirmedAt (7a447a3ebf)', () => {
  it('the order read: remakeOf { id, number } | null, confirmedAt | null; both absent in an older answer', () => {
    const value = order('CONFIRMED')
    const parsed = orderSchema.parse({ ...value, remakeOf: PAST, confirmedAt: '2026-11-18T09:30:00.000Z' })
    expect(parsed.remakeOf).toEqual(PAST)
    expect(parsed.confirmedAt).toBe('2026-11-18T09:30:00.000Z')
    expect(orderSchema.parse({ ...value, remakeOf: null, confirmedAt: null })).toMatchObject({ remakeOf: null, confirmedAt: null })
    const older = orderSchema.parse(value)
    expect(older.remakeOf).toBeUndefined()
    expect(older.confirmedAt).toBeUndefined()
  })

  it('the office draft read: remakeOf.number (office readers with orders.view over that order); without it the rest still reads', () => {
    const record = kindsRecord({ request: { remakeOf: { id: PAST.id, yourNumber: { seq: 13, words: { en: 'Your order 13', it: 'Il vostro ordine 13' } }, number: PAST.number } } })
    expect(draftRecordSchema.parse(record).request.remakeOf?.number).toBe(PAST.number)
    const noNumber = kindsRecord({ request: { remakeOf: { id: PAST.id, yourNumber: { seq: 13, words: { en: 'Your order 13', it: 'Il vostro ordine 13' } } } } })
    expect(draftRecordSchema.parse(noNumber).request.remakeOf).toMatchObject({ id: PAST.id })
    expect(draftRecordSchema.parse(noNumber).request.remakeOf?.number).toBeUndefined()
  })
})

describe('owr-buildc-f5f6s row 13: the band\'s violet "Remake" tag on both bands (P rec.js:81)', () => {
  it('REMAKE carries the violet class (as HELP its pink); the class is the grid tones\' violet pair', () => {
    expect(bandTagsOf({ life: 'CONFIRMED', remake: true })).toEqual([{ kind: 'REMAKE', tone: 'neutral', key: 'tag.REMAKE', className: 'fw-band-tag-violet' }])
    expect(bandTagsOf({ life: 'CONFIRMED', remake: false })).toEqual([])
    expect(read('areas/sales/orders/record/band/view/band.css')).toContain('.nds-tag.fw-band-tag-violet { color: var(--nds-grid-tone-violet-fg); background: var(--nds-grid-tone-violet-bg); }')
  })

  it('the confirmed band passes the order read\'s remakeOf (null when not seen); the Draft / Sent band the request read\'s', () => {
    expect(read('areas/sales/orders/record/view/OrderRecordView.tsx')).toContain('design: model.flow?.design.state ?? null /* owb-of7 step 2 */, remake: !!order.remakeOf })')
    expect(read('areas/sales/orders/draft/view/OfficeDraftView.tsx')).toContain("restricted: !!model.restrict?.now /* the office read's flag (A2) */, remake: !!record?.request.remakeOf })")
  })
})

describe('owr-buildc-f5f6s row 13: the door to the remade order — only with its office number', () => {
  it('remakeLinkOf: the number → the order\'s page; no number, or no remake → no door', () => {
    expect(remakeLinkOf(PREFIX, PAST)).toEqual({ href: `${PREFIX}/sales/orders/${PAST.id}`, number: PAST.number })
    expect(remakeLinkOf(PREFIX, { id: PAST.id })).toBeNull()
    expect(remakeLinkOf(PREFIX, { id: PAST.id, number: '' })).toBeNull()
    expect(remakeLinkOf(PREFIX, null)).toBeNull()
    expect(remakeLinkOf(PREFIX, undefined)).toBeNull()
  })

  it('remakeOfWordsOf: "Remake of {number}" cut at its number, in en and it (the orders sheet\'s own words)', () => {
    expect(remakeOfWordsOf(flowWordsFor('en', 'office'))).toEqual({ lead: 'Remake of', tail: '' })
    expect(remakeOfWordsOf(flowWordsFor('it', 'office'))).toEqual({ lead: 'Rifacimento di', tail: '' })
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['linked.remakeOf'], locale).toBe(CATALOGUE[locale]['orders-sheet']?.['office.chip.remakeOf'])
  })
})

describe('owr-buildc-f5f6s row 13: Linked records\' first row "Remake of <number> ›" (P rec.js:110)', () => {
  const value = (remakeOf: Order['remakeOf']): Order => ({ ...order('IN_PRODUCTION'), remakeOf })
  const modelOf = (orderValue: Order): OrderRecordModel => {
    const record = base('owner', orderValue, { tab: 'overview' }).record
    return { ...record, can: { ...record.can, price: false, pricelists: false }, flow: FLOW } as unknown as OrderRecordModel
  }

  it('the confirmed page: the row first, a door to the order\'s page, counted; none without the server\'s number', () => {
    const remade = value(PAST)
    const html = render(createElement(LinkedCard, { order: remade, model: modelOf(remade) }), 'en')
    expect(html).toContain('Remake of <b>SEED-SO-0013</b>') // owr-buildc-lk1 (pin moved): the ONE Linked row, as the Draft / Sent page
    expect(html).toContain(`href="${modelOf(remade).prefix}/sales/orders/${PAST.id}"`)
    expect(html.indexOf('Remake of')).toBeLessThan(html.indexOf('Customer'))
    const plain = value(null)
    const without = render(createElement(LinkedCard, { order: plain, model: modelOf(plain) }), 'en')
    expect(textOf(without)).not.toContain('Remake of')
    const count = (markup: string) => Number(/<span class="fw-sec-n">(\d+)<\/span>/.exec(markup)?.[1] ?? 0)
    expect(count(html)).toBe(count(without) + 1)
    expect(render(createElement(LinkedCard, { order: remade, model: modelOf(remade) }), 'it')).toContain('Rifacimento di <b>SEED-SO-0013</b>')
  })

  it('the Draft / Sent page: the row first with the number bold; no number (the reader may not see that order) → no row', () => {
    const words = { seq: 13, words: { en: 'Your order 13', it: 'Il vostro ordine 13' } }
    const props = (remakeOf: object | null) => ({ record: kindsRecord({ request: { status: 'SENT', number: 'SEED-RQ-0001', remakeOf } as never }), life: 'SENT' as const, number: 'SEED-RQ-0001', customer: { id: 'party-1', name: 'Brand Alpha S.r.l.' }, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/sales/orders/new?draft=x&tab=lines' })
    const html = render(createElement(DraftOverview, props({ id: PAST.id, yourNumber: words, number: PAST.number })), 'en')
    expect(html).toContain(`href="/w/SCA/sales/orders/${PAST.id}"`)
    expect(html).toContain('Remake of <b>SEED-SO-0013</b>')
    expect(html).toMatch(/<span class="fw-sec-n">2<\/span>/) // Remake of · Customer
    const noNumber = render(createElement(DraftOverview, props({ id: PAST.id, yourNumber: words })), 'en')
    expect(noNumber).not.toContain(`/sales/orders/${PAST.id}`)
    expect(noNumber).not.toContain('Remake of <b>')
  })
})

describe('owr-buildc-f5f6s row 13: "The order as it was written" for a remake (P ui.js:239-241)', () => {
  const card = { subject: 'Made-up: team jackets', text: 'Made-up: 12 jackets with the yellow piping.', lines: [], files: [] }

  it('the head\'s violet flag "Remake of <number>" is a door (title as P); no remake: today\'s head, node for node', () => {
    const html = render(createElement(OrderTextCard, { card, remake: { href: `${PREFIX}/sales/orders/${PAST.id}`, number: PAST.number } }), 'en')
    const flag = /<a [^>]*class="fw-flow-flaglink"[^>]*>/.exec(html)?.[0] ?? ''
    expect(flag).toContain('title="Open the order it is a remake of"')
    expect(flag).toContain(`href="${PREFIX}/sales/orders/${PAST.id}"`)
    expect(html).toContain('nds-tag neutral fw-band-tag-violet')
    expect(textOf(html)).toContain('Remake of SEED-SO-0013')
    const plain = render(createElement(OrderTextCard, { card }), 'en')
    expect(plain).not.toContain('fw-flow-flaglink')
    expect(plain).not.toContain('fw-ro-head')
  })

  it('nothing written: "No text. Only a subject." (as the portal\'s card); lines in the customer\'s words say themselves', () => {
    expect(textOf(render(createElement(OrderTextCard, { card: NOTHING_WRITTEN }), 'en'))).toContain('No text. Only a subject.')
    expect(textOf(render(createElement(OrderTextCard, { card: NOTHING_WRITTEN }), 'it'))).toContain('Nessun testo. Solo un oggetto.')
    expect(textOf(render(createElement(OrderTextCard, { card }), 'en'))).not.toContain('No text.')
    expect(textOf(render(createElement(OrderTextCard, { card: { ...NOTHING_WRITTEN, lines: [{ seq: 1, words: 'Jacket with a hood' }] } }), 'en'))).not.toContain('No text.')
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['text.none'], locale).toBe(CATALOGUE[locale]['portal-orders']?.['look.written.noText'])
  })

  it('the confirmed page: drawn for a remake once the request\'s words are read, the flag only with the number; the Draft / Sent page too', () => {
    const tab = read('areas/sales/orders/record/view/OverviewTab.tsx')
    expect(tab).toContain('const remake = remakeLinkOf(model.prefix, order.remakeOf)')
    expect(tab).toContain('const written = model.flow.text ?? (order.remakeOf && model.flow.textRead !== false ? NOTHING_WRITTEN : null)')
    expect(read('areas/sales/orders/record/band/use-order-flow.ts')).toContain('textRead: !requestId || request !== null,')
    const words = { seq: 13, words: { en: 'Your order 13', it: 'Il vostro ordine 13' } }
    const record = kindsRecord({ custom: [], request: { status: 'SENT', number: 'SEED-RQ-0001', note: null, remakeOf: { id: PAST.id, yourNumber: words, number: PAST.number } } as never })
    expect(textCardOf(record.request)).toBeNull() // nothing written …
    const html = render(createElement(DraftOverview, { record, life: 'SENT', number: 'SEED-RQ-0001', customer: null, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/x' }), 'en')
    expect(textOf(html)).toContain('The order as it was written') // … still the card, for a remake
    expect(textOf(html)).toContain('No text. Only a subject.')
    expect(html).toContain('class="fw-flow-flaglink"')
    const notRemade = kindsRecord({ custom: [], request: { status: 'SENT', number: 'SEED-RQ-0001', note: null, remakeOf: null } as never })
    expect(textOf(render(createElement(DraftOverview, { record: notRemade, life: 'SENT', number: 'SEED-RQ-0001', customer: null, prefix: '/w/SCA', picture: null, confirm: null, linesHref: '/w/SCA/x' }), 'en'))).not.toContain('The order as it was written')
  })
})

describe('owr-buildc-f5f6s row 21: the empty mockup viewer (P ui.js:232-234)', () => {
  it('no picture: "No mockup yet" + "An A4 PDF, a JPG or a PNG. It can come later."; the old one line is gone', () => {
    const html = render(createElement(MockupViewer, { orderId: 'o-1', number: 'SO-1', read: null }), 'en')
    const text = textOf(html)
    for (const words of ['No mockup yet', 'An A4 PDF, a JPG or a PNG. It can come later.']) expect(text, words).toContain(words)
    expect(text).not.toContain('Its picture shows here')
    expect(text).not.toContain('Attach a mockup') // no act given: not for this reader
    const it_ = textOf(render(createElement(MockupViewer, { orderId: 'o-1', number: 'SO-1', read: null }), 'it'))
    for (const words of ['Nessun mockup ancora', 'Un PDF A4, un JPG o un PNG. Può arrivare più tardi.']) expect(it_, words).toContain(words)
  })

  it('with the act: "Attach a mockup" and its file picker (S2\'s words, the flow\'s key)', () => {
    const html = render(createElement(MockupViewer, { orderId: 'o-1', number: 'SO-1', read: null, attach: () => undefined }), 'en')
    expect(textOf(html)).toContain('Attach a mockup')
    expect(html).toContain('type="file"')
    expect(html).toContain('accept="application/pdf,image/*"')
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['mockup.attach'], locale).toBe(CATALOGUE[locale]['file-asks']?.['waits.attachMockup'])
  })

  it('the line: the first one Files › Waiting lists as waiting for its mockup (S2\'s ONE rule); none waits → no act', () => {
    const value = order('CONFIRMED')
    const lines = value.lines.map((line) => ({ ...line, hasMockup: line.id !== LINE_RED }))
    expect(waitingLinesOf({ lines, life: 'CONFIRMED' }).find(noMockupOf)?.id).toBe(LINE_RED)
    expect(waitingLinesOf({ lines: value.lines.map((line) => ({ ...line, hasMockup: true })), life: 'CONFIRMED' }).find(noMockupOf)).toBeUndefined()
    expect(waitingLinesOf({ lines: value.lines.map((line) => ({ ...line, hasMockup: line.id !== LINE_BLK })), life: 'CONFIRMED' }).find(noMockupOf)?.id).toBe(LINE_BLK)
    const where = read('areas/sales/orders/record/view/overview/WhereCard.tsx')
    expect(where).toContain('const onAttach = actions?.files?.onAttachMockup')
    expect(where).toContain('const waitsMockup = onAttach ? (waitingLinesOf({ lines: order.lines, life: life.life }).find(noMockupOf) ?? null) : null')
    expect(where).toContain(" attach={attach} />}")
    expect(read('areas/sales/orders/record/view/overview/MockupPages.tsx')).toContain('return <MockupViewer key={mockupsOf(props.lines)} orderId={props.orderId} number={props.number} read={props.read} source={props.source} attach={props.attach ?? null} />')
  })

  it('the act is S2\'s (no second upload path): after it the order, its picture and its design pages read again', () => {
    const page = read('areas/sales/orders/record/OrderRecord.tsx')
    expect(page).toContain("    if (readyId) forgetRecord('order', readyId)\n    mockupPages.again()\n    void load()\n")
    expect(page).toContain('{ onDone: () => mockupOn(), onFailed: ')
    expect(read('areas/sales/orders/record/view/overview/FlowParts.tsx')).not.toMatch(/uploadArtwork|useOfficeApi/)
  })
})

describe('owr-buildc-f5f6s W15: "Promised d since dd/mm. Never moved." (P rec.js:455 the Confirmed time)', () => {
  const set = { at: '2026-11-20T08:00:00.000Z', actorId: 'u-1', from: null, to: '2026-12-22', lineIds: [], reason: null, kind: 'SET' as const }
  const move = { at: '2026-11-25T08:00:00.000Z', actorId: 'u-1', from: '2026-12-22', to: '2026-12-29', lineIds: [], reason: null, kind: 'MOVED' as const }
  const confirmedAt = '2026-11-18T09:30:00.000Z'

  it('the SET row wins; no SET row → the order\'s confirm time; neither → no "since"; moved → no "since"', () => {
    expect(promiseSinceOf({ promiseHistory: [set], confirmedAt }, 0)).toBe(set.at)
    expect(promiseSinceOf({ promiseHistory: [], confirmedAt }, 0)).toBe(confirmedAt)
    expect(promiseSinceOf({ promiseHistory: [], confirmedAt: null }, 0)).toBeNull()
    expect(promiseSinceOf({ promiseHistory: [] }, 0)).toBeNull() // an older answer: no confirmedAt
    expect(promiseSinceOf({ promiseHistory: [set, move], confirmedAt }, 1)).toBeNull()
  })

  it('Dates & plan reads it (the pin owr-s2-27 holds moved)', () => {
    expect(read('areas/sales/orders/record/view/production/DatesSection.tsx')).toContain('const setAt = keys.promised ? promiseSinceOf(order, keys.promised.moves) : null')
  })
})

describe('owr-buildc-f5f6s: every new word in en and it', () => {
  it('the flow\'s new keys; the old one-line `mockup.none` gone', () => {
    for (const locale of LOCALES) {
      for (const key of ['linked.remakeOf', 'text.none', 'text.remakeTip', 'mockup.noneTitle', 'mockup.noneSub', 'mockup.attach']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
      expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['mockup.none'], locale).toBeUndefined()
    }
  })
})
