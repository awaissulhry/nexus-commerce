import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { orderTitleWith } from '../../../lib/order-cells/order-title'
import { requestTitleOf } from './draft/request-title'
import { order as demoOrder } from './_demo/fixtures'
import { shipLineOf } from './record/shipments/look'
import type { ShipmentRow } from './record/shipments/where'

/**
 * owr-s2-39a — look round 7 fixes, part A: the office ORDER page, its windows and the files (LF2/look/S2.md "## Real-side round 7").
 * Each step's pins: the ONE rules (no-subject titles through lib/order-cells/order-title.ts, the short name through
 * lib/order-cells/customer-name.ts), never a copy; every word in en AND it.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(read(path)) as Record<string, any>
const LOCALES = ['en', 'it'] as const
const flow = (locale: (typeof LOCALES)[number]) => createTranslator(locale, catalogueFor(locale, 'order-record-flow', 'office'))

describe('owr-s2-39a step 1 — no-subject titles through the ONE rule (P/rec.js:80 `${officeNo(o)} · ${o.subject || "New order"}`)', () => {
  it('the Draft / Sent order\'s title: "<number> · <subject>", no subject "· New order", a draft "Draft order · …" (D7) — never the first line\'s style', () => {
    const f = flow('en')
    const words = { draft: f('owr.band.draft'), newOrder: f('owr.band.newOrder') }
    expect(requestTitleOf({ number: 'SEED-RQ-0001', subject: null }, words)).toBe('SEED-RQ-0001 · New order')
    expect(requestTitleOf({ number: 'SEED-RQ-0001', subject: '  ' }, words)).toBe('SEED-RQ-0001 · New order')
    expect(requestTitleOf({ number: 'SEED-RQ-0001', subject: 'Race suits 2027' }, words)).toBe('SEED-RQ-0001 · Race suits 2027')
    expect(requestTitleOf({ number: null, subject: 'Race kit' }, words)).toBe('Draft order · Race kit')
    expect(requestTitleOf({ number: null }, words)).toBe('Draft order · New order')
    const it_ = flow('it')
    expect(requestTitleOf({ number: 'SEED-RQ-0001', subject: null }, { draft: it_('owr.band.draft'), newOrder: it_('owr.band.newOrder') })).toBe('SEED-RQ-0001 · Nuovo ordine')
    // The ONE rule underneath, never a copy.
    expect(read('./draft/request-title.ts')).toContain("import { orderTitleWith } from '../../../../lib/order-cells/order-title'")
  })

  it('the Sent page band and the Confirm window\'s card go through it (no `${number} · ${title}`, no first line\'s style)', () => {
    const band = read('./draft/view/OfficeDraftView.tsx')
    expect(band).toContain("const bandTitle = requestTitleOf({ number, subject }, { draft: f('owr.band.draft'), newOrder: f('owr.band.newOrder') })")
    expect(band).toContain('title: bandTitle,')
    expect(band).not.toContain("title: number ? `${number} · ${title ?? ''}`")
    // its picture window: the order's own subject, never the draft title
    expect(band).toContain("number={number ?? f('owr.band.draft')}")
    expect(band).not.toContain('subject={title}')
    const confirm = read('./draft/view/ConfirmOrderWindowView.tsx')
    expect(confirm).toContain("<strong>{requestTitleOf(record.request, { draft: f('owr.band.draft'), newOrder: f('owr.band.newOrder') })}</strong>")
    expect(confirm).not.toContain("[record.request.number, title].filter(Boolean).join(' · ')")
  })

  it('W-14a\'s order line and the sheet\'s picture window: the ONE rule; a draft (no number) is "Draft", never its subject twice', () => {
    const asks = read('./list/office-sheet/windows/AsksWindow.tsx')
    expect(asks).toContain("const named = orderTitleWith(row.number ?? t('part.noNumber'), row.subject, t('office.review.newOrder'))")
    expect(asks).not.toContain("t('part.noSubject')")
    const sheetPicture = read('./list/office-sheet/windows/SheetPictureWindow.tsx')
    expect(sheetPicture).toContain("number={row.number ?? t('part.noNumber')}")
    expect(sheetPicture).not.toContain('row.number ?? row.subject')
    const t = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
    expect(orderTitleWith('SEED-SO-0002', null, t('office.review.newOrder'))).toBe('SEED-SO-0002 · New order')
  })

  it('the picture window (M-115, both doors: office and the portal\'s draft) and Add a file say the ONE title, never the number alone', () => {
    const picture = read('../../../lib/record-picture/view/OrderPictureWindowView.tsx')
    expect(picture).toContain("subtitle={orderTitleWith(model.number, model.subject, t('window.newOrder'))}")
    expect(picture).not.toContain("t('window.subtitle'")
    const add = read('../../../lib/record-thread/files-view/view/AddFileWindow.tsx')
    expect(add).toContain("orderTitleWith(number, subject, t('add.newOrder'))")
    expect(add).not.toContain('subject ? `${number} · ${subject}` : number')
    const pictureWords = createTranslator('en', catalogueFor('en', 'record-picture', 'office'))
    expect(orderTitleWith('SEED-SO-0001', null, pictureWords('window.newOrder'))).toBe('SEED-SO-0001 · New order')
    const portalWords = createTranslator('en', catalogueFor('en', 'record-picture', 'outside'))
    expect(orderTitleWith('Your order', null, portalWords('window.newOrder'))).toBe('Your order · New order')
  })

  it('the words in en AND it; the old picture subtitle key is gone (nothing unused stays)', () => {
    for (const locale of LOCALES) {
      const flowWords = json(`../../../../messages/${locale}/order-record-flow.json`)
      expect(flowWords.owr.band.draft, `${locale} owr.band.draft`).toBeTruthy()
      expect(flowWords.owr.band.newOrder, `${locale} owr.band.newOrder`).toBeTruthy()
      const picture = json(`../../../../messages/${locale}/record-picture.json`)
      expect(picture.window.newOrder, `${locale} window.newOrder`).toBeTruthy()
      expect(picture.window.subtitle).toBeUndefined()
      expect(json(`../../../../messages/${locale}/record-thread-files-view.json`).add.newOrder, `${locale} add.newOrder`).toBeTruthy()
    }
    expect(json('../../../../messages/it/record-picture.json').window.newOrder).toBe('Nuovo ordine')
  })
})

describe('owr-s2-39a step 2 — the customer\'s short name (lib/order-cells/customer-name.ts): Shipments\' "To …" rows, the bulk "Who can see"', () => {
  const row = { id: 'sh-1', number: 'SEED-SH-0011', status: 'SHIPPED', shippedAt: '2026-11-25T09:00:00.000Z', deliveredAt: null, holds: [] } as unknown as ShipmentRow
  const base = demoOrder('READY')

  it('a shipment to the customer says its trade name ("To Seed Racing", P/ship.js:148 custOf(o).name); no trade name: the legal name', () => {
    const named = { ...base, party: { code: 'SEED-C1', legalName: 'Seed Customer One S.r.l.', tradeName: 'Seed Racing' } }
    expect(shipLineOf(row, named, null).to).toEqual({ kind: 'customer', name: 'Seed Racing' })
    const legal = { ...base, party: { code: 'SEED-C1', legalName: 'Seed Customer One S.r.l.', tradeName: null } }
    expect(shipLineOf(row, legal, null).to).toEqual({ kind: 'customer', name: 'Seed Customer One S.r.l.' })
    const blank = { ...base, party: { code: 'SEED-C1', legalName: 'Seed Customer One S.r.l.', tradeName: '  ' } }
    expect(shipLineOf(row, blank, null).to).toEqual({ kind: 'customer', name: 'Seed Customer One S.r.l.' })
    // A leg to our warehouse keeps the warehouse.
    expect(shipLineOf(row, named, { state: 'AT_OUR_WAREHOUSE', warehouse: { siteId: 'wh', name: 'Milan warehouse', city: 'Milan' }, arrivedAt: null }).to).toEqual({ kind: 'warehouse', name: 'Milan warehouse' })
  })

  it('the ONE rule, never the legal name by hand: the Shipments rows and the order\'s files acts (the bulk window\'s "Office and <customer>")', () => {
    const look = read('./record/shipments/look.ts')
    expect(look).toContain("{ kind: 'customer', name: order.party ? customerNameOf(order.party) : '' }")
    expect(look).not.toContain('order.party?.legalName')
    const page = read('./record/OrderRecord.tsx')
    expect(page).toContain("partyName: order.status === 'ready' && order.value.party ? customerNameOf(order.value.party) : null,")
    expect(page).not.toContain("partyName: order.status === 'ready' ? (order.value.party?.legalName ?? null) : null")
  })
})

describe('owr-s2-39a step 3 — first focus (P/app.js:70: a new window focuses its first field, a date or a file skipped; the DS Modal takes `[data-autofocus]`)', () => {
  it('M-46 the promise window: "Why" (the date is skipped)', () => {
    const dialogs = read('./record/view/Dialogs.tsx')
    expect(dialogs).toContain("placeholder={f('owr.promise.whyPh')} onChange={(event) => setNote(event.target.value)} data-autofocus=\"true\" />")
  })

  it('S2-8 the portal\'s "Ask the factory for a file": "Which file?"', () => {
    expect(read('../../../portal/customer/orders/view/DocumentsTab.tsx')).toContain("onChange={(event) => actions?.onAskWhat?.(event.target.value)} data-autofocus=\"true\" />")
  })

  it('M-53 "I paid": "Your reference" for a step (the window has no amount field then), the amount for "Another amount"', () => {
    const money = read('../../../portal/customer/orders/view/MoneyTab.tsx')
    expect(money).toContain("onChange={(event) => set({ note: event.target.value })} data-autofocus={mode === 'part' ? undefined : 'true'} />")
    expect(money).toContain("onChange={(event) => set({ amount: event.target.value })} data-autofocus=\"true\" />")
  })

  it('M-59 Versions and details: "A new version: its name"; without that right, "Delete this file: why?"', () => {
    const details = read('../../../lib/record-thread/files-view/view/FileDetailsWindow.tsx')
    expect(details).toContain("onChange={(event) => set({ name: event.target.value })} data-autofocus=\"true\" />")
    expect(details).toContain("onChange={(event) => set({ reason: event.target.value })} data-autofocus={details.version ? undefined : 'true'} />")
  })

  it('the DS window takes the marked field first (packages/ui Modal: `[data-autofocus]` wins over the first control)', () => {
    expect(read('../../../../../../packages/ui/src/components/Modal.tsx')).toContain("elements.find(element => element.matches('[data-autofocus], [autofocus]'))")
  })
})

describe('owr-s2-39a step 4 — S2-18 the Sent page of an order a designer is not on: the order page\'s OWN With-sales face (P/office.js:109)', () => {
  it('ONE part draws it for both pages — the band "‹ Design desk · With sales" (no ⋯), the lock tile, the two lines; never a copy', () => {
    const face = read('./record/view/WithSalesPage.tsx')
    expect(face).toContain("{ back: <Link href={`${prefix}/home/design-desk`}>{f('back.designDesk')}</Link>, title: f('owr.withSales.head'), design: true, noMore: true }")
    expect(face).toContain('<Lock size={22} />')
    expect(face).toContain("import '../../orders.css'")
    const order = read('./record/view/OrderRecordView.tsx')
    expect(order).toContain("import { WithSalesCard, withSalesBandOf } from './WithSalesPage'")
    expect(order).not.toContain('fw-so-withsales-t')
    const sent = read('./draft/view/OfficeDraftView.tsx')
    const branch = sent.slice(sent.indexOf("if (model.load === 'withSales') {"), sent.indexOf("if (model.load === 'missing'"))
    expect(branch).toContain('<WithSalesPage prefix={model.prefix} recordType="PortalOrderRequest"')
    // No info glyph (EndState), no "Sales" head, no "Orders" button; nothing of the order (existence only, D11 / O16).
    expect(branch).not.toMatch(/EndState|record\.back|record\.request|model\.customer/)
  })
})
