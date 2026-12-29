import { act, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { STANDS_MS } from '../../../lib/read-first/read-first'
import type { DeepRequestRecord } from './depth/api'
import { designScreen } from './fixtures'
import type { RequestsListModel } from './view-model'
import { RequestDetail } from './view/RequestDetail'

/**
 * A job made or a request closed opens the next one in the same window, its buttons and keys in the same place (the rule itself: lib/read-first). A finger that stays on the key and a double click are about one request, never about the next. The live window in React's client
 * renderer (a bare "DOM" that hears keys; its frame is a probe that keeps what it is handed). Made-up requests only.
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
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<object>()), DetailModal: (props: unknown) => ((h.frame = props), null), Lightbox: () => null }))

const FRESH = 'detail-thread-empty'
const listOf = (id: string): RequestsListModel => (designScreen.cases.find((entry) => entry.id === id)!.model as { list: RequestsListModel }).list
const recordOf = (id: string): DeepRequestRecord => (listOf(id).detail!.loaded as { value: DeepRequestRecord }).value

let root: Root | null = null
let said: string[]
const show = (from: string, id: string, read = true, dialog: RequestsListModel['dialog'] = null) => {
  const base = listOf(from)
  const record = recordOf(from)
  const loaded = read ? { status: 'ready' as const, value: { ...record, request: { ...record.request, id, ...(from === FRESH ? { status: 'NEW' as const } : {}) } } } : { status: 'loading' as const }
  const says = (what: string) => () => said.push(`${what} ${id}`)
  return act(async () =>
    root!.render(
      createElement(
        I18nProvider,
        { locale: 'en', messages: messagesFor('en', ['shell', 'plant']) },
        createElement(RequestDetail, {
          model: { ...base, dialog, detail: { ...base.detail!, id, loaded, busy: false, problem: null } },
          actions: { onAcknowledge: says('seen'), onMakeJob: says('job'), onClose: says('close'), onLock: says('lock'), onSignSafe: says('safe'), onMergeGroup: says('merge') },
        }),
      ),
    ),
  )
}
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const fire = async (type: string, key: string, repeat = false) => {
  const event = { key, repeat, altKey: false, ctrlKey: false, metaKey: false, target: null, prevented: false, preventDefault() { this.prevented = true } }
  await act(async () => [...(h.heard.get(type) ?? [])].forEach((listener) => listener(event)))
  return event.prevented
}
const holds = async (key: string, ms = 3000) => {
  for (let at = 0; at < ms; at += 100) {
    await fire('keydown', key, true)
    await wait(100)
  }
}
type Part = ReactElement<{ children?: ReactNode; heldReason?: string | null; onClick?: () => void; 'aria-keyshortcuts'?: string }>
const parts = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(parts) : isValidElement<{ children?: ReactNode }>(node) ? [node as Part, ...parts(node.props.children)] : [])
const button = (key: string) => parts((h.frame as { actions: ReactNode }).actions).find((part) => part.props['aria-keyshortcuts'] === key)!.props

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
  ['A, seen', 'a', 'seen', 'detail-thread-empty'],
  ['M, make a job', 'm', 'job', 'detail-thread-empty'],
  ['C, close without a job', 'c', 'close', 'detail-thread-empty'],
  ['L, lock as unsafe', 'l', 'lock', 'detail-thread-empty'],
  ['S, sign it safe', 's', 'safe', 'detail-unsafe'],
] as const)('%s', (_name, key, what, from) => {
  it('the key held over two requests is about one; let go and pressed again, about the next', async () => {
    await show(from, 'one')
    await fire('keydown', key)
    expect(said).toEqual([`${what} one`])
    await show(from, 'two', false)
    await holds(key)
    await show(from, 'two')
    await holds(key)
    expect(said).toEqual([`${what} one`])
    await fire('keyup', key)
    await fire('keydown', key)
    expect(said).toEqual([`${what} one`, `${what} two`])
  })

  it('a double click, or a quick second press, is about one; the button says that it reads, then it goes', async () => {
    await show(from, 'one')
    await act(async () => button(key).onClick!())
    await show(from, 'two')
    await wait(200)
    expect(button(key).heldReason).toBe('Reading the request…')
    await fire('keydown', key)
    await fire('keyup', key)
    expect(said).toEqual([`${what} one`])
    await wait(STANDS_MS)
    expect(button(key).heldReason ?? null).toBeNull()
    await fire('keydown', key)
    expect(said).toEqual([`${what} one`, `${what} two`])
  })
})

it('a request that is still being read takes no key', async () => {
  await show('detail-thread-empty', 'one', false)
  await wait(5000)
  for (const key of ['a', 'm', 'c', 'l', 's', 'd']) await fire('keydown', key)
  expect(said).toEqual([])
})

it('the key that opened a window writes nothing into its first field; let go, it writes', async () => {
  await show('detail-thread-empty', 'one')
  await fire('keydown', 'c')
  await show('detail-thread-empty', 'one', true, { kind: 'close', draft: { reason: null, note: '', keepDown: false }, machineDown: false, busy: false, problem: null })
  expect(await fire('keydown', 'c', true)).toBe(true)
  await fire('keyup', 'c')
  expect(await fire('keydown', 'c')).toBe(false)
  expect(await fire('keydown', 'c', true)).toBe(false)
  expect(said).toEqual(['close one'])
})
