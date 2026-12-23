import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { ORDER_FIRST_LISTS } from './first-lists'
import { RECORD_NAMESPACES } from './OrderRecord'
import { orderReadsOf } from './order-reads'

/**
 * nr-file-acts (next round 2026-12-18, D2): the office order page reads beside the order only what its reader may read — the factory
 * designer (orders.view.own) made five calls that answered 403 (schedule, "I paid" notices, the customer's requests, the baskets board,
 * the custom fields). orderReadsOf asks the SAME rights as the API; the page and the band's hook ask it before each read.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const permissionsOf = (...keys: string[]): string[] => keys.flatMap((key) => [...(templateOf(key)?.permissions ?? [])])
const NOTHING = { schedule: false, notices: false, requests: false, baskets: false, fields: false }

describe('nr-file-acts (D2): what the order page reads beside the order', () => {
  it('the factory designer (orders.view.own) reads none of the five: no 403 call', () => {
    const designer = permissionsOf('designer')
    expect(designer).toContain('orders.view.own')
    expect(designer).not.toContain('orders.view')
    expect(orderReadsOf(designer)).toEqual(NOTHING)
    expect(orderReadsOf([])).toEqual(NOTHING)
  })

  it('Sales reads the schedule, the notices, the requests and the fields; the work-order right adds the baskets', () => {
    expect(orderReadsOf(permissionsOf('sales'))).toMatchObject({ schedule: true, notices: true, requests: true, fields: true })
    // Who only sees orders does not hear that money is open: neither the plan nor the "I paid" notices.
    expect(orderReadsOf(['orders.view'])).toEqual({ schedule: false, notices: false, requests: true, baskets: false, fields: true })
    expect(orderReadsOf(['orders.view', 'payments.view', 'workorders.view'])).toEqual({ schedule: true, notices: true, requests: true, baskets: true, fields: true })
    expect(orderReadsOf(permissionsOf('production_manager'))).toMatchObject({ requests: true, baskets: true })
  })

  it('a designer with "Allow production" (workorders.view) reads the requests and the baskets, never the money parts or the fields', () => {
    expect(orderReadsOf(permissionsOf('designer', 'extra_allow_production'))).toEqual({ schedule: false, notices: false, requests: true, baskets: true, fields: false })
  })

  it('the rights are the API\'s own (each route\'s gate, read where it lives)', () => {
    const api = (path: string) => read(`../../../../../../factory-api/src/${path}`)
    const manifest = api('modules/sales/orders/manifest.ts')
    expect(manifest).toContain("'GET /sales/orders/:orderId/schedule': { audiences: ['office'], permission: 'orders.view', scope: 'record' }")
    expect(manifest).toContain("'GET /sales/orders/:orderId/payment-notices': { audiences: ['office'], permission: 'orders.view', scope: 'record' }")
    expect(api('modules/production/brand-requests/read.ts')).toContain('const parts = [scopeWhere(actor, ORDERS_VIEW, REQUEST_SCOPE), scopeWhere(actor, WORKORDERS_VIEW, REQUEST_SCOPE)]')
    expect(api('modules/production/baskets/board.ts')).toContain('if (holds(actor, WORKORDERS_VIEW)) return WORKORDERS_VIEW')
    expect(api('platform/fields/records.ts')).toContain("{ key: 'ORDER', model: 'SalesOrder', labelIt: 'Ordine', labelEn: 'Order', view: ORDERS_VIEW,")
  })

  it('the page and the band\'s hook ask it before each of the five reads', () => {
    const page = read('./OrderRecord.tsx')
    expect(page).toContain('const reads = useMemo(() => orderReadsOf(session.permissions), [session.permissions])')
    expect(page).toContain('      if (reads.schedule && value.depositRequired !== null && money) {\n        setSchedule((known) => known ?? PART_LOADING)\n        partRead(() => getSchedule(api, value.id))') // FR-10 (R2 #10): its one quiet 429 retry
    expect(page).toContain('    if (reads.requests) {\n      setRequests((known) => known ?? PART_LOADING)\n      listOrderRequests(api, readyId)')
    expect(page).toContain('customFields={reads.fields ? customFields : null}')
    const flow = read('./band/use-order-flow.ts')
    expect(flow).toContain('const reads = useMemo(() => orderReadsOf(permissions), [permissions])')
    expect(flow).toContain('if (!orderId || !status || !FLOOR_STATUSES.has(status) || !reads.baskets) {')
    expect(flow).toContain('if (!reads.notices) return Promise.resolve()')
  })
})

describe('the order’s page asks only for what it shows', () => {
  const page = readFileSync(new URL('./OrderRecord.tsx', import.meta.url), 'utf8')
  it('the work, the money’s and the quote’s parts are owed until their tab or window shows, and read again with the order while it does', () => {
    expect(page).toContain("const draws = { work: tab === 'production', money: tab === 'money' || (dialog !== null && MONEY_WINDOWS.has(dialog.kind)), quote: tab === 'changes' }")
    expect(page).toContain('owed.current = { work: true, money: true, quote: true }\n')
    expect(page).toContain('}, [draws.work, draws.money, draws.quote, readDrawn])')
  })
  it('what does not show when the order moves is dropped: back on its tab it says that it reads, never the numbers of before', () => {
    expect(page).toContain("      if (!shows.work) setWorkOrders(can.viewWorkOrders ? PART_LOADING : null)\n      if (!shows.money) {\n        setSettlement(can.viewInvoices ? PART_LOADING : null)")
    expect(page).toContain('      if (!shows.quote) setVersions(null)\n      readDrawn(value)')
  })
  it('every window of the money tab that draws the schedule, the settlement or an invoice’s state reads them where it opens', () => {
    const windows = readFileSync(new URL('./money/view/MoneyDialogs.tsx', import.meta.url), 'utf8')
    const kinds = [...windows.matchAll(/(?:dialog\??\.kind|kind) === '([A-Za-z]+)'/g)].map((hit) => hit[1]!)
    const listed = /MONEY_WINDOWS[^=]*= new Set\(\[([^\]]*)\]\)/.exec(page)![1]!
    // The price's and the costs' windows draw the margin and the order itself, nothing of the three.
    for (const kind of new Set(kinds)) if (!['priceAccept', 'priceUnaccept', 'costLine', 'costLineRemove', 'marginTarget'].includes(kind)) expect(listed, kind).toContain(`'${kind}'`)
    expect(kinds.length).toBeGreaterThan(3)
  })
  it('the list of orders brings the words this page names, so the first click into an order waits for none of them', () => {
    for (const list of RECORD_NAMESPACES) expect(ORDER_FIRST_LISTS, list).toContain(list)
  })
  it('the first look is asked beside the order, once for an order', () => {
    expect(page).toContain('useEffect(() => bringFirstLook(api, company, orderId), [api, company, orderId])')
  })
})
