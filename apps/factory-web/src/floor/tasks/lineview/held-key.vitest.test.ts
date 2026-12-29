import { act, createElement, Fragment, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { STANDS_MS } from '../../../lib/read-first/read-first'
import { designScreen } from './fixtures'
import type { LineAction, LineViewModel } from './view/LineViewScreen'
import { LineViewScreen } from './view/LineViewScreen'

/**
 * After a decision the next one opens by itself, its Approve in the same place (the rule: lib/read-first). A key that stays down, or a quick second
 * press, answers one of them. The live page in React's client renderer (a bare "DOM" that hears keys; its frame is a probe that keeps the buttons it is handed).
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
  return { heard, actions: null as unknown, container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }) }
})
vi.mock('../../frame/view/FloorFrameView', () => ({ FloorFrameView: ({ actions }: { actions?: unknown }) => ((h.actions = actions), createElement(Fragment)) }))

type Step = Extract<LineViewModel['step'], { kind: 'decide' }>
const caseOf = (id: string) => designScreen.cases.find((entry) => entry.id === id)!.model as unknown as LineViewModel
const PAIRS = [
  ['scrap over the limit', caseOf('scrap')],
  ['a time block', caseOf('block')],
  ['a correction', caseOf('correction')],
] as const
const named = (model: LineViewModel, id: string, extra: Partial<Step> = {}): LineViewModel => {
  const step = model.step as Step
  return { ...model, step: { ...step, item: { ...step.item, id } as Step['item'], ...extra } }
}

let root: Root | null = null
let said: LineAction[]
const show = (model: LineViewModel) =>
  act(async () =>
    root!.render(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-lineview', 'floor-tasks', 'ds-words']) }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(LineViewScreen, { model, onAction: (action) => void said.push(action) }) })),
    ),
  )
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
interface Action { readonly label: string; readonly heldReason?: string | null; readonly onPress: () => void }
const button = (label: string): Action => (h.actions as ReactElement<{ actions: readonly Action[] }>).props.actions.find((action) => action.label === label)!
/** A press, as the button takes it: held, it only says why. */
const press = (label: string) => act(async () => void (button(label).heldReason ? undefined : button(label).onPress()))

beforeEach(() => {
  vi.useFakeTimers()
  said = []
  root = createRoot(h.container() as unknown as Element)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  vi.useRealTimers()
})

describe.each(PAIRS)('%s', (_name, model) => {
  it('one chosen in the list takes an answer at once; the next one, that opened by itself, only when it has stood there', async () => {
    await show(caseOf('now'))
    await show(named(model, 'one'))
    expect(button('Approve').heldReason ?? null).toBeNull()
    await press('Approve')
    await show(named(model, 'two', { done: true }))
    for (const label of ['Approve', 'Reject']) {
      expect(button(label).heldReason).toBe('This is the next one. Read it first.')
      await press(label)
    }
    await wait(STANDS_MS - 50)
    await press('Approve')
    expect(said).toHaveLength(1)
    await wait(100)
    expect(button('Approve').heldReason ?? null).toBeNull()
    await press('Approve')
    expect(said).toHaveLength(2)
  })
})

it('a correction counts from when its record was read, not from when it opened', async () => {
  const model = caseOf('correction')
  await show(named(model, 'one'))
  await show(named(model, 'two', { done: true, record: null }))
  await wait(5000)
  await press('Approve')
  await show(named(model, 'two', { done: true }))
  await press('Approve')
  expect(said).toEqual([])
  await wait(STANDS_MS + 10)
  await press('Approve')
  expect(said).toHaveLength(1)
})

it('a sync conflict: neither answer goes before it was read', async () => {
  const model = caseOf('conflict')
  await show(named(caseOf('scrap'), 'one'))
  await show(named(model, 'two', { done: true }))
  await press('Keep the recorded one')
  await press('Send to the office')
  expect(said).toEqual([])
})

it('a key that stays down on a button presses nothing more: the browser would press it again and again', async () => {
  await show(named(caseOf('scrap'), 'two', { done: true }))
  const stopped: string[] = []
  const down = (key: string, repeat: boolean) => [...(h.heard.get('keydown') ?? [])].forEach((listener) => listener({ key, repeat, target: { closest: () => ({}) }, preventDefault: () => void stopped.push(key) }))
  down('Enter', false)
  expect(stopped).toEqual([])
  down('Enter', true)
  down(' ', true)
  expect(stopped).toEqual(['Enter', ' '])
})
