import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { OfficeSessionProvider } from '../../../lib/session/context'
import type { OfficeSession } from '../../../lib/session/session'
import type { TaskDetail } from './api'
import type { InboxView } from './view/InboxView'
import { Approvals } from './Approvals'

/**
 * Home > Approvals, the page itself in React's client renderer (a bare "DOM", the view is a probe that keeps what the page hands it): a request is
 * opened, "No…" is pressed, and the window with the reasons stands there. The question belongs to the open request, so nothing that was
 * remembered for an earlier drawing may speak for it.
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
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, body: null as Node | null, defaultView: null as unknown, cookie: '', visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, getElementById: () => null }
  doc.body = new Node(1, 'BODY', doc)
  const win = { document: doc, HTMLIFrameElement: class {}, innerWidth: 1440, location: { href: 'http://localhost/w/DEMO/home/approvals', pathname: '/w/DEMO/home/approvals', search: '', hash: '' }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { container: () => new Node(1, 'DIV', doc), views: [] as unknown[], address: '', draw: null as null | (() => void), asked: [] as string[] }
})

const router = { replace: (href: string) => ((h.address = href.split('?')[1] ?? ''), h.draw?.()), push: () => undefined, refresh: () => undefined }
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/w/DEMO/home/approvals', useSearchParams: () => new URLSearchParams(h.address) }))
vi.mock('./view/InboxView', () => ({ InboxView: (props: unknown) => (h.views.push(props), null) }))
vi.mock('../today/live', () => ({ useTodayLive: () => 'live' }))
vi.mock('../../../shell/panels/approvals/use-approval-history', () => ({ useApprovalHistory: () => ({ model: null, actions: {}, refresh: () => undefined }) }))
vi.mock('./api', async (actual) => ({
  ...(await actual<object>()),
  listTasks: async () => ({ asOf: 'x', tiles: [], notice: { changedSinceAsked: 0 }, rows: [taskOf('t1'), taskOf('t2')], nextCursor: null }),
  getTask: async (_api: unknown, id: string) => taskOf(id),
  listRejectReasons: async () => (h.asked.push('reasons'), [{ code: 'OTHER', labelIt: 'Altro', labelEn: 'Other', needsDetail: true }]),
}))

const said = (en: string) => ({ en, it: en })
function taskOf(id: string): TaskDetail {
  const yes = { allowed: true, why: null }
  return {
    id, kind: 'QUOTE', kindLabel: said('Quote'), status: 'WAITING', summary: 'Seed', record: { type: 'Quote', id: `q-${id}`, label: `SEED-${id}` }, companyId: 'c1', siteId: null,
    requester: { kind: 'PERSON', id: 'u2', name: 'Seed Sales', me: false }, approver: { kind: 'ROLE', id: 'r1', name: 'Finance', me: true }, rule: null, signatureMeaning: null, requireStepUp: false, changeSize: said('small'), facts: [],
    requestedAt: '2026-12-01T08:00:00.000Z', dueAt: null, overdue: false, decidedAt: null, recheck: 'CURRENT', approve: yes, version: 1, changes: [], fingerprint: 'f', recheckLine: null, rules: [], deciders: [], decided: null, withdrawn: null,
    staleAt: null, history: [], reject: yes, withdraw: yes,
  } as unknown as TaskDetail
}

const COMPANY = { id: 'c1', code: 'DEMO', name: 'Seed Company A' }
const SESSION = { user: { id: 'u1', email: 'seed@example.test', displayName: 'Seed Finance', locale: 'en-GB' }, tenant: { id: 'x', slug: 'seed', name: 'Seed' }, company: COMPANY, companies: [COMPANY], sites: [], permissions: ['approvals.view', 'approvals.decide'], mfa: { enabled: true, required: true, satisfied: true } } as unknown as OfficeSession

const shown = () => h.views.at(-1) as Parameters<typeof InboxView>[0]
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 4; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}

let root: Root | null = null
const openPage = async (address: string) => {
  h.address = address
  root = createRoot(h.container() as unknown as Element)
  h.draw = () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['home', 'home-approvals']), children: createElement(OfficeSessionProvider, { session: SESSION, children: createElement(Approvals) }) }))
  await settle(() => h.draw!())
}
afterEach(async () => {
  await act(async () => root?.unmount())
  h.views.length = 0
  h.asked.length = 0
  h.draw = null
})

describe('"No…" on Home > Approvals', () => {
  it('a request opened from the list: the window with the reasons stands there', async () => {
    await openPage('')
    await settle(() => shown().actions!.onOpen!('t1'))
    expect(shown().model.taskReview).toMatchObject({ id: 't1', detail: { status: 'ready' } })
    await settle(() => shown().actions!.onReject!())
    expect(shown().model.dialog).toMatchObject({ kind: 'reject', reasons: { status: 'ready', value: [{ code: 'OTHER' }] } })
  })

  it('also when the address opens it; and the next request never finds the no of the one before', async () => {
    await openPage('open=t1')
    await settle(() => shown().actions!.onReject!())
    expect(shown().model.dialog).toMatchObject({ kind: 'reject', reasons: { status: 'ready' } })
    await settle(() => shown().actions!.onOpen!('t2'))
    expect(shown().model).toMatchObject({ dialog: null, taskReview: { id: 't2' } })
    await settle(() => shown().actions!.onReject!())
    expect(shown().model.dialog).toMatchObject({ kind: 'reject' })
    expect(h.asked).toHaveLength(2)
  })
})
