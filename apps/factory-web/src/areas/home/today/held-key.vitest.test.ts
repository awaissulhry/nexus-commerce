import { act, createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { STANDS_MS } from '../approvals/read-first'
import { designScreen } from './fixtures'
import type { QueueItem, TodayViewModel } from './model'
import { DecideModal } from './view/DecideModal'

/**
 * After an answer the next row of Today opens in the same window (the rule itself: approvals/read-first). A finger that stays on the key, a quick
 * second press and a double click answer one row, never the next. The live window in React's client renderer (a bare "DOM" that hears keys; its frame
 * is a probe that keeps what it is handed). Made-up rows only.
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
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<object>()), DetailModal: (props: unknown) => ((h.frame = props), null), Modal: () => null }))

type Props = ComponentProps<typeof DecideModal>
const models = designScreen.cases.map((entry) => entry.model as unknown as TodayViewModel)
const rows = models.flatMap((model) => (model.queue.status === 'ready' ? model.queue.data.items : []))
const quote = rows.find((item) => item.kind === 'QUOTE_APPROVAL')!
const task = rows.find((item) => item.kind === 'TASK_DUE')!
const review = models.map((model) => model.reviews[quote.key]).find((found) => found?.status === 'ready')!
const two = (item: QueueItem): QueueItem[] => ['one', 'two'].map((key) => ({ ...item, key }))

let root: Root | null = null
let said: string[]
const show = (item: QueueItem, open: string, read = true) =>
  act(async () =>
    root!.render(
      createElement(
        I18nProvider,
        { locale: 'en', messages: messagesFor('en', ['shell', 'home', 'sales', 'approvals']) },
        createElement(DecideModal, {
          items: two(item),
          keys: ['one', 'two'],
          open,
          total: 2,
          reviews: read ? { one: review, two: review } : {},
          busy: false,
          live: 'live',
          notice: null,
          onGo: () => undefined,
          onClose: () => undefined,
          onDialog: () => undefined,
          paused: false,
          actions: { onApprove: async (key: string) => said.push(key) > 0, onDone: async (key: string) => said.push(key) > 0 },
        } as unknown as Props),
      ),
    ),
  )
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const fire = (type: string, key: string, repeat = false) => act(async () => [...(h.heard.get(type) ?? [])].forEach((listener) => listener({ key, repeat, altKey: false, ctrlKey: false, metaKey: false, target: null, preventDefault() {} })))
const holds = async (key: string, ms = 3000) => {
  for (let at = 0; at < ms; at += 100) {
    await fire('keydown', key, true)
    await wait(100)
  }
}
type Part = ReactElement<{ children?: ReactNode; variant?: string; heldReason?: string | null; onClick?: () => void }>
const parts = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(parts) : isValidElement<{ children?: ReactNode }>(node) ? [node as Part, ...parts(node.props.children)] : [])
/** The window's main button. */
const main = () => parts(Object.values(h.frame as Record<string, ReactNode>).filter((value) => isValidElement(value))).find((part) => part.props.variant === 'primary')!.props

beforeEach(() => {
  vi.useFakeTimers()
  said = []
  root = createRoot(h.container() as unknown as Element)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  vi.useRealTimers()
})

describe.each([
  ['a yes to a quote (A)', quote, 'a'],
  ['a task that is done (E)', task, 'e'],
] as const)('%s', (_name, item, key) => {
  it('the key held over two rows answers one; let go and pressed again, the next', async () => {
    await show(item, 'one')
    await fire('keydown', key)
    expect(said).toEqual(['one'])
    await show(item, 'two', false)
    await holds(key)
    await show(item, 'two')
    await holds(key)
    expect(said).toEqual(['one'])
    await fire('keyup', key)
    await fire('keydown', key)
    expect(said).toEqual(['one', 'two'])
  })

  it('a double click, or a quick second press, answers one; the button says that it reads, then it goes', async () => {
    await show(item, 'one')
    await act(async () => main().onClick!())
    await show(item, 'two')
    await wait(200)
    expect(main().heldReason).toBeTruthy()
    await act(async () => main().onClick!())
    await fire('keydown', key)
    await fire('keyup', key)
    expect(said).toEqual(['one'])
    await wait(STANDS_MS)
    expect(main().heldReason ?? null).toBeNull()
    await act(async () => main().onClick!())
    expect(said).toEqual(['one', 'two'])
  })
})

it('a quote that was not read takes no yes', async () => {
  await show(quote, 'one', false)
  await wait(5000)
  await fire('keydown', 'a')
  await act(async () => main().onClick!())
  expect(said).toEqual([])
})
