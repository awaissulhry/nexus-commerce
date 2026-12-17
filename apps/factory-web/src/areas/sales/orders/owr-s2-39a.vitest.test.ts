import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { orderTitleWith } from '../../../lib/order-cells/order-title'
import { requestTitleOf } from './draft/request-title'
import { canOf, order as demoOrder, SCHEDULE_OPEN, TODAY } from './_demo/fixtures'
import type { PlanPayment } from './api'
import { designPlanOf } from './record/money/pay-rows'
import { planOf } from './record/money/plan'
import { paymentActs, planRowActs, receivedPaymentsOf, type PlanRowCtx } from './record/money/view/PlanRow'
import type { OrderRecordModel } from './record/record-model'
import { ddmmOf } from '../../../lib/record-thread/files-view/day'
import { linksSchema, type OrderLinks } from './record/links/api'
import { readyLinks } from './record/links/model'
import { afterSalesOf, claimRowsOf } from './record/shipments/after-sales'
import { orderActOf } from './record/band/model'
import { printAgainShownOf, printedOnceOf } from './record/print/model'
import { bandStepOf } from './model'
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
    expect(band).toContain("number={headNumber ?? f('owr.band.draft')}")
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

describe('owr-s2-39a step 5 — S2-15 Payments as the design (P/rec.js:664-673): rows without unfold or ⋯, "Payments received", the acts in the ONE More (D12)', () => {
  const t = createTranslator('en', catalogueFor('en', 'orders', 'office'))
  const frameWords = createTranslator('en', catalogueFor('en', 'record-frame', 'office'))
  const say = ((word: { key: string }) => word.key) as unknown as PlanRowCtx['say']
  const confirmed = demoOrder('CONFIRMED')
  const can = { ...canOf('owner'), moneyPlan: true, links: false }
  const model = { order: { status: 'ready', value: confirmed }, can, prefix: '/office', busy: false, scheduleSteps: null } as unknown as OrderRecordModel
  const ctx: PlanRowCtx = { t, frameWords, say, order: confirmed, model, frame: null, search: '' }
  const plan = planOf({ order: confirmed, schedule: SCHEDULE_OPEN, settlement: null, can, stepCan: { manageOrders: true, manageInvoices: true, waive: true }, today: TODAY, stillToPay: null })

  it('a DUE step (an open deposit request): its ONE act is "Record a payment…", the head asks "<customer> for the payment"; a step not due keeps "Open for payment"', () => {
    const design = designPlanOf(plan)
    const [due, rest] = design.rows
    expect(due!.act?.id).toBe('record')
    expect(design.ask?.act.id).toBe('send')
    expect(design.ask?.row.anchor).toBe(due!.anchor)
    // The step before shipping is not asked yet: a payment needs its request first (the plan opens a step before it takes money) — kept.
    expect(rest!.act?.id ?? null).not.toBe('record')
    expect(flow('en')('owr.money.recordPay')).toBe('Record a payment…')
    expect(flow('en')('owr.money.askPay', { customer: 'Seed Racing' })).toBe('Ask Seed Racing for the payment')
  })

  it('ONE builder of a row\'s acts and doors: the sliders "Change the payment step" stays the row\'s own button, the rest goes to the ONE More', () => {
    const due = designPlanOf(plan).rows[0]!
    expect(due.more.map((entry) => entry.id)).toContain('CHANGE_STEP')
    const inMore = planRowActs(due, ctx, ['CHANGE_STEP']).items.map((item) => item.id)
    expect(inMore).not.toContain('CHANGE_STEP')
    expect(inMore).toEqual(expect.arrayContaining(['REPLACE_DEPOSIT', 'MOVE_DUE', 'RENAME_STEP', 'REMOVE_STEP', 'waive', 'link']))
    // the old face's row ⋯ keeps every act (the same builder, nothing skipped)
    expect(planRowActs(due, ctx).items.map((item) => item.id)).toContain('CHANGE_STEP')
    expect(flow('en')('owr.money.changeStep', { step: 'Deposit · 30 %' })).toBe('Change the payment step: Deposit · 30 %')
  })

  it('a payment received: its ✕ "Take this payment out" where the reader may undo it, held in the server\'s words, none on a closed order', () => {
    const request = confirmed.chain.depositRequests[0]!
    const payment = (undo: PlanPayment['undo']): PlanPayment => ({ paymentId: 'pay-1', allocationId: 'al-1', receivedOn: '2026-10-29', externalRef: 'REF-1', method: 'BANK_TRANSFER', amount: 32400, undo, td02: null }) as PlanPayment
    const may = paymentActs(payment({ may: true, why: null }), request, { t, locale: 'en', model })
    expect(may.takeOut?.held).toBeNull()
    expect(may.doors.map((door) => door.id)).toEqual(expect.arrayContaining(['ref']))
    expect(may.items[0]!.id).toBe('undo')
    const held = paymentActs(payment({ may: false, why: { en: 'A deposit invoice was issued for it: a credit note first.', it: 'Prima una nota di credito.' } }), request, { t, locale: 'en', model })
    expect(held.takeOut?.held).toBe('A deposit invoice was issued for it: a credit note first.')
    const closed = { ...model, order: { status: 'ready', value: { ...confirmed, status: 'CLOSED' } } } as unknown as OrderRecordModel
    expect(paymentActs(payment({ may: true, why: null }), request, { t, locale: 'en', model: closed }).takeOut).toBeNull()
  })

  it('"Payments received" lists every payment of the plan\'s rows, oldest first', () => {
    const request = confirmed.chain.depositRequests[0]!
    const pay = (id: string, receivedOn: string) => ({ paymentId: id, allocationId: id, receivedOn, externalRef: id, method: 'CARD', td02: null }) as unknown as PlanPayment
    const rows = [{ request, payments: [pay('b', '2026-11-02'), pay('a', '2026-10-30')] }, { request: null, payments: null }] as unknown as Parameters<typeof receivedPaymentsOf>[0]
    expect(receivedPaymentsOf(rows).map((entry) => entry.payment.paymentId)).toEqual(['a', 'b'])
  })

  it('the design face draws no unfold and no row ⋯ (payment rows and invoice rows); their doors are in the Money tab\'s ONE More', () => {
    const row = read('./record/money/view/PlanRow.tsx')
    const design = row.slice(row.indexOf('  if (design) {'), row.indexOf('  return (\n    <div className={`fw-om-pr${row.done'))
    expect(design).not.toMatch(/ExpandToggle|LineMenuButton|RequestBox/)
    expect(design).toContain('<SlidersVertical size={16} aria-hidden />')
    expect(read('./record/money/view/PaymentsSection.tsx')).toContain('{design ? <PaymentsReceived rows={rows} model={model} actions={actions} /> : null}')
    expect(read('./record/money/view/InvoicesSection.tsx')).toContain('menuOf={model.flow ? undefined : menuOf}')
    expect(read('./record/money/view/parts.tsx')).toContain("{items ? <LineMenuButton label={t('moneyTab.invoices.more', { number: row.name ?? number })} items={[...items]} /> : null}")
    const more = read('./record/money/view/MoneyMore.tsx')
    expect(more).toContain("planRowActs(row, rowCtx, ['CHANGE_STEP']).items")
    expect(more).toContain('paymentActs(payment, request, { t, locale, model, actions }).doors')
    expect(more).toContain('invoiceRowItems(row, { t, frameWords, say, order, model, frame, search })')
  })

  it('the words in en AND it', () => {
    for (const locale of LOCALES) {
      const money = json(`../../../../messages/${locale}/order-record-flow.json`).owr.money
      for (const key of ['changeStep', 'received', 'receivedOne', 'takeOut', 'aPayment', 'paymentOf']) expect(money[key], `${locale} ${key}`).toBeTruthy()
    }
  })
})

describe('owr-s2-39a step 5b — Margin (the S2 lead after owr-s4-27; P/rec.js:686 `.mbar` then `.tblwrap`): no line and no 8 px above the lines\' table', () => {
  it('the design face wraps the lines in a plain box (the card\'s 14 px gap is the design\'s .mbar margin); the old face keeps its folds', () => {
    const margin = read('./record/money/view/MarginSection.tsx')
    const design = margin.slice(margin.indexOf('{design ? (\n          <div className="fw-om-mg-lines">'), margin.indexOf('{design ? null : (\n        <div className="fw-om-mg-folds">'))
    expect(design).toContain('<MarginLines detail={detail} can={marginCan} />')
    expect(design).not.toContain('fw-om-mg-fold"')
    const css = read('./record/money/view/money.css')
    expect(css).toContain('.fw-om-mg-lines { min-width: 0; }')
    expect(css).toContain('.fw-om-mg { display: flex; flex-direction: column; gap: var(--nds-space-14); min-width: 0; }')
    // tokens only: the new rule draws no colour, no border
    expect(css.slice(css.indexOf('.fw-om-mg-lines'))).not.toMatch(/^\.fw-om-mg-lines \{[^}]*(border|#|rgb)/)
  })
})

describe('owr-s2-39a step 6 — S2-13 Lines: the answer line without the pencil and the "⋯", no pattern chip in the card head (P/rec.js linesTab, :376)', () => {
  it('the promised day is words ("promised <b>dd/mm/yyyy</b>"), never a pencil door; "More ▾" only for a reader on the read table (owr-s4-f7c-more: no act without a door)', () => {
    const look = read('./record/view/lines/LinesLook.tsx')
    expect(look).toContain("{f('lm.lines.promised')} <b>{date}</b>")
    expect(look).not.toMatch(/PencilLine|onPromise|mayPromise|readyByChange/)
    const head = read('./record/view/lines/LinesHead.tsx')
    const flowFace = head.slice(head.indexOf('if (model.flow) {'), head.indexOf('if (model.flow) {') + 1600)
    // owr-s4-f7c → owr-s4-f7c-more (pin moved; the lead's rule: keep it only if its acts live nowhere else; pick A: no function lost): the
    // design face's answer line draws "More ▾" only for a reader on the read table (the planner's Make work orders…), never for who changes lines.
    expect(flowFace).toContain('more={showMore && headMoreShown(reader) ?')
    expect(flowFace).toContain('Who changes lines gets no More: each line\'s ⋯ has')
    expect(flowFace).not.toMatch(/MoreHorizontal|onPromise|mayPromise/)
    // The promise keeps its doors: the band's More, Production › Dates, Overview › Next dates (one window).
    expect(read('./record/view/OrderRecordView.tsx')).toContain("onSelect: () => actions?.onDialog?.({ kind: 'promise' })")
    expect(read('./record/view/production/DatesSection.tsx')).toContain("onOpen={() => actions?.onDialog?.({ kind: 'promise' })}")
  })

  it('the card head on the design face: name · material · pieces — the pattern version is Production\'s ("What we make it to")', () => {
    const table = read('./record/view/lines/StyleTable.tsx')
    expect(table).toContain("{model.flow ? null : pattern.kind === 'none' ? <Tag tone=\"neutral\">{t('lines.pattern.none')}</Tag>")
    expect(read('./record/view/production/MakeToSection.tsx')).toContain("return t('lines.pattern.none')")
  })
})

describe('owr-s2-39a step 7 — a file card\'s day as dd/mm on both doors (P/files.js `fmtT(…).slice(0, 5)` "24/11"), not "4 Nov"', () => {
  it('the ONE dd/mm rule (the Versions window\'s): the year only when it is not this one, the same in every language', () => {
    const now = new Date('2026-12-01T10:00:00Z')
    expect(ddmmOf('2026-11-24T09:30:00Z', 'en', now)).toBe('24/11')
    expect(ddmmOf('2026-11-24T09:30:00Z', 'it', now)).toBe('24/11')
    expect(ddmmOf('2036-12-31T09:30:00Z', 'en', now)).toBe('31/12/2036')
  })
  it('the cards of the ONE files view (the office order\'s Files tab and the portal\'s: OrderFilesBody) write it', () => {
    const view = read('../../../lib/record-thread/files-view/view/FilesView.tsx')
    // s3-files (pin moved): the tile's line is "from <who> · day · size"
    expect(view).toContain('ddmmOf(file.at, locale), sizeWords(file.sizeBytes, locale)].filter(Boolean).join(\' · \')')
    expect(view).toContain('ddmmOf(held.at, locale)')
    expect(view).toContain('ddmmOf(sheet.createdAt, locale)')
    expect(view).not.toContain('dayWords(file.at, locale)')
    expect(read('../../../portal/customer/orders/view/DocumentsTab.tsx')).toMatch(/import \{[^}]*\bOrderFilesBody\b[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/record-thread\/files-view\/view\/FilesView'/) // s3-files: with AddFilesButton
  })
})

describe('owr-s2-39a step 8 — W-14f the design\'s claim rows on Shipments (P/ship.js:168-169), a READ of the order\'s complaints and returns', () => {
  const links = (over: Partial<OrderLinks> = {}): OrderLinks => ({
    order: { id: 'so-2', number: 'SEED-SO-0002' },
    complaints: [
      { id: 'c1', number: 'CMP-0012', status: 'INVESTIGATING', receivedAt: '2026-11-20T09:00:00.000Z', category: 'FIT', severity: 'MAJOR', answerDueOn: null, shipment: { id: 'sh-11', number: 'SEED-SH-0011' }, text: 'The left sleeve of suit 2 is too short', by: { id: 'u-1', name: 'Sam Sales' } },
      { id: 'c2', number: 'CMP-0009', status: 'CLOSED', receivedAt: '2026-11-02T09:00:00.000Z', category: null, severity: null, answerDueOn: null, shipment: null, text: '  ', by: null },
    ],
    returns: [
      { id: 'r1', number: 'RMA-0007', status: 'REQUESTED', requestedAt: '2026-11-21T09:00:00.000Z', closedAt: null, outcomeWanted: null, pieces: 1, replacementOrder: null, text: 'Wrong size', by: { id: 'u-2', name: 'Bianca Brand' } },
      { id: 'r2', number: 'RMA-0003', status: 'REJECTED', requestedAt: '2026-11-01T09:00:00.000Z', closedAt: '2026-11-03T09:00:00.000Z', outcomeWanted: null, pieces: 1, replacementOrder: null },
    ],
    rePromises: [],
    gates: [],
    asOf: '2026-11-22T09:00:00.000Z',
    ...over,
  })

  it('every case, open and closed together, oldest first; its words and who; the flag Open / Solved / its own state', () => {
    const after = afterSalesOf(readyLinks(links()), [{ id: 'sh-11' }])
    if (after.state !== 'ready') throw new Error('ready expected')
    const rows = claimRowsOf(after)
    expect(rows.map((row) => row.number)).toEqual(['RMA-0003', 'CMP-0009', 'CMP-0012', 'RMA-0007'])
    expect(rows.map((row) => row.flag)).toEqual(['other', 'solved', 'open', 'open'])
    expect(rows[2]).toMatchObject({ kind: 'complaint', text: 'The left sleeve of suit 2 is too short', by: 'Sam Sales', about: { kind: 'shipment', number: 'SEED-SH-0011' } })
    expect(rows[1]).toMatchObject({ text: null, by: null }) // blank words are no words
    expect(rows[0]).toMatchObject({ text: null, by: null }) // an older answer: no words, no who
  })

  it('the web reads the server\'s additive fields (absent in an older answer: still valid)', () => {
    expect(linksSchema.safeParse(links()).success).toBe(true)
    const older = { ...links(), complaints: [{ id: 'c1', number: 'CMP-0012', status: 'NEW', receivedAt: '2026-11-20T09:00:00.000Z', category: null, severity: null, answerDueOn: null }] }
    expect(linksSchema.safeParse(older).success).toBe(true)
  })

  it('the design face draws the rows: each opens its own record (no act, no new write path); nothing reported: one line', () => {
    const view = read('./record/shipments/view/AfterSalesSection.tsx')
    const design = view.slice(view.indexOf('  if (model.flow) {'), view.indexOf('  return (\n    <Section id={kitId(\'after-sales\')} title={title} answer={sentenceOf'))
    expect(design).toContain("answer={rows.length === 0 ? t('after.answer.empty') : null}")
    expect(design).toContain('<ClaimRowView key={`${row.kind}-${row.id}`} row={row} prefix={model.prefix} />')
    const row = view.slice(view.indexOf('function ClaimRowView('), view.indexOf('function CaseRowView('))
    expect(row).toContain("const href = row.kind === 'return' ? returnHref(prefix, row.id) : complaintHref(prefix, row.id)")
    expect(row).toContain('<Link className="fw-os-claim" href={href} title={row.number}>')
    expect(row).not.toMatch(/onClick|onDialog|Button/)
    for (const locale of LOCALES) {
      const after = json(`../../../../messages/${locale}/order-shipments.json`).after
      expect(after.flag.open, locale).toBeTruthy()
      expect(after.flag.solved, locale).toBeTruthy()
    }
  })
})

describe('owr-s2-39a step 9 — S1\'s look asks L9 / L10 on the office ORDER page (LF2/shared-asks.md 2026-12-01 09:19)', () => {
  it('L9: the design face draws no waiting banner over a tab (P/rec.js orderBody "ONE notice, and only on Overview"); the band chip is the design\'s', () => {
    const page = read('./record/view/OrderRecordView.tsx')
    expect(page).toContain('{model.depth && notOverview /* F-OO-111 */ && !model.flow && <WaitingBanner')
    // The band's flags carry the design's icon and words (office.js:74 DESIGN_WORD).
    const parts = read('./record/band/view/BandParts.tsx')
    expect(parts).toContain("'tag.DESIGN_WAITS': Hourglass,")
    expect(parts).toContain('{Icon ? <Icon size={12} aria-hidden /> : null} {f(tag.key, tag.params)}')
    const f = flow('en')
    expect(f('tag.DESIGN_WAITS')).toBe('Waits for the customer’s approval')
    expect(f('tag.DESIGN_CHANGE')).toBe('The customer asks a change')
    expect(f('tag.DESIGN_APPROVED')).toBe('Design approved')
    expect(flow('it')('tag.DESIGN_WAITS')).toBe('Attende l’approvazione del cliente')
  })

  it('L10: the Lines table turns into cards whenever its box is narrower than the table needs (P/app.js fitTables), not only on a phone', async () => {
    const { stackOf } = await import('./record/view/lines/StyleTable')
    expect(stackOf(580, 910)).toBe(true) // a 614 px page with the chat docked: cards
    expect(stackOf(343, 652)).toBe(true) // a phone: cards
    expect(stackOf(1100, 910)).toBe(false) // room enough: the table
    expect(stackOf(0, 910)).toBe(false) // not measured yet: the table
    const css = read('./record/view/lines/lines.css')
    expect(css).not.toContain('@media (max-width: 639px) {\n  .fw-lt-scroll')
    expect(css).toContain('.fw-lt-scroll.is-stack .fw-lt-table colgroup,\n.fw-lt-scroll.is-stack .fw-lt-table thead {')
    const table = read('./record/view/lines/StyleTable.tsx')
    expect(table).toContain('<StackBox min={tableMinWidth(columns)}>')
    expect(table).toContain("<div ref={ref} className={`fw-lt-scroll${stack ? ' is-stack' : ''}`}>")
  })
})

describe('owr-s2-39a step 10 — BUG found by lead 04\'s S3 look: a PRINTED order (SO-2026-0002) offered "Print and start the work…" again', () => {
  const confirmed = demoOrder('CONFIRMED')
  const madeByHand = [{ id: 'wo-1', number: 'WO-00021', status: 'RELEASED', siteId: 'site-1', releasedAt: '2026-11-30T08:00:00.000Z' }]
  // owr-s2-reprint: printed = its FIRST print exists (chain.printedAt); the floor has not started (still CONFIRMED)
  const printed = { ...confirmed, chain: { ...confirmed.chain, workOrders: madeByHand, printedAt: '2026-12-02T10:51:00.000Z' } } as unknown as typeof confirmed
  // owr-s2-reprint: work orders made by the planner's Make work orders, never printed
  const byHand = { ...confirmed, chain: { ...confirmed.chain, workOrders: madeByHand, printedAt: null } } as unknown as typeof confirmed
  const printer = { ...canOf('owner'), printStart: true }

  // owr-s2-reprint (pin moved: the lead's door fault 12-02 + the Owner's end list 22, M-118): the fact is the FIRST print itself (the order
  // read's chain.printedAt), never "it has work orders" — the planner's Make work orders makes them before any print.
  it('ONE first-print fact (the FIRST print, chain.printedAt): Print again… needs it, the band\'s Print offers only without it', () => {
    expect(printedOnceOf({ printedAt: null })).toBe(false)
    expect(printedOnceOf({})).toBe(false)
    expect(printedOnceOf({ printedAt: '2026-12-02T10:51:00.000Z' })).toBe(true)
    expect(orderActOf({ life: 'CONFIRMED', may: { print: true } })).toEqual({ act: 'PRINT' })
    expect(orderActOf({ life: 'CONFIRMED', may: { print: true }, printed: false })).toEqual({ act: 'PRINT' })
    expect(orderActOf({ life: 'CONFIRMED', may: { print: true }, printed: true })).toBeNull()
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: '2026-12-02T10:51:00.000Z' }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: null }, true)).toBe(false)
    // owr-s2-reprint: PRINTED, the floor not started (SO-2026-0004 printed 10:51 stays CONFIRMED) → Print again… is offered
    expect(printAgainShownOf({ status: 'CONFIRMED', printedAt: '2026-12-02T10:51:00.000Z' }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'CONFIRMED', printedAt: null }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'CONFIRMED', printedAt: '2026-12-02T10:51:00.000Z' }, false)).toBe(false) // who prints only
    for (const status of ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED']) expect(printAgainShownOf({ status, printedAt: '2026-12-02T10:51:00.000Z' }, true), status).toBe(false)
    expect(read('./record/print/model.ts')).toContain('PRINT_AGAIN_STATUSES as readonly string[]).includes(order.status) && printedOnceOf(order)')
  })

  it('both states on the band: confirmed and never printed → "Print and start the work…"; confirmed and printed → no main act', () => {
    expect(bandStepOf(confirmed, printer, false).kind).toBe('printStart')
    expect(bandStepOf(printed, printer, false)).toEqual({ kind: null, held: null })
    expect(read('./model.ts')).toContain('printed: printedOnceOf(order.chain)')
  })

  // owr-s2-reprint (the lead 12-02: "work orders made by hand, never printed: Print and start… stays, no Print again"): the hidden fault of
  // owr-s2-39a — its "has work orders" fact hid the ONLY door to the first print when the planner made the work orders first.
  it('work orders made by hand (Make work orders), never printed: the band keeps "Print and start the work…"; no Print again…', () => {
    expect(bandStepOf(byHand, printer, false).kind).toBe('printStart')
    expect(printAgainShownOf({ status: byHand.status, printedAt: byHand.chain.printedAt }, true)).toBe(false)
    // …and PRINTED with the floor not started: no main act on the band, Print again… offered
    expect(printAgainShownOf({ status: printed.status, printedAt: printed.chain.printedAt }, true)).toBe(true)
  })
})

describe('owr-s2-39a step 11 — S1\'s ask (owr-s1-21; P/dl.js:22 "File n of m · <who> · <day>"): the order viewer\'s files carry who and when', () => {
  it('the files read\'s own facts (addedBy, at), additive — nothing new is read; ViewerFile stays S1\'s', async () => {
    const { viewerFilesOf } = await import('../../../lib/record-thread/files-view/use-order-file-viewer')
    const file = { id: 'f-1', name: 'spec.pdf', contentType: 'application/pdf', kind: 'ATTACHMENT', sizeBytes: 10, at: '2026-11-24T09:30:00.000Z', addedBy: { kind: 'PERSON', name: 'Sam Sales' }, versionNo: 1 }
    const [one] = viewerFilesOf([file] as unknown as Parameters<typeof viewerFilesOf>[0], new Map(), new Set())
    expect(one).toMatchObject({ id: 'f-1', at: '2026-11-24T09:30:00.000Z', addedBy: { kind: 'PERSON', name: 'Sam Sales' } })
    const [portal] = viewerFilesOf([{ ...file, addedBy: undefined }] as unknown as Parameters<typeof viewerFilesOf>[0], new Map(), new Set())
    expect(portal).not.toHaveProperty('addedBy') // the portal's read has no who: none is made up
    expect(read('../../../lib/record-thread/files-view/use-order-file-viewer.ts')).toContain("export type OrderViewerFile = ViewerFile & { readonly addedBy?: OrderFile['addedBy']; readonly at?: string }")
  })
})
