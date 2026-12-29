import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import type { OrderFile } from '../../../../lib/record-thread/files-view/model'
import { orderViewerActsOf } from '../../../../lib/record-thread/files-view/use-order-file-viewer'
import { againWhyHeld } from '../../../../lib/record-thread/files-view/asks/asks'
import type { Changes } from '../depth/api'
import type { PaymentNotice } from './band/api'
import { designApprovedOf } from './band/model'
import { acceptedChangeOf } from './changes/agreement'
import { ORDER_FLOW_NS } from './flow-words'
import { noticeRowOf } from './money/pay-rows'
import { NoticesGroup } from './money/view/FlowMoney'
import { measurementsHrefOf } from './viewer-measurements'

/**
 * owr-s4-f9 (S2's F9, given to S4; OFFICE-ORDERS rows 31, 32, 35, 55; the lead's decisions 2026-12-05) — the order page as the design:
 *  31 the agreement names their approval of the design and their yes to the changed order (who · when);
 *  32 the customer's "I paid" notices sit INSIDE Payments: "Record it…" (Record a payment filled from the notice) · "Not found";
 *  35 Ask again asks "Why? What must be different?" — required (the server still takes an empty one: named);
 *  55 the viewer's "Open the measurements" on a rider's measurement file — ONLY for a reader who may read measures (WALL).
 */

const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: (typeof LOCALES)[number], key: string): unknown => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]

describe('row 31: their approval of the design and their yes to the changed order', () => {
  const request = (over: Record<string, unknown>) => ({ kind: 'ARTWORK', status: 'APPROVED', createdAt: '2026-12-01T09:00:00Z', answer: { at: '2026-12-01T10:00:00Z', typedName: 'Bianca Example' }, ...over })
  it('the latest design request, when APPROVED with its answer: who typed the yes and when', () => {
    // owr-buildc-ns3 (no-stops S3): + `ours` (false: the customer's own yes; true: the office recorded it, via OFFICE — owr-buildc-ns3.vitest).
    expect(designApprovedOf([request({})])).toEqual({ name: 'Bianca Example', at: '2026-12-01T10:00:00Z', ours: false })
    expect(designApprovedOf([request({}), request({ kind: 'PROOF', status: 'OPEN', createdAt: '2026-12-02T09:00:00Z', answer: null })])).toBeNull() // a newer ask waits
    expect(designApprovedOf([request({}), request({ kind: 'OTHER', status: 'OPEN', createdAt: '2026-12-03T09:00:00Z' })])).toEqual({ name: 'Bianca Example', at: '2026-12-01T10:00:00Z', ours: false })
    expect(designApprovedOf([request({ status: 'APPROVED_WITH_CHANGES' })])).toBeNull()
    expect(designApprovedOf(null)).toBeNull()
  })
  it('the newest change that asked the customer, when ACCEPTED: who and when (a change that asked nothing is skipped)', () => {
    const change = (revision: number, decision: string, answeredAt: string | null, by: string | null = 'Bianca Example') => ({ revision, customer: { decision, requestId: null, answeredAt, by } })
    const of = (...changes: ReturnType<typeof change>[]) => ({ changes }) as unknown as Pick<Changes, 'changes'>
    expect(acceptedChangeOf(of(change(2, 'ACCEPTED', '2026-12-04T08:00:00Z'), change(3, 'NOT_NEEDED', null)))).toEqual({ name: 'Bianca Example', at: '2026-12-04T08:00:00Z', ours: false }) // owr-buildc-ns3: + ours
    expect(acceptedChangeOf(of(change(2, 'ACCEPTED', '2026-12-04T08:00:00Z'), change(4, 'WAITING', null)))).toBeNull() // a newer ask waits
    expect(acceptedChangeOf(of(change(2, 'ACCEPTED', null)))).toBeNull()
    expect(acceptedChangeOf(of(change(2, 'ACCEPTED', '2026-12-04T08:00:00Z', null)))).toEqual({ name: '', at: '2026-12-04T08:00:00Z', ours: false })
    expect(acceptedChangeOf(null)).toBeNull()
  })
  it('the agreement draws both rows between theirs and ours, each only when it happened; the flow keeps who approved', () => {
    const view = read('./changes/view/AgreementSection.tsx')
    const theirs = view.indexOf("<dt>{f('owr.agree.theirs')}</dt>")
    const design = view.indexOf("<dt>{f('owr.agree.design')}</dt>")
    const accepted = view.indexOf("<dt>{f('owr.agree.accepted')}</dt>")
    const ours = view.indexOf("<dt>{f('owr.agree.ours')}</dt>")
    expect(theirs).toBeGreaterThan(0)
    expect(design).toBeGreaterThan(theirs)
    expect(accepted).toBeGreaterThan(design)
    expect(ours).toBeGreaterThan(accepted)
    expect(view).toContain('{ownWord ? (')
    expect(view).toContain('<DesignYes order={order} model={model} answer={yes} />')
    expect(read('./band/use-order-flow.ts')).toContain('approved: designApprovedOf(answer.requests)')
    expect(words('en', 'owr.agree.design')).toBe('Their approval of the design')
    expect(words('en', 'owr.agree.accepted')).toBe('They accepted the changed order')
    for (const locale of LOCALES) for (const key of ['owr.agree.design', 'owr.agree.accepted']) expect(words(locale, key), `${locale} ${key}`).toBeTruthy()
  })
})

describe('row 32: the notices inside Payments — Record it… · Not found', () => {
  const notice = (over: Partial<PaymentNotice> = {}): PaymentNotice => ({ id: 'n-1', version: 1, step: { id: 's-1', words: 'Deposit 30 %' }, paidOn: '2026-11-27', method: 'Bank transfer', note: 'INV-77', fileId: null, currency: 'EUR', state: 'OPEN', at: '2026-11-27T10:00:00Z', ...over })
  const props = { customer: 'Seed Racing', busy: null, problem: null }
  it('anyone without payments.record reads the words, no amount without the price grain, no button: "Waits for a check"', () => {
    const drawn = html(createElement(NoticesGroup, { ...props, notices: [notice({ amount: 32400 })], may: false, price: false }))
    expect(drawn).toContain('Seed Racing says it paid')
    expect(drawn).toContain('Bank transfer')
    expect(drawn).toContain('ref INV-77')
    expect(drawn).toContain('Waits for a check')
    expect(drawn).not.toContain('324')
    expect(drawn).not.toContain('€')
    expect(drawn).not.toContain('Record it')
    expect(drawn).not.toContain('Not found')
  })
  it('payments.record with the price grain: the amount, "Check the bank…", Record it… and Not found; only OPEN notices', () => {
    const drawn = html(createElement(NoticesGroup, { ...props, notices: [notice({ amount: 32400 }), notice({ id: 'n-2', state: 'RECORDED', note: 'OLD-1' }), notice({ id: 'n-3', state: 'DISMISSED', note: 'OLD-2' })], may: true, price: true, recordOf: () => ({ held: null, onPress: () => undefined }) }))
    expect(drawn).toContain('324')
    expect(drawn).toContain('Check the bank, then record it.')
    expect(drawn).toContain('Record it…')
    expect(drawn).toContain('Not found')
    expect(drawn).toContain('id="payment-notices"')
    expect(drawn).not.toContain('OLD-1')
    expect(drawn).not.toContain('OLD-2')
    expect(html(createElement(NoticesGroup, { ...props, notices: [notice({ state: 'RECORDED' })], may: true, price: true }))).toBe('')
  })
  it('a notice whose step has no payment request here: Record it… is held, with the words why', () => {
    const drawn = html(createElement(NoticesGroup, { ...props, notices: [notice()], may: true, price: true, recordOf: () => null }))
    expect(drawn).toContain('aria-disabled="true"')
    expect(drawn).toContain('This step has no payment request here.')
  })
  it('the notice names its row by the step (a milestone) or by the payment request', () => {
    const rows = [{ step: { id: 'm-1' }, request: { id: 'r-1' } }, { step: null, request: { id: 'r-2' } }] as unknown as Parameters<typeof noticeRowOf>[1]
    expect(noticeRowOf({ step: { id: 'm-1' } }, rows)).toBe(rows[0])
    expect(noticeRowOf({ step: { id: 'r-2' } }, rows)).toBe(rows[1])
    expect(noticeRowOf({ step: { id: 'x' } }, rows)).toBeNull()
    expect(noticeRowOf({ step: null }, rows)).toBeNull()
  })
  it('Payments draws the group between the steps and Payments received; Record it… opens the step\'s own Record a payment with the notice', () => {
    const section = read('./money/view/PaymentsSection.tsx')
    const group = section.indexOf('<NoticesGroup')
    expect(group).toBeGreaterThan(section.indexOf('<PlanRowView'))
    expect(group).toBeLessThan(section.indexOf('<PaymentsReceived'))
    expect(section).toContain("const act = row ? ([row.act, ...row.more].find((one) => one?.id === 'record') ?? null) : null")
    expect(section).toContain("actions?.onDialog?.({ kind: 'depositPayment', requestId: request.id, noticeId: notice.id })")
    expect(section).toContain("onNotFound={(noticeId, words) => actions?.flow?.onNotice?.(noticeId, 'DISMISSED', words)}")
    expect(read('./money/view/MoneyTab.tsx')).not.toContain('NoticesSection')
  })
  it('one window for money that came in: Finance\'s, on this deposit, filled from the notice, which the money itself answers', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain("if (next?.kind === 'depositPayment') return openCameIn(next)")
    expect(page).toContain('invoiceId: asked.requestId,')
    expect(page).toContain('noticeId: notice.id, amount: notice.amount ?? null, day: notice.paidOn.slice(0, 10), words: notice.note')
    expect(page).toContain('{cameIn.element}')
    // No second window with other words.
    expect(read('./view/Dialogs.tsx')).not.toContain('PaymentDialog')
    for (const locale of LOCALES) expect((CATALOGUE[locale].orders as Record<string, string>)['payment.title'], locale).toBeUndefined()
  })
  it('every word in English and Italian; the old ones went', () => {
    for (const locale of LOCALES) for (const key of ['notices.customer', 'notices.says', 'notices.ref', 'notices.check', 'notices.waits', 'notices.record', 'notices.notFound', 'notices.noRequest', 'notices.failed', 'notices.busy']) expect(words(locale, key), `${locale} ${key}`).toBeTruthy()
    for (const locale of LOCALES) for (const key of ['notices.title', 'notices.recorded', 'notices.dismiss', 'notices.thenRecord']) expect(words(locale, key), `${locale} ${key}`).toBeUndefined()
  })
})

describe('row 35: Ask again — "Why? What must be different?" is required', () => {
  it('empty or blank is held; 3–500 letters pass', () => {
    expect(againWhyHeld('')).toBe('win.why.held')
    expect(againWhyHeld('   ')).toBe('win.why.held')
    expect(againWhyHeld('Wrong size on page 2')).toBeNull()
    expect(againWhyHeld('x'.repeat(501))).toBe('win.why.held')
  })
  it('the window marks it required; Cancel keeps its own words', () => {
    const windows = read('../../../../lib/record-thread/files-view/asks/view/AskWindows.tsx')
    expect(windows).toContain("<Field label={t('again.why')} hint={t('again.whyHint', { who: ask.who.label })} required>")
    expect(windows).toContain("<Field label={t('cancel.why')} hint={t('cancel.whyHint')} required>")
    expect(CATALOGUE.en['file-asks']?.['again.why']).toBe('Why? What must be different?')
  })
})

describe('row 55: "Open the measurements" — only for a reader who may read measures (WALL)', () => {
  const file = (over: Partial<OrderFile> = {}): OrderFile => ({ id: 'f-1', name: 'Rider measures.pdf', kind: 'DOCUMENT', category: null, contentType: 'application/pdf', sizeBytes: 3_000, versionNo: 1, at: '2026-12-05T10:00:00.000Z', from: { type: 'SalesOrder', id: 'o-1', label: 'SEED-SO-0001' }, line: { id: 'l-1', seq: 1 }, audience: 'OFFICE_ONLY', bodyData: true, alsoOn: [], alsoOnOther: 0, inThread: null, version: 1, ...over })
  const lines = [{ id: 'l-1', rider: { profileId: 'p-1' } }, { id: 'l-2', rider: null }]
  it('WALL: a reader without sales.measurements.view gets no link, so no act', () => {
    expect(measurementsHrefOf(file(), { mayReadMeasures: false, prefix: '/w/SCA', lines })).toBeNull()
    expect(orderViewerActsOf(file(), { details: () => false, money: false, measurements: (one) => measurementsHrefOf(one, { mayReadMeasures: false, prefix: '/w/SCA', lines }) !== null })).toEqual([])
  })
  it('a reader who may: the rider\'s measurement profile page, only for a body-data file on a line with a rider', () => {
    expect(measurementsHrefOf(file(), { mayReadMeasures: true, prefix: '/w/SCA', lines })).toBe('/w/SCA/sales/made-to-measure/p-1')
    expect(measurementsHrefOf(file({ bodyData: false }), { mayReadMeasures: true, prefix: '/w/SCA', lines })).toBeNull()
    expect(measurementsHrefOf(file({ line: null }), { mayReadMeasures: true, prefix: '/w/SCA', lines })).toBeNull()
    expect(measurementsHrefOf(file({ line: { id: 'l-2', seq: 2 } }), { mayReadMeasures: true, prefix: '/w/SCA', lines })).toBeNull()
    expect(measurementsHrefOf(file(), { mayReadMeasures: true, prefix: '/w/SCA', lines: null })).toBeNull()
  })
  it('the act comes after Zoom and before Versions and details; none without the host', () => {
    expect(orderViewerActsOf(file(), { details: () => true, money: false, zoom: () => true, measurements: () => true })).toEqual(['zoom', 'measurements', 'details'])
    expect(orderViewerActsOf(file(), { details: () => false, money: false })).toEqual([])
  })
  it('the order page hands it to the files ONLY with the right; the viewer opens it in a new tab', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain("...(can.measurements ? { measurements: (file: OrderFile) => measurementsHrefOf(file, { mayReadMeasures: can.measurements, prefix, lines: order.status === 'ready' ? order.value.lines : null }) } : {}),")
    expect(read('../../../_shared/record-thread/use-order-files.ts')).toContain('...(input.measurements ? { viewerMeasurementsOf: input.measurements } : {}),')
    const view = read('../../../../lib/record-thread/files-view/view/FilesView.tsx')
    expect(view).toContain('measurements: (one) => !!actions?.viewerMeasurementsOf?.(one),')
    expect(view).toContain("if (href) window.open(href, '_blank', 'noopener')")
    for (const locale of LOCALES) expect(CATALOGUE[locale]['record-thread-files-view']?.['order.measurements'], locale).toBeTruthy()
  })
})
