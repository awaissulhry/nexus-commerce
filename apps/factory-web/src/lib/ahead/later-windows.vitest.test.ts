import { act, createElement, Suspense } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'

/** The windows of a page whose program comes later (later-windows.tsx): a press is never lost. */
const h = vi.hoisted(() => {
  const heard = new Map<string, Set<() => void>>()
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = {
    document: doc,
    HTMLIFrameElement: class {},
    addEventListener: (type: string, listener: () => void) => void heard.set(type, (heard.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: () => void) => void heard.get(type)?.delete(listener),
    dispatchEvent: () => true,
  }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  const node = (tag: string): Record<string, unknown> => ({ nodeType: 1, nodeName: tag, tagName: tag, namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', style: { setProperty() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, removeChild() {}, insertBefore() {} })
  Object.assign(doc, { createElement: node })
  return { heard, away: null as null | (() => void), seen: [] as string[], container: () => node('DIV') }
})
vi.mock('./later-part', () => ({ DidNotCome: ({ onAway }: { onAway?: () => void }) => ((h.away = onAway ?? null), h.seen.push('did not come'), null) }))
vi.mock('@nexus/ui/primitives', () => ({ Spinner: () => (h.seen.push('it comes'), null) }))
const { laterWindows } = await import('./later-windows')

let root: Root | null = null
const show = (what: Parameters<Root['render']>[0]) => act(async () => (root ??= createRoot(h.container() as unknown as Element)).render(what))
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  h.seen.length = 0
  h.heard.clear()
})
type Props = { readonly open: string | null }
const Windows = ({ open }: Props) => (h.seen.push(`window ${String(open)}`), null)

it('draws nothing and asks for nothing while no window is wanted; the server neither', async () => {
  const load = vi.fn(async () => Windows)
  const { Part } = laterWindows<Props>(load, ({ open }) => open !== null)
  expect(renderToStaticMarkup(createElement(Part, { open: null }))).toBe('')
  await show(createElement(Part, { open: null }))
  expect([load.mock.calls.length, h.seen]).toEqual([0, []])
})

it('a press before the program is here: a sign, then the window that was asked for; the program is asked for once', async () => {
  let come = (_: typeof Windows) => undefined as void
  const load = vi.fn(() => new Promise<typeof Windows>((done) => (come = done)))
  const { Part, bring } = laterWindows<Props>(load, ({ open }) => open !== null)
  void bring()
  await show(createElement(Part, { open: null }))
  await show(createElement(Part, { open: 'print' }))
  expect(h.seen.at(-1)).toBe('it comes')
  await act(async () => come(Windows))
  expect(h.seen.at(-1)).toBe('window print')
  expect(load).toHaveBeenCalledTimes(1)
})

it('brought before the press: the window opens at once, and it is mounted while closed, as before', async () => {
  const { Part, bring } = laterWindows<Props>(async () => Windows, ({ open }) => open !== null)
  await show(createElement(Part, { open: null }))
  await act(async () => void (await bring()))
  expect(h.seen).toEqual(['window null'])
  await show(createElement(Part, { open: 'print' }))
  expect(h.seen).toEqual(['window null', 'window print'])
})

it('one that did not come says so to who asked, and comes when the network is back', async () => {
  let network = false
  const { Part } = laterWindows<Props>(async () => (network ? Windows : Promise.reject(new TypeError('Failed to fetch dynamically imported module'))), ({ open }) => open !== null)
  await show(createElement(Part, { open: 'print' }))
  expect(h.seen.at(-1)).toBe('did not come')
  network = true
  await act(async () => [...h.heard.get('online')!].forEach((tell) => tell()))
  expect(h.seen.at(-1)).toBe('window print')
})

it('one that was sent away closes on its page, and never opens later by itself: only when it is asked for again', async () => {
  let network = false
  const closed: (string | null)[] = []
  const { Part, bring } = laterWindows<Props>(async () => (network ? Windows : Promise.reject(new TypeError('Failed to fetch dynamically imported module'))), ({ open }) => open, ({ open }) => void closed.push(open))
  await show(createElement(Part, { open: 'print' }))
  await act(async () => h.away!())
  expect(closed).toEqual(['print'])
  h.seen.length = 0
  network = true
  await act(async () => [...(h.heard.get('online') ?? [])].forEach((tell) => tell()))
  await act(async () => void (await bring()))
  // A page that keeps what it asked for: still nothing.
  expect(h.seen).toEqual([])
  await show(createElement(Part, { open: null }))
  await show(createElement(Part, { open: 'print' }))
  expect(h.seen).toEqual(['window null', 'window print'])
})

it('a window that waits for its words once it is here holds up itself only: a sign, and the page around it stays', async () => {
  let words: string | null = null
  let came = () => {}
  const wait = new Promise<void>((done) => (came = done))
  const Reads: typeof Windows = (props) => {
    if (words === null) throw wait
    return Windows(props)
  }
  const PageAway = () => (h.seen.push('the page went away'), null)
  const { Part, bring } = laterWindows<Props>(async () => Reads, ({ open }) => open !== null)
  await bring()
  await show(createElement(Suspense, { fallback: createElement(PageAway) }, createElement(Part, { open: 'print' })))
  expect(h.seen).toContain('it comes')
  expect(h.seen).not.toContain('the page went away')
  words = 'here'
  await act(async () => came())
  expect(h.seen.at(-1)).toBe('window print')
})
