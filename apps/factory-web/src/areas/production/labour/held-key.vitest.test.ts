import { act, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { STANDS_MS } from '../../home/approvals/read-first'
import { useComes } from '../now/comes'
import { designScreen } from './fixtures'
import type { LabourModel } from './view/LabourView'
import { ItemDetail } from './view/ItemDetail'

/**
 * A decision opens the next item in the same window, and an act on a row of "Production now" opens the next row, their buttons in the same place: what is left of
 * the last press never answers those (the rule itself: home/approvals/read-first). The live window in React's client renderer; its frame is a probe.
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
  const container = () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {}, appendChild() {}, insertBefore() {}, removeChild() {} })
  return { heard, container, frame: null as unknown as { actions?: ReactNode } | null }
})
vi.mock('../../../lib/i18n/ds-parts', async (original) => ({ ...(await original<object>()), DetailModal: (props: never) => ((h.frame = props), null) }))
vi.mock('../../../record-panels/i18n', async (original) => ({ ...(await original<object>()), WithMessages: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children) }))

let root: Root
let said: string[]
beforeEach(() => {
  vi.useFakeTimers()
  said = []
  root = createRoot(h.container() as unknown as Element)
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  expect(['keydown', 'keyup', 'blur'].map((type) => h.heard.get(type)?.size ?? 0), 'the keys are heard no more').toEqual([0, 0, 0])
})
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const fire = (type: string, key: string, repeat = false) => act(async () => [...(h.heard.get(type) ?? [])].forEach((listener) => listener({ key, repeat, metaKey: false, ctrlKey: false, altKey: false, target: null, preventDefault() {} })))
type Part = ReactElement<Record<string, unknown> & { children?: ReactNode }>
/** The elements of a tree, with what its own small components draw. */
const parts = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(parts) : isValidElement<{ children?: ReactNode }>(node) ? [node as Part, ...parts(node.props.children)] : [])

describe('the window of an item of Labour', () => {
  const model = (designScreen.cases.find((entry) => entry.id === 'correction')!.model as unknown as { model: LabourModel }).model
  const show = (key: string, read = true) =>
    act(async () =>
      root.render(
        createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['production-labour', 'production', 'lists']) }, createElement(ItemDetail, {
          model: { ...model, detail: { key, loaded: read ? model.detail!.loaded : { status: 'loading' } } } as LabourModel,
          open: null,
          ids: ['CORRECTION:1', 'CORRECTION:2'],
          actions: { onApproveOpen: () => void said.push(`yes ${key}`), onRejectOpen: () => void said.push(`no ${key}`) } as never,
        })),
      ),
    )
  const button = (key: 'a' | 'r') => parts(h.frame!.actions).find((part) => part.props['aria-keyshortcuts'] === key)!.props as { heldReason: string | null }

  it.each([['a', 'yes'], ['r', 'no']] as const)('a finger that stays on %s answers once: the next item waits until it is let go and pressed again', async (key, word) => {
    await show('CORRECTION:1')
    await fire('keydown', key)
    expect(said).toEqual([`${word} CORRECTION:1`])
    await show('CORRECTION:2', false)
    for (let turn = 0; turn < 30; turn += 1) { await fire('keydown', key, true); await wait(100); if (turn === 5) await show('CORRECTION:2') }
    // Some keyboards say it again without calling it a repeat.
    await fire('keydown', key)
    expect(said).toEqual([`${word} CORRECTION:1`])
    await fire('keyup', key)
    await fire('keydown', key)
    expect(said).toEqual([`${word} CORRECTION:1`, `${word} CORRECTION:2`])
  })

  it('a quick second press or a double click never reaches the next item; a press after it stood there does', async () => {
    await show('CORRECTION:1')
    expect([button('a').heldReason, button('r').heldReason]).toEqual([null, null])
    await fire('keydown', 'a')
    await fire('keyup', 'a')
    await show('CORRECTION:2')
    await wait(STANDS_MS - 100)
    await fire('keydown', 'a')
    await fire('keyup', 'a')
    expect(said).toEqual(['yes CORRECTION:1'])
    expect([button('a').heldReason, button('r').heldReason]).toEqual(['Still reading.', 'Still reading.'])
    await wait(100)
    expect([button('a').heldReason, button('r').heldReason]).toEqual([null, null])
    await fire('keydown', 'a')
    expect(said).toEqual(['yes CORRECTION:1', 'yes CORRECTION:2'])
  })
})

describe('the open row of "Production now"', () => {
  let now: ReturnType<typeof useComes>
  const Probe = ({ open }: { open: string | null }) => ((now = useComes(open)), null)
  const show = (open: string | null) => act(async () => root.render(createElement(Probe, { open })))

  it('the row that opens by itself stands a moment before its buttons work', async () => {
    await show('one')
    await wait(STANDS_MS)
    expect(now.settles).toBe(false)
    await show('two')
    expect(now.settles).toBe(true)
    await wait(STANDS_MS - 1)
    expect(now.settles).toBe(true)
    await wait(1)
    expect(now.settles).toBe(false)
  })
  it('a row that a person opens works at once, also right after the one before; the one that comes by itself after it does not', async () => {
    await show('one')
    await act(async () => now.pick('two'))
    await show('two')
    expect(now.settles).toBe(false)
    await show('three')
    expect(now.settles).toBe(true)
    await act(async () => now.pick('one'))
    await show('one')
    expect(now.settles).toBe(false)
  })
  it('a button of the list that acts at once takes no press right after an act: the next row stands under the pointer', async () => {
    await show('one')
    expect(now.takes()).toBe(true)
    now.acted()
    expect(now.takes()).toBe(false)
    await wait(STANDS_MS - 1)
    expect(now.takes()).toBe(false)
    await wait(1)
    expect(now.takes()).toBe(true)
  })
})
