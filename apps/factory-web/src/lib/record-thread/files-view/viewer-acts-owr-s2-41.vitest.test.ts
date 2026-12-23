import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { cardMenuOf, orderFileActsOf, type OrderFile } from './model'
import { orderViewerActsOf } from './use-order-file-viewer'

/**
 * owr-s2-41 step 2 (S1's yes, LF2/shared-asks.md 2026-12-01 09:44; prototype dl.js:80 `fileViewer` mfoot) — S2's files view hands the ONE
 * viewer the design's acts on the file shown: "Versions and details…" where the card's menu holds that window (the card's own rule),
 * "Open Money" on an invoice's paper (after "Show in the chat") where the page has a Money tab. "Zoom and scan code…" is not offered
 * (named in the notes). Written to run once at READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ORDER = '0190f0e2-8000-7000-8000-000000000001'

const file = (over: Partial<OrderFile>): OrderFile => ({
  id: 'f-1',
  name: 'Sizes.pdf',
  kind: 'DOCUMENT',
  category: null,
  contentType: 'application/pdf',
  sizeBytes: 3_000,
  versionNo: 1,
  at: '2026-11-24T10:00:00.000Z',
  from: { type: 'SalesOrder', id: ORDER, label: 'SEED-SO-0001' },
  line: null,
  audience: 'OFFICE_ONLY',
  bodyData: false,
  alsoOn: [],
  alsoOnOther: 0,
  inThread: null,
  version: 3,
  ...over,
})
const MAY = { upload: true, delete: true, share: true, ask: true, askCustomer: true }
const detailsOf = (readOnly: boolean) => (one: OrderFile) => cardMenuOf(orderFileActsOf(one, { orderId: ORDER, may: MAY, readOnly, now: Date.parse('2026-12-01T10:00:00Z'), versions: true })).some((act) => act.act === 'details')

describe('owr-s2-41 step 2 — the design\'s acts on the file the viewer shows', () => {
  it('the order\'s own file: "Versions and details…" exactly where its card menu holds that window (the card\'s own rule)', () => {
    expect(orderViewerActsOf(file({}), { details: detailsOf(false), money: true })).toEqual(['details'])
    // Read-only: the card holds no window act → the viewer offers none either (never a door the card does not have)
    expect(orderViewerActsOf(file({}), { details: detailsOf(true), money: true })).toEqual([])
  })
  it('an invoice\'s paper: "Open Money" — only where the page has a Money tab', () => {
    const invoice = file({ id: 'inv', name: 'TD01-2026-0004.pdf', from: { type: 'Invoice', id: 'i-1', label: 'TD01-2026-0004' }, made: 'INVOICE' })
    expect(orderViewerActsOf(invoice, { details: detailsOf(false), money: true })).toEqual(['money'])
    expect(orderViewerActsOf(invoice, { details: detailsOf(false), money: false })).toEqual([])
  })
  it('a file the read does not list gets nothing', () => {
    expect(orderViewerActsOf(null, { details: () => true, money: true })).toEqual([])
    expect(orderViewerActsOf(undefined, { details: () => true, money: true })).toEqual([])
  })
  it('the files view passes them to S1\'s viewer: details office only, through the card\'s act; Money after the chat; the viewer closes first', () => {
    const view = read('./view/FilesView.tsx')
    expect(view).toContain('actions={viewerActs /* owr-s2-41 step 2')
    expect(view).toContain("details: (one) => !customer && !!actions?.onOrderAct && cardMenuOf(orderFileActsOf(one, ")
    expect(view).toContain('money: !!actions?.onViewerMoney,')
    expect(view).toContain("label: t('acts.menu.details'),")
    expect(view).toContain("label: t('order.openMoney'),")
    expect(view).toContain('afterChat: true,')
    expect(view.match(/actions\?\.onViewerClose\?\.\(\)\n\s+actions\?\.on(OrderAct|ViewerMoney)/g)).toHaveLength(2)
  })
  it('the order page gives the door only with a Money tab (a designer has none); the container hands it on', () => {
    const page = read('../../../areas/sales/orders/record/OrderRecord.tsx')
    // The tabs of this reader on this order, not of their role alone: who cannot read its money gets no door to it.
    expect(page).toContain('const tabsOfReader = useMemo(() => recordTabs(can, orderOfTabs), [can, orderOfTabs])')
    expect(page).toContain("...(tabsOfReader.includes('money') ? { onMoney: () => router.replace(tabAddress(pathname, window.location.search, 'money', { narrow: narrowNow() }), { scroll: false }) } : {}),")
    const container = read('../../../areas/_shared/record-thread/use-order-files.ts')
    expect(container).toContain('...(input.onMoney ? { onViewerMoney: input.onMoney } : {}),')
  })
  it('the words, en and it: Versions and details… (the card menu\'s own) and Open Money (the Money tab\'s name)', () => {
    const say = (locale: (typeof LOCALES)[number]) => createTranslator(locale, messagesFor(locale, ['record-thread-files-view'])['record-thread-files-view'] ?? {})
    expect(say('en')('order.openMoney')).toBe('Open Money')
    expect(say('it')('order.openMoney')).toBe('Apri Importi')
    for (const locale of LOCALES) expect(say(locale)('acts.menu.details')).not.toBe('acts.menu.details')
  })
})
