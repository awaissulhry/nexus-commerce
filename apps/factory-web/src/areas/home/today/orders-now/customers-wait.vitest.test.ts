import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../../../lib/session/context'
import type { OfficeSession } from '../../../../lib/session/session'
import type { TodayItem } from '../model'
import { Today } from '../Today'

/**
 * Home › Today as it opens from the menu, in React's client renderer (a bare "DOM"; the cards are probes that keep what the page hands them): the
 * customers who wait for our answer are a row of "Needs you", for whoever answers the requests, with the number of Sales › Incoming's own tile.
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
    setAttribute() {}
    removeAttribute() {}
    addEventListener() {}
    removeEventListener() {}
    style = {}
  }
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, body: null as Node | null, defaultView: null as unknown, cookie: '', visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, getElementById: () => null }
  doc.body = new Node(1, 'BODY', doc)
  const made = (name: string) => new Node(1, name.toUpperCase(), doc)
  Object.assign(doc, { createElement: made, createElementNS: (_space: string, name: string) => made(name), createTextNode: () => new Node(3, '#text', doc) })
  const win = { document: doc, HTMLIFrameElement: class {}, innerWidth: 1440, location: { href: 'http://localhost/w/DEMO/home/today', pathname: '/w/DEMO/home/today', search: '', hash: '' }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  type Live = { onChange?: (change: unknown) => void }
  return { container: () => new Node(1, 'DIV', doc), rows: new Map<string, { title: string; href?: string }>(), counted: null as number | null, replies: 6, fails: false, live: null as Live | null, reads: 0, silent: false, items: [] as unknown[], links: [] as [string, string][] }
})

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => undefined, push: () => undefined, refresh: () => undefined }), usePathname: () => '/w/DEMO/home/today', useSearchParams: () => new URLSearchParams('') }))
vi.mock('../../../../lib/orders-sheet/view/OfficeCards', () => ({
  OfficeCard: (props: { title: string; count?: number | null; children: ReactNode }) => ((h.counted = props.count ?? h.counted), props.children),
  OfficeEmpty: () => null,
  OfficeTiles: () => null,
  RowCards: (props: { children: ReactNode }) => props.children,
  RowCard: (props: { title: string; href?: string; children?: ReactNode }) => (h.rows.set(props.title, { title: props.title, href: props.href }), props.children),
}))
vi.mock('next/link', () => ({ default: (props: { href: string; children: ReactNode }) => (h.links.push([props.href, [props.children].flat().join('')]), null) }))
vi.mock('../../../../shell/live/use-live', () => ({ useLiveBus: (handlers: { onChange?: (change: unknown) => void }, on = true) => (on && (h.live = handlers), 'live'), useLiveState: () => 'live' }))
const row = (recordType: string, label: string, name: string) => ({ recordType, recordId: `id-${label}`, label, companyId: 'c1', party: { id: name, code: name, name }, lastMessage: { id: `m-${label}`, at: '2026-12-24T08:00:00.000Z', channel: 'PORTAL', authorName: null, excerpt: 'Made-up' } })
// Every other read of the page fails: what is asked here stands on its own.
const api = vi.hoisted(() => ({ get: async (_path: string): Promise<unknown> => undefined }))
vi.mock('../../../../lib/session/context', async (actual) => ({ ...(await actual<object>()), useOfficeApi: () => api }))
api.get = async (path) => {
  if (path === '/home/today' && h.items.length > 0) return { items: h.items, first: h.items, nextCursor: null }
  if (path === '/threads/waiting' && h.silent) return new Promise(() => undefined)
  if (path !== '/threads/waiting' || h.fails) throw new Error('not here')
  h.reads += 1
  return { rows: h.replies ? [row('SalesOrder', 'SO-12', 'Seed Racing'), row('PortalOrderRequest', 'RQ-7', 'Seed Moto')] : [], count: h.replies ?? 0, complete: true, next: null }
}

const item = (kind: string, record: TodayItem['record'], params: Record<string, string> = {}, severity: TodayItem['severity'] = 'MEDIUM', sub = 'r1') => ({ key: `${kind}:${record.id}:${sub}`, kind, category: 'APPROVAL', severity, record, words: { sentence: { key: kind, params } } }) as unknown as TodayItem
const COMPANY = { id: 'c1', code: 'DEMO', name: 'Seed Company A' }
const sessionOf = (permissions: string[]) => ({ user: { id: 'u1', email: 'seed@example.test', displayName: 'Seed Requests', locale: 'en-GB' }, tenant: { id: 'x', slug: 'seed', name: 'Seed' }, company: COMPANY, companies: [COMPANY], sites: [], permissions }) as unknown as OfficeSession
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 6; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
let root: Root | null = null
const open = async (permissions: string[], locale: 'en' | 'it' = 'en') => {
  root = createRoot(h.container() as unknown as Element)
  const messages = messagesFor(locale, ['home', 'today', 'home-to-invoice', 'orders-sheet', 'order-life', 'department'])
  await settle(() => root!.render(createElement(I18nProvider, { locale, messages, children: createElement(OfficeSessionProvider, { session: sessionOf(permissions), children: createElement(Today) }) })))
}
const door = () => [...h.rows.values()].filter((row) => row.href?.includes('CUSTOMER_REPLIES'))
afterEach(async () => {
  await act(async () => root?.unmount())
  h.rows.clear()
  Object.assign(h, { counted: null, replies: 6, fails: false, live: null, reads: 0, silent: false, items: [], links: [] })
})

const REQUESTS = ['home.view', 'sales.inquiries.view', 'sales.inquiries.manage', 'threads.read']

describe('"Customers waiting for our answer" on Today', () => {
  it('whoever answers requests reads how many, and one press opens exactly them; it is one of the rows the card counts', async () => {
    await open(REQUESTS)
    expect(door()).toEqual([{ title: 'Customers waiting for our answer: 6', href: '/w/DEMO/sales/incoming?tile=CUSTOMER_REPLIES' }])
    expect(h.counted).toBe(1)
    // Who waits longest is named; each name opens that conversation at what they wrote. The others are counted.
    const named = h.links.filter(([href]) => href.includes('message=')).slice(-2)
    expect(named.map(([, words]) => words)).toEqual(['Seed Racing, SO-12', 'Seed Moto, RQ-7'])
    expect(named.map(([href]) => href)).toEqual([expect.stringMatching(/id-SO-12.*message=m-SO-12$/), expect.stringMatching(/id-RQ-7.*message=m-RQ-7$/)])
  })
  it('says it in Italian too, and for who also does the orders', async () => {
    await open([...REQUESTS, 'orders.view', 'orders.manage'], 'it')
    expect(door().map((row) => row.title)).toEqual(['Clienti che aspettano una nostra risposta: 6'])
  })
  it('no row when nobody waits; for who reads no conversations or does not answer requests, nothing is asked', async () => {
    h.replies = 0
    await open(REQUESTS)
    expect(door()).toEqual([])
    h.reads = 0
    h.replies = 6
    for (const only of [['home.view', 'threads.read'], ['home.view', 'sales.inquiries.view', 'sales.inquiries.manage'], ['home.view', 'sales.inquiries.view', 'threads.read']]) {
      await open(only)
      expect([door(), h.reads]).toEqual([[], 0])
    }
  })
  it('the number does not come: every other row stands at once, a hurt person\'s first; without another row the card says that it reads, never that nothing waits', async () => {
    const hurt = item('ACCIDENT_REPORTED', { type: 'Incident', id: 'i1', label: 'SEED-INC-1' }, { place: 'SEED-O4' }, 'HIGH')
    h.silent = true
    h.items = [hurt]
    await open(REQUESTS)
    expect([h.rows.size, h.counted, door()]).toEqual([1, 1, []])
    // It comes: its row stands after that one.
    h.silent = false
    h.rows.clear()
    await settle(() => h.live!.onChange!({ type: 'thread.message_posted', fields: { recordType: 'SalesOrder' } }))
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 600))))
    expect([[...h.rows.keys()].at(-1), h.rows.size, h.counted]).toEqual(['Customers waiting for our answer: 6', 2, 2])
    await act(async () => root?.unmount())
    Object.assign(h, { silent: true, items: [], counted: null })
    h.rows.clear()
    await open(REQUESTS)
    expect([h.rows.size, h.counted]).toEqual([0, null])
  })
  it('a customer writes: the number is read again; a word of the floor reads nothing', async () => {
    await open(REQUESTS)
    h.replies = 7
    const after = async (recordType: string) => {
      await settle(() => h.live!.onChange!({ type: 'thread.message_posted', fields: { recordType } }))
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 600))))
      return h.reads
    }
    expect(await after('FloorRoom')).toBe(1)
    expect(await after('PortalOrderRequest')).toBe(2)
    expect(door().map((row) => row.title)).toContain('Customers waiting for our answer: 7')
  })
})
