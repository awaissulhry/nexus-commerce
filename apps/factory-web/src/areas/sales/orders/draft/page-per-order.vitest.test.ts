import { act, createElement, Fragment, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { DraftRecord } from '../../../../lib/order-draft/schema'
import type { RefuseWindowProps } from '../../inquiries/view/pane/catalogue/RefuseWindow'
import type { OfficeDraftModel } from './view/OfficeDraftView'
import { pageFor } from './PagePerOrder'

/**
 * One address shows every draft and sent order in turn. The live page in React's client renderer (a bare "DOM"; its view is a probe that keeps what
 * the page hands it): two orders, and answers that come after the second one was opened. Made-up orders and names only.
 */
const h = vi.hoisted(() => {
  class Node {
    childNodes: Node[] = []
    parentNode: Node | null = null
    textContent = ''
    namespaceURI = 'http://www.w3.org/1999/xhtml'
    constructor(readonly nodeType: number, readonly nodeName: string, readonly ownerDocument: unknown) {}
    get tagName() {
      return this.nodeName
    }
    get firstChild() {
      return this.childNodes[0] ?? null
    }
    appendChild(child: Node) {
      this.childNodes.push(child)
      child.parentNode = this
      return child
    }
    insertBefore(child: Node) {
      return this.appendChild(child)
    }
    removeChild(child: Node) {
      this.childNodes = this.childNodes.filter((node) => node !== child)
      return child
    }
    addEventListener() {}
    removeEventListener() {}
  }
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, body: null as Node | null, defaultView: null as unknown, cookie: '', visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
  doc.body = new Node(1, 'BODY', doc)
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, location: { pathname: '/w/DEMO/sales/orders/new', search: '' }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    container: () => new Node(1, 'DIV', doc),
    address: '',
    replaced: [] as string[],
    model: null as unknown,
    actions: null as unknown,
    refuse: null as unknown,
    said: [] as unknown[],
    refused: 0,
    live: null as null | ((change: { type: string; fields: Record<string, unknown> }) => void),
    orders: new Map<string, unknown>(),
    office: new Map<string, unknown>(),
    /** What the server answers late: kept until the test lets it go. */
    slow: new Map<string, (() => void)[]>(),
    late: new Set<string>(),
  }
})
const answer = <T,>(what: string, value: () => T): Promise<T> => (h.late.has(what) ? new Promise((resolve) => h.slow.set(what, [...(h.slow.get(what) ?? []), () => resolve(value())])) : Promise.resolve(value()))
const router = { push: () => undefined, replace: (href: string) => void h.replaced.push(href) }
const none = () => null
const session = { permissions: ['orders.manage', 'orders.view', 'quotes.view', 'quotes.manage'], company: { id: 'c1', code: 'DEMO', name: 'Seed Company' }, companies: [], user: { id: 'u1', displayName: 'Sam Sales' } }
const api = {}
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(h.address), usePathname: () => '/w/DEMO/sales/orders/new' }))
vi.mock('../../../../lib/session/context', async (original) => ({ ...(await original<object>()), useOfficeApi: () => api, useOfficeSession: () => session }))
vi.mock('../../../../shell/live/use-live', async (original) => ({ ...(await original<object>()), useLiveBus: (handlers: { onChange: typeof h.live }) => ((h.live = handlers.onChange), 'live') }))
vi.mock('../../../../record-panels/i18n', async (original) => ({ ...(await original<object>()), WithMessages: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children) }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: () => undefined }) }))
vi.mock('./api', async (original) => ({
  ...(await original<object>()),
  officeDraftPort: () => ({
    read: (id: string) => answer(`read ${id}`, () => h.orders.get(id)),
    header: (id: string, body: { subject?: string }) => answer(`save ${id}`, () => saved(id, body)),
  }),
  readOfficeRequest: (_api: unknown, id: string) => (h.office.has(id) ? answer(`office ${id}`, () => h.office.get(id)) : Promise.reject(new Error('Made-up: no answer'))),
  createOfficeDraft: () => answer('make', () => h.orders.get('made')),
}))
vi.mock('../record/band/api', async (original) => ({ ...(await original<object>()), readRequestBand: async () => null }))
vi.mock('../record/take-back/use-end-undo', () => ({ useEndUndo: () => (ended: unknown) => void h.said.push(ended) }))
vi.mock('../../inquiries/api', async (original) => ({ ...(await original<object>()), refuseCatalogueOrder: async () => { h.refused += 1; throw new Error('Made-up: the line went') }, findCustomerStyles: async () => [], listRequestCustomers: async () => ({ customers: [] }) }))
vi.mock('../../customers/record/drafts/api', async (original) => ({ ...(await original<object>()), listCustomerDrafts: async () => [] }))
vi.mock('../../customers/new-brand/use-new-customer', () => ({ useNewCustomer: () => ({ open: null, window: null }) }))
vi.mock('./use-request-design', () => ({ useRequestDesign: () => ({ model: null, reread: () => undefined, look: { open: false, fileId: null, others: [] }, override: { warnings: null } }) }))
vi.mock('../price/use-set-price', () => ({ useSetPrice: () => ({ open: null, window: null }) }))
vi.mock('../record/page/use-order-page', async (original) => ({ ...(await original<object>()), useOrderPage: () => null }))
vi.mock('../../../_shared/record-thread/OfficeRecordThread', () => ({ OfficeRecordThread: none }))
vi.mock('../../../_shared/customer-override/CustomerOverride', () => ({ CustomerOverrideProvider: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children) }))
vi.mock('../../../_shared/design-look/DesignLook', () => ({ DesignLook: none }))
vi.mock('../../../../lib/window-shell/view/DoItAnywayWindow', () => ({ DoItAnywayWindow: none }))
vi.mock('../../../../lib/lines-grid/draft/NotSavedWindow', () => ({ NotSavedWindow: none }))
vi.mock('../../inquiries/view/pane/catalogue/RefuseWindow', () => ({ RefuseWindow: (props: unknown) => ((h.refuse = props), null) }))
vi.mock('./view/OfficeDraftView', async (original) => ({ ...(await original<object>()), OfficeDraftView: ({ model, actions }: { model: unknown; actions: unknown }) => ((h.model = model), (h.actions = actions), null) }))

type Request = DraftRecord['request']
const base = async (): Promise<DraftRecord> => {
  const { kindsRecord } = await import('../../../../portal/customer/neworder/design-data')
  return kindsRecord()
}
let sample: DraftRecord
const orderOf = (id: string, over: Partial<Request> = {}): DraftRecord => ({ ...sample, request: { ...sample.request, id, version: 3, subject: `Made-up order ${id}`, ...over } })
const saved = (id: string, body: { subject?: string }) => {
  const now = h.orders.get(id) as DraftRecord
  const next = { ...now, request: { ...now.request, ...body, version: now.request.version + 1 } }
  h.orders.set(id, next)
  return next
}
const officeOf = (id: string, over: object = {}) => ({ request: { id, party: { id: 'p1', code: 'SEED', name: `Seed Racing ${id}` }, status: 'SENT', ...over }, may: { order: true, quote: true, refuse: true, confirm: true } })
const model = () => h.model as OfficeDraftModel
const actions = () => h.actions as { onHeader: (field: 'subject', value: string) => void; onHeaderLeave: (field: 'subject') => void }
const refuse = () => h.refuse as RefuseWindowProps
const shown = () => [model().record?.request.id ?? null, model().record?.request.subject ?? null]

let root: Root | null = null
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 5; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
const draw = async () => {
  const { OfficeDraftPage } = await import('./OfficeDraftPage')
  root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'order-draft', 'orders', 'sales-inquiries', 'order-record-flow', 'request-compose']) }, createElement(OfficeDraftPage)))
}
const open = async (address: string) => {
  h.address = address
  await act(draw)
  await settle()
}
const letGo = async (what: string) => {
  h.late.delete(what)
  const waiting = h.slow.get(what) ?? []
  h.slow.delete(what)
  expect(waiting.length, `${what} was asked`).toBeGreaterThan(0)
  await settle(() => waiting.forEach((go) => go()))
}

beforeEach(async () => {
  sample ??= await base()
  Object.assign(h, { address: '', replaced: [], model: null, actions: null, refuse: null, said: [], refused: 0, live: null })
  for (const kept of [h.orders, h.office, h.slow, h.late]) kept.clear()
  for (const id of ['7', '8']) {
    h.orders.set(id, orderOf(id, { status: 'DRAFT' }))
    h.office.set(id, officeOf(id))
  }
  root = createRoot(h.container() as unknown as Element)
})
afterEach(async () => void (await act(async () => root?.unmount())))

describe('every order has a page of its own', () => {
  it('an answer about the first order that comes after the second was opened never stands on the second one’s page', async () => {
    h.late.add('read 7')
    await open('draft=7')
    await open('draft=8')
    expect(shown()).toEqual(['8', 'Made-up order 8'])
    await letGo('read 7')
    expect(shown()).toEqual(['8', 'Made-up order 8'])
    expect(model().customer?.name).toBe('Seed Racing 8')
  })

  it('a slow save too: it is kept on its own order, and nothing of it is said on the other page', async () => {
    await open('draft=7')
    h.late.add('save 7')
    await settle(() => actions().onHeader('subject', 'Made-up: typed on 7'))
    await settle(() => actions().onHeaderLeave('subject'))
    expect(model().save).toEqual({ kind: 'saving' })
    await open('draft=8')
    expect(model().save).toEqual({ kind: 'idle' })
    await letGo('save 7')
    expect(shown()).toEqual(['8', 'Made-up order 8'])
    expect([model().save, model().problem, model().stale]).toEqual([{ kind: 'idle' }, null, false])
    // Back on the first one: what was typed is there.
    await open('draft=7')
    expect(shown()).toEqual(['7', 'Made-up: typed on 7'])
  })

  it('back to the start of a new order: nothing of the last one stands there', async () => {
    await open('draft=7')
    await open('')
    expect(model().record).toBeNull()
    expect(model().start).not.toBeNull()
  })

  it('the start page goes on with the order it has made; a third order gets a new one', () => {
    const start = pageFor({ key: 0, id: null }, null, null)
    const goesOn = pageFor(start, 'made', { key: 0, id: 'made' })
    expect(goesOn).toEqual({ key: 0, id: 'made' })
    expect(pageFor(goesOn, 'made', { key: 0, id: 'made' })).toBe(goesOn)
    expect(pageFor(goesOn, null, { key: 0, id: 'made' })).toEqual({ key: 1, id: null })
    // One that another start page made earlier is an order like every other.
    expect(pageFor({ key: 1, id: null }, 'made', { key: 0, id: 'made' })).toEqual({ key: 2, id: 'made' })
    expect(pageFor({ key: 1, id: '7' }, '8', null)).toEqual({ key: 2, id: '8' })
  })
})

describe('a colleague answers while the reason of a no is being typed', () => {
  const colleagueConfirms = () => {
    h.orders.set('7', orderOf('7', { status: 'ACCEPTED', number: 'RQ-DEMO-7', version: 4, salesOrder: { id: 'o1', number: 'SO-DEMO-1' } }))
    h.office.set('7', officeOf('7', { status: 'ACCEPTED', decidedBy: 'Olivia Owner', decidedAt: '2026-12-24T09:12:00.000Z' }))
  }
  const hears = () => h.live!({ type: 'portal_order_request.accepted', fields: { requestId: '7' } })
  const pressRefuse = () => settle(() => (model().refuse as ReactElement<{ onClick: () => void }>).props.onClick())
  beforeEach(() => {
    h.orders.set('7', orderOf('7', { status: 'SENT', number: 'RQ-DEMO-7' }))
  })

  it('the window stays, says who did what, keeps the reason; the button is gone', async () => {
    await open('draft=7')
    await pressRefuse()
    await settle(() => refuse().onReason('Made-up: no leather before March.'))
    expect(refuse()).toMatchObject({ number: 'RQ-DEMO-7', reason: 'Made-up: no leather before March.', answered: null })
    colleagueConfirms()
    h.refuse = null
    await settle(hears)
    expect(refuse()).toMatchObject({ reason: 'Made-up: no leather before March.', answered: { how: 'CONFIRMED', who: 'Olivia Owner', at: '2026-12-24T09:12:00.000Z' } })
    expect(model().refuse).toBeNull()
  })

  it('who it was comes a moment later: until then the window says what happened, and no made-up name', async () => {
    await open('draft=7')
    await pressRefuse()
    await settle(() => refuse().onReason('Made-up: no leather before March.'))
    colleagueConfirms()
    h.late.add('office 7')
    await settle(hears)
    expect(refuse()).toMatchObject({ reason: 'Made-up: no leather before March.', customer: 'Seed Racing 7', answered: { how: 'CONFIRMED', who: null } })
    await letGo('office 7')
    expect(refuse().answered).toMatchObject({ how: 'CONFIRMED', who: 'Olivia Owner' })
  })

  it('that read fails: the window and the typed reason stay', async () => {
    await open('draft=7')
    await pressRefuse()
    await settle(() => refuse().onReason('Made-up: no leather before March.'))
    colleagueConfirms()
    h.office.delete('7')
    h.refuse = null
    await settle(hears)
    expect(refuse()).toMatchObject({ reason: 'Made-up: no leather before March.', customer: 'Seed Racing 7', answered: { how: 'CONFIRMED', who: null } })
  })

  it('my own no whose answer was lost: it is said as every no, with its Undo, never as a colleague’s; the same words of a colleague who was not asked for are theirs', async () => {
    await open('draft=7')
    await pressRefuse()
    await settle(() => refuse().onReason('Made-up: no leather before March.'))
    const refusedAs = (reason: string) => {
      h.orders.set('7', orderOf('7', { status: 'REFUSED', number: 'RQ-DEMO-7', version: 4, refuseReason: reason }))
      h.office.set('7', officeOf('7', { status: 'REFUSED', decidedBy: 'Sam Sales', decidedAt: '2026-12-24T09:12:00.000Z' }))
      return settle(() => h.live!({ type: 'portal_order_request.refused', fields: { requestId: '7' } }))
    }
    await settle(() => refuse().onSubmit())
    expect([h.refused, h.said]).toEqual([1, []])
    h.refuse = null
    await refusedAs('Made-up: no leather before March.')
    expect(h.said).toEqual([{ kind: 'REFUSE', id: '7', number: 'RQ-DEMO-7' }])
    expect(model().refuse).toBeNull()
    // Never sent from here: those words are somebody else's, and the window says so.
    h.orders.set('8', orderOf('8', { status: 'SENT', number: 'RQ-DEMO-8' }))
    await open('draft=8')
    await pressRefuse()
    await settle(() => refuse().onReason('Made-up: the same words'))
    h.orders.set('8', orderOf('8', { status: 'REFUSED', number: 'RQ-DEMO-8', version: 4, refuseReason: 'Made-up: the same words' }))
    h.office.set('8', officeOf('8', { status: 'REFUSED', decidedBy: 'Olivia Owner', decidedAt: '2026-12-24T09:12:00.000Z' }))
    await settle(() => h.live!({ type: 'portal_order_request.refused', fields: { requestId: '8' } }))
    expect(refuse().answered).toMatchObject({ how: 'REFUSED', who: 'Olivia Owner' })
    expect(h.said).toHaveLength(1)
  })

  it('a no that was taken back waits again: an older answer is not said of it', async () => {
    h.orders.set('7', orderOf('7', { status: 'REFUSED', number: 'RQ-DEMO-7' }))
    h.office.set('7', officeOf('7', { status: 'REFUSED', decidedBy: 'Olivia Owner', decidedAt: '2026-12-24T09:12:00.000Z' }))
    await open('draft=7')
    expect(model().refuse).toBeNull()
    h.orders.set('7', orderOf('7', { status: 'SENT', number: 'RQ-DEMO-7', version: 5 }))
    h.office.set('7', officeOf('7'))
    await settle(() => h.live!({ type: 'portal_order_request.open_again', fields: { requestId: '7' } }))
    await pressRefuse()
    expect(refuse()).toMatchObject({ reason: '', answered: null })
  })
})
