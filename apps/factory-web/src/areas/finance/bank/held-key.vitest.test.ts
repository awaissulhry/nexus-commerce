import { act, createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import words from '../../../../messages/en/finance-bank.json'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { STANDS_MS } from '../../home/approvals/read-first'
import { designScreen } from './fixtures'
import { MatchPanel } from './view/MatchPanel'

/**
 * After a yes the next bank line opens in the same panel (the rule itself: home/approvals/read-first). A finger that stays on Enter and a quick
 * second press accept one line, never the next. The live panel in React's client renderer; its card is a probe that keeps what it is handed.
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
  return { heard, self: { closest: () => null, focus() {} }, panel: null as unknown as { onKeyDown: (event: unknown) => void; children: unknown } }
})
/** The panel's own element, with its key handler, instead of a real one: this test has no page. */
vi.mock('react/jsx-dev-runtime', async (original) => {
  const real = await original<{ jsxDEV: (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => unknown }>()
  return { ...real, jsxDEV: (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => (props?.className === 'fw-bank-panel' ? ((h.panel = props as never), ((props.ref as { current: unknown }).current = h.self), null) : real.jsxDEV(type, props, ...rest)) }
})

type Model = ComponentProps<typeof MatchPanel>['model']
const model = designScreen.cases.map((entry) => (entry.model as unknown as { page: Model }).page).find((found) => found.can.match && found.can.record && found.current.value?.state === 'TO_MATCH' && (found.current.value.suggestions[0]?.confidence as string) === 'HIGH')!
const lineOf = (id: string): Model => ({ ...model, current: { value: { ...model.current.value!, id }, problem: null }, match: { ...model.match, busy: false, picked: null } })

let root: Root | null = null
let said: string[]
const show = (id: string) =>
  act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['finance-bank']) }, createElement(MatchPanel, { model: lineOf(id), focusNonce: 0, actions: { onAccept: () => said.push(id) } }))))
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** The key in the panel itself (its own handler sees it where the panel has the focus). */
const press = (repeat = false) => act(async () => h.panel.onKeyDown({ key: 'Enter', repeat, metaKey: false, ctrlKey: false, altKey: false, target: h.self, preventDefault() {}, stopPropagation() {} }))
const letGo = () => act(async () => [...(h.heard.get('keyup') ?? [])].forEach((listener) => listener({ key: 'Enter' })))
const partOf = (node: ReactNode, wanted: (element: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | null => {
  if (Array.isArray(node)) { for (const child of node) { const found = partOf(child, wanted); if (found) return found } return null }
  if (!isValidElement<Record<string, unknown>>(node)) return null
  return wanted(node) ? node : partOf(node.props.children as ReactNode, wanted)
}
const accept = () => partOf(h.panel.children as ReactNode, (element) => element.props['aria-keyshortcuts'] === 'Enter')!
/** The buttons that put a line away, by their words: they take the line from the list, so the next one opens under the same finger. */
const putAway = () => Object.values(words.aside.as).flatMap((said) => partOf(h.panel.children as ReactNode, (element) => 'heldReason' in element.props && [element.props.children].flat().includes(said)) ?? [])

describe('the next bank line is never accepted by the end of the last press', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    said = []
    root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} } as unknown as HTMLElement)
  })
  afterEach(async () => {
    await act(async () => root?.unmount())
    vi.useRealTimers()
  })

  it('its button waits until the line stands there', async () => {
    await show('one')
    await wait(STANDS_MS)
    expect(accept().props.heldReason).toBeNull()
    await show('two')
    expect(accept().props.heldReason).toBe('One moment: read this line first.')
    await wait(STANDS_MS)
    expect(accept().props.heldReason).toBeNull()
  })

  it('the buttons that put it away wait as well', async () => {
    await show('one')
    await wait(STANDS_MS)
    expect(putAway().length).toBeGreaterThan(0)
    expect(putAway().map((button) => button.props.heldReason)).toEqual(putAway().map(() => null))
    await show('two')
    expect(putAway().map((button) => button.props.heldReason)).toEqual(putAway().map(() => 'One moment: read this line first.'))
    await wait(STANDS_MS)
    expect(putAway().map((button) => button.props.heldReason)).toEqual(putAway().map(() => null))
  })

  it('a held Enter answers one line', async () => {
    await show('one')
    await wait(STANDS_MS)
    await press()
    expect(said).toEqual(['one'])
    await show('two')
    for (let at = 0; at < 20; at += 1) {
      await press(true)
      await wait(100)
    }
    expect(said).toEqual(['one'])
    await letGo()
    await press()
    expect(said).toEqual(['one', 'two'])
  })

  it('a quick second press answers nothing', async () => {
    await show('one')
    await wait(STANDS_MS)
    await press()
    await letGo()
    await show('two')
    await press()
    expect(said).toEqual(['one'])
  })
})
