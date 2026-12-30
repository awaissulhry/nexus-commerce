import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

/** The sheet's room follows what stands above it, also when that comes later (use-sheet-room.ts). */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const seen: { node: unknown; measure: () => void }[] = []
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener: () => undefined, removeEventListener: () => undefined }
  doc.defaultView = win
  class Observer {
    constructor(private readonly measure: () => void) {}
    observe = (node: unknown) => void seen.push({ node, measure: this.measure })
    disconnect = () => void (seen.length = 0)
  }
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer })
  return { seen, container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {}, insertBefore() {} }) }
})
const { useSheetRoom } = await import('./use-sheet-room')

it('is measured again when the page grows above the sheet or a notice makes the scroller lower, as the page stands when it is not scrolled', async () => {
  const written: string[] = []
  let top = 196
  const main = { scrollTop: 0, parentElement: null }
  const between = { scrollTop: 0, parentElement: main }
  const page = { scrollTop: 0, parentElement: between, querySelector: () => ({ getBoundingClientRect: () => ({ top }) }), style: { setProperty: (name: string, value: string) => void written.push(`${name} ${value}`) } }
  const root = createRoot(h.container() as unknown as Element)
  await act(async () => root.render(createElement(() => (useSheetRoom({ current: page as unknown as HTMLElement }), null))))
  expect(written).toEqual(['--nds-grid-sheet-dock 196px'])
  expect(new Set(h.seen.map(({ node }) => node))).toEqual(new Set([main, page, between]))
  top = 285
  h.seen.find(({ node }) => node === main)!.measure()
  main.scrollTop = 100
  top = 277
  h.seen.find(({ node }) => node === page)!.measure()
  h.seen.find(({ node }) => node === page)!.measure()
  expect(written.slice(1)).toEqual(['--nds-grid-sheet-dock 285px', '--nds-grid-sheet-dock 377px'])
  await act(async () => root.unmount())
  expect(h.seen).toEqual([])
})
