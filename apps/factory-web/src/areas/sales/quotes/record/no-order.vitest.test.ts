import { act, createElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { useNoOrder, type NoOrder } from './NoOrder'

/**
 * The customer said yes, and wants no order any more: said beside "Make the order now", with a note, and Today is rid of it. The live hook in
 * React's client renderer (a bare "DOM"; the window's frame is a probe that keeps what it is handed). Made-up quote and words only.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }), frame: null as unknown, now: null as unknown }
})
vi.mock('../../../../lib/window-shell/view/WindowShell', () => ({ WindowShell: (props: unknown) => ((h.frame = props), null) }))

const OPEN = { condition: 'c-1', version: 0, verbs: ['RESOLVE'], resolved: null }
const AWAY = { condition: 'c-1', version: 1, verbs: [], resolved: { by: 'Sam Sales', at: '2026-12-24T09:12:00.000Z', note: 'Made-up: they rang' } }
let server: { row: unknown; asked: string[]; posted: { path: string; body: unknown }[]; fails: boolean }
const api = {
  get: async (path: string) => (server.asked.push(path), server.row),
  post: async (path: string, { body }: { body: unknown }) => {
    server.posted.push({ path, body })
    if (server.fails) throw new Error('Made-up: the line went')
    server.row = AWAY
    return { resolved: true }
  },
} as unknown as ApiClient
const now = () => h.now as NoOrder
type Frame = { readonly open: boolean; readonly act: { readonly held: string | null; readonly onAct: () => void }; readonly children: ReactNode }
const frame = () => h.frame as Frame
const noteField = () => {
  const field = (frame().children as ReactNode[]).flat().find((child) => (child as ReactElement<{ children?: ReactElement }> | null)?.props?.children && typeof (child as ReactElement<{ children: unknown }>).props.children === 'object') as ReactElement<{ children: ReactElement<{ onChange: (event: unknown) => void }> }>
  return field.props.children.props
}
let root: Root | null = null
const done = vi.fn()
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 3; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
const draw = async (waits: string | null) => {
  const Page = () => {
    const noOrder = useNoOrder(api, 'q-1', waits, done)
    h.now = noOrder
    return noOrder.window as ReactElement | null
  }
  root = createRoot(h.container() as unknown as Element)
  await settle(() => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', 'sales', 'window-shell']) }, createElement(Page))))
}
beforeEach(() => {
  server = { row: OPEN, asked: [], posted: [], fails: false }
  done.mockClear()
})
afterEach(async () => void (await act(async () => root?.unmount())))

describe('no order comes of a yes', () => {
  it('nothing is asked and nothing offered when no order waits, or not for this reader', async () => {
    await draw(null)
    expect([server.asked, now()]).toEqual([[], { said: null, button: null, window: null }])
  })

  it('a note is needed; sent, the page says who, when and why, and offers it no second time', async () => {
    await draw('PO_NUMBER_REQUIRED')
    expect(server.asked).toEqual(['/home/today/rows/QUOTE_ORDER_WAITS%3Aq-1'])
    expect(now().said).toBeNull()
    await settle(() => (now().button as ReactElement<{ onClick: () => void }>).props.onClick())
    expect([frame().open, frame().act.held]).toEqual([true, 'Write what happened first.'])
    await settle(() => noteField().onChange({ target: { value: '  Made-up: they rang ' } }))
    expect(frame().act.held).toBeNull()
    await settle(() => frame().act.onAct())
    expect(server.posted).toEqual([{ path: '/home/today/rows/QUOTE_ORDER_WAITS%3Aq-1/resolve', body: { condition: 'c-1', version: 0, note: 'Made-up: they rang' } }])
    expect(done).toHaveBeenCalledTimes(1)
    expect(now().said).toMatch(/^No order comes of it: “Made-up: they rang” \(Sam Sales, .+\)\. It can still be made here\.$/)
    expect([now().button, frame().open]).toEqual([null, false])
  })

  it('the line goes: the window and the note stay, and it says so', async () => {
    server.fails = true
    await draw('PO_NUMBER_REQUIRED')
    await settle(() => (now().button as ReactElement<{ onClick: () => void }>).props.onClick())
    await settle(() => noteField().onChange({ target: { value: 'Made-up: they rang' } }))
    await settle(() => frame().act.onAct())
    expect([frame().open, now().said, done.mock.calls.length]).toEqual([true, null, 0])
    expect(JSON.stringify(noteField())).toContain('Made-up: they rang')
  })
})
