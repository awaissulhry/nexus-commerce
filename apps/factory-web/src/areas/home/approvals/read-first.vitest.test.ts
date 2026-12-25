import { act, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { CAN, GRAINS, PEOPLE, approvalRow, pending } from '../../sales/quotes/record/fixtures'
import type { QuoteDetail } from '../../sales/quotes/api'
import { DEPTH_CASES } from './depth/fixtures'
import type { ApprovalsViewModel, InboxViewModel } from './model'
import { STANDS_MS } from './read-first'
import { REQUEST_CASES } from './requests/fixtures'
import { RequestReview } from './requests/view/RequestReview'
import { QuoteReview } from './view/ApprovalsView'
import { TaskReview } from './view/TaskReview'

/**
 * A yes opens the next request in the same window, its Approve in the same place, its key the same key. What is left of the last press never answers
 * the next one, and nothing is answered that was not read. The live windows in React's client renderer (a bare "DOM" that hears keys; the window's
 * frame is a probe that keeps what it is handed). Made-up requests only.
 */
const h = vi.hoisted(() => {
  const heard = new Map<string, Set<(event: unknown) => void>>()
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = {
    document: doc,
    HTMLIFrameElement: class {},
    addEventListener: (type: string, listener: (event: unknown) => void) => void heard.set(type, (heard.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: (event: unknown) => void) => void heard.get(type)?.delete(listener),
  }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { heard, frame: null as unknown, container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }) }
})
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<object>()), DetailModal: (props: unknown) => ((h.frame = props), null), Modal: () => null, StepUpModal: () => null }))
vi.mock('../../../record-panels/i18n', async (original) => ({ ...(await original<object>()), WithMessages: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children) }))
vi.mock('next/navigation', () => ({ usePathname: () => '/w/DEMO/home/approvals', useRouter: () => ({ push() {}, replace() {} }), useSearchParams: () => new URLSearchParams() }))

let root: Root | null = null
let said: string[]
const wrap = (element: ReactElement) => createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'approvals', 'approvals-depth', 'sales', 'production-brand']) }, element)
const show = (element: ReactElement) => act(async () => root!.render(wrap(element)))
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const event = (key: string, over: object = {}) => ({ key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, target: null, prevented: false, preventDefault() { this.prevented = true }, ...over })
const fire = async (type: string, one: ReturnType<typeof event>) => {
  await act(async () => [...(h.heard.get(type) ?? [])].forEach((listener) => listener(one)))
  return one
}
const down = (key = 'a') => fire('keydown', event(key))
const holds = async (key = 'a', ms = 3000) => {
  for (let at = 0; at < ms; at += 100) {
    await fire('keydown', event(key, { repeat: true }))
    await wait(100)
  }
}
const up = (key = 'a') => fire('keyup', event(key))
type Part = ReactElement<{ children?: ReactNode; heldReason?: string | null; onClick?: () => void; 'aria-keyshortcuts'?: string }>
const parts = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(parts) : isValidElement<{ children?: ReactNode }>(node) ? [node as Part, ...parts(node.props.children)] : [])
/** The window's Approve button. */
const yes = () => {
  const { actions, footer } = h.frame as { actions?: ReactNode; footer?: ReactNode }
  return parts([actions, footer]).find((part) => part.props['aria-keyshortcuts'] === 'a')!.props
}

// ---- the three windows, each showing request 1 or 2, read or still being read --------------------------------------------------------
const quoteWindow = (id: string, read: boolean) => {
  const rows = ['1', '2'].map((one) => approvalRow({ id: one, quoteId: `q-${one}`, quoteVersion: pending().version, held: null } as never))
  const model = { prefix: '/w/DEMO', me: PEOPLE.finance, grains: GRAINS.finance, can: CAN.finance, view: 'waiting', rows: { items: rows, problem: null }, open: { id, quote: read ? { status: 'ready', value: pending() as QuoteDetail } : { status: 'loading' } }, rejecting: false, busy: false, notice: null } as never as ApprovalsViewModel
  return createElement(QuoteReview, { model, actions: { onApprove: async () => said.push(id) > 0 } })
}
const taskCase = DEPTH_CASES.find((entry) => entry.id === 'w2b-307-review')!.model as InboxViewModel
const taskWindow = (id: string, read: boolean) => {
  const { detail } = taskCase.taskReview as { detail: { value: { id: string } } }
  const row = taskCase.rows.items!.find((item) => item.task?.id === detail.value.id)!
  const items = ['1', '2'].map((one) => ({ ...row, key: `task:${one}`, task: { ...row.task!, id: one } }))
  const model = { ...taskCase, rows: { items, problem: null }, taskReview: { ...taskCase.taskReview!, id, detail: read ? { status: 'ready', value: { ...detail.value, id } } : { status: 'loading' } } } as never as InboxViewModel
  return createElement(TaskReview, { model, kindWords: () => 'a request', actions: { onApprove: () => void said.push(id) } } as never)
}
const requestCase = REQUEST_CASES.find((entry) => entry.id === 'f-pr-08-rush')!.model as InboxViewModel
const requestWindow = (id: string, read: boolean) => {
  const review = requestCase.requestReview as never as { record: { value: { request: object } } }
  const record = read ? { status: 'ready', value: { ...review.record.value, request: { ...review.record.value.request, id } } } : { status: 'loading' }
  return createElement(RequestReview, { review: { ...review, id, record }, grains: { price: true }, offline: false, nav: { ids: ['1', '2'] }, actions: { onAccept: () => void said.push(id) } } as never)
}

beforeEach(() => {
  vi.useFakeTimers()
  said = []
  h.frame = null
  root = createRoot(h.container() as unknown as Element)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  vi.useRealTimers()
  expect(['keydown', 'keyup', 'blur'].map((type) => h.heard.get(type)?.size ?? 0), 'the keys are heard no more').toEqual([0, 0, 0])
})

describe.each([
  ['a quote', quoteWindow],
  ['a request of an order, a purchase or a price', taskWindow],
  ['a customer’s wish', requestWindow],
] as const)('the review of %s', (_name, window) => {
  it('nothing is answered before it is read: no key, no button', async () => {
    await show(window('1', false))
    await down()
    await up()
    await wait(5000)
    await down()
    expect(said).toEqual([])
    const button = parts([(h.frame as { actions?: ReactNode }).actions]).find((part) => part.props['aria-keyshortcuts'] === 'a')
    if (button) expect(button.props.heldReason).toMatch(/^Reading/)
  })

  it('a finger that stays on A says yes once: the next one waits until it is let go and pressed again', async () => {
    await show(window('1', true))
    await down()
    expect(said).toEqual(['1'])
    await holds()
    await show(window('2', false))
    await holds()
    await show(window('2', true))
    await holds()
    // Some keyboards say it again without calling it a repeat.
    await down()
    expect(said).toEqual(['1'])
    await up()
    await down()
    expect(said).toEqual(['1', '2'])
  })

  it('a quick second press, or a double click, never reaches the next one; a press after it stood there does', async () => {
    await show(window('1', true))
    await down()
    await up()
    await show(window('2', true))
    await wait(STANDS_MS - 100)
    await down()
    await up()
    expect(yes().heldReason).toMatch(/^Reading/)
    await act(async () => yes().onClick!())
    expect(said).toEqual(['1'])
    await wait(100)
    expect(yes().heldReason ?? null).toBeNull()
    await act(async () => yes().onClick!())
    expect(said).toEqual(['1', '2'])
  })

  it('Enter held on the button is no second press; in a text it goes on as ever', async () => {
    await show(window('1', true))
    const on = (tag: string) => ({ closest: (what: string) => (what === tag ? {} : null) })
    expect((await fire('keydown', event('Enter', { repeat: true, target: on('button') }))).prevented).toBe(true)
    expect((await fire('keydown', event('Enter', { repeat: false, target: on('button') }))).prevented).toBe(false)
    expect((await fire('keydown', event('Enter', { repeat: true, target: on('textarea') }))).prevented).toBe(false)
  })
})
