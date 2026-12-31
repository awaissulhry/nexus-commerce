import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement, Fragment, Suspense, useEffect, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A part whose program comes later, over a bad line: the page around it stays, and it comes in the end. */
const h = vi.hoisted(() => {
  const heard = new Map<string, Set<() => void>>()
  const told: string[] = []
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = {
    document: doc,
    HTMLIFrameElement: class {},
    addEventListener: (type: string, listener: () => void) => void heard.set(type, (heard.get(type) ?? new Set()).add(listener)),
    dispatchEvent: ({ type }: Event) => void told.push(type),
    removeEventListener: (type: string, listener: () => void) => void heard.get(type)?.delete(listener),
  }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { heard, told, again: null as null | (() => void), container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {}, insertBefore() {} }) }
})
vi.mock('../i18n/provider', () => ({ useT: () => (key: string) => key }))
vi.mock('@nexus/ui/primitives', () => ({ Button: () => null }))
vi.mock('@nexus/ui/components', () => ({
  Banner: ({ action }: { action: { props: { onClick: () => void } } }) => {
    h.again = action.props.onClick
    return null
  },
}))
const { laterPart, SaysMissed } = await import('./later-part')
const { twice } = await import('./twice')

let network = false
let asked = 0
const shown: string[] = []
const Table: ComponentType<{ name: string }> = ({ name }) => (useEffect(() => void shown.push(`table ${name}`), [name]), null)
const load = async () => {
  asked++
  if (!network) throw new TypeError('Failed to fetch dynamically imported module')
  return Table
}
const Grey = () => (useEffect(() => void shown.push('grey'), []), null)
let pages = 0
let root: Root | null = null
/** The page around the part: drawn once, whatever happens to the part. */
function Page({ part, name }: { readonly part: ComponentType<{ name: string }>; readonly name: string }) {
  useEffect(() => void pages++, [])
  return createElement(Fragment, null, createElement(part, { name }))
}
const show = (part: ComponentType<{ name: string }>, name = 'one') => act(async () => root!.render(createElement(Page, { part, name })))

describe('a part whose program comes later', () => {
  beforeEach(() => {
    network = true
    asked = pages = 0
    shown.length = 0
    h.again = null
    root = createRoot(h.container() as unknown as Element)
  })
  afterEach(async () => {
    await act(async () => root?.unmount())
    h.heard.clear()
  })

  it('shows what waits, then itself; one that was brought ahead stands at once', async () => {
    const first = laterPart(load, () => createElement(Grey))
    await show(first.Part)
    expect(shown).toEqual(['grey', 'table one'])
    shown.length = 0
    const ahead = laterPart(load, () => createElement(Grey))
    await ahead.bring()
    await show(ahead.Part, 'two')
    expect(shown).toEqual(['table two'])
  })
  it('one that waits for its words once it is here holds up itself only: the page around it stays', async () => {
    let words: string | null = null
    let came = () => {}
    const wait = new Promise<void>((done) => (came = done))
    const Reads: typeof Table = (props) => {
      if (words === null) throw wait
      return createElement(Table, props)
    }
    const PageAway = () => (useEffect(() => void shown.push('the page went away'), []), null)
    const { Part } = laterPart(async () => Reads, () => createElement(Grey))
    await act(async () => root!.render(createElement(Suspense, { fallback: createElement(PageAway) }, createElement(Page, { part: Part, name: 'one' }))))
    expect(shown).toEqual(['grey', 'grey'])
    words = 'here'
    await act(async () => came())
    expect(shown).toEqual(['grey', 'grey', 'table one'])
    expect(pages).toBe(1)
  })
  it('one that did not come says so and comes at a press; the page around it never goes away', async () => {
    network = false
    const { Part } = laterPart(load, () => createElement(Grey))
    await show(Part)
    expect(shown).toEqual(['grey'])
    // After a new version the file is gone: the page is told, and says that there is a new one (NewVersion.tsx).
    expect(h.told).toContain('fw:part-gone')
    await act(async () => h.again!())
    expect(asked).toBe(2)
    network = true
    await act(async () => h.again!())
    expect(shown.at(-1)).toBe('table one')
    expect(pages).toBe(1)
  })
  it('one with a frame of its own says it in there: the frame stands from the first moment and stays', async () => {
    network = false
    const frames: string[] = []
    const Frame = ({ children }: { readonly children?: unknown }) => (frames.push(children === null ? 'empty' : (children as { type: { name: string } }).type.name), (children as never) ?? null)
    const { Part } = laterPart(load, () => createElement(Grey), { place: ({ name }, inside) => (expect(name).toBe('one'), createElement(Frame, null, inside)) })
    await show(Part)
    expect([frames[0], frames.at(-1)]).toEqual(['Grey', 'DidNotCome'])
    network = true
    await act(async () => h.again!())
    expect(shown.at(-1)).toBe('table one')
  })
  it('one that nobody sees tells who put it there, and takes it back when it is here', async () => {
    network = false
    const heard: ({ readonly again: () => void } | null)[] = []
    const says = (missed: { readonly again: () => void } | null) => void heard.push(missed)
    const { Part } = laterPart(load, () => createElement(Grey))
    await act(async () => root!.render(createElement(SaysMissed.Provider, { value: says }, createElement(Part, { name: 'one' }))))
    expect([heard.length, h.again]).toEqual([1, null])
    network = true
    await act(async () => heard[0]!.again())
    expect([heard.at(-1), shown.at(-1)]).toEqual([null, 'table one'])
  })
  it('… and by itself when the network is back', async () => {
    network = false
    await show(laterPart(load, () => createElement(Grey)).Part)
    network = true
    await act(async () => h.heard.get('online')?.forEach((listener) => listener()))
    expect(shown.at(-1)).toBe('table one')
    expect(h.heard.get('online')?.size ?? 0).toBe(0)
  })
  it('twice: a program that comes at the second question is not missing', async () => {
    vi.useFakeTimers()
    network = false
    const page = twice(load)()
    await vi.advanceTimersByTimeAsync(500)
    network = true
    await vi.advanceTimersByTimeAsync(600)
    expect(await page).toBe(Table)
    expect(asked).toBe(2)
    vi.useRealTimers()
  })
})

it('no part of the app comes by React’s `lazy`: one file that does not come would take the whole page along', () => {
  const src = join(import.meta.dirname, '../..')
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path) && !/\.test\.ts$/.test(path))
  expect(files.filter((path) => /import \{[^}]*\blazy\b[^}]*\} from 'react'|\bReact\.lazy\(/.test(readFileSync(join(src, path), 'utf8')))).toEqual([])
})
