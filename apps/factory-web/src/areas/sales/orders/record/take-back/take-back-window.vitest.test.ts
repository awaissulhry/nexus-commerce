import { act, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { messageStands } from './standing'
import { TakeBackWindow } from './TakeBackWindow'

/** The living window: one press takes the cancel back, the page reads again, and "… is cancelled · Undo" goes. (A bare "DOM"; made-up order.) */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { frame: null as unknown, api: {}, takeEndBack: vi.fn(async () => undefined), toast: vi.fn(), container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }) }
})
vi.mock('../../../../../lib/session/context', () => ({ useOfficeApi: () => h.api }))
vi.mock('../../../../../lib/window-shell/view/WindowShell', () => ({ WindowShell: (props: unknown) => ((h.frame = props), null) }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: h.toast }) }))
vi.mock('../../draft/look-api', async (original) => ({
  ...(await original<object>()),
  takeEndBack: h.takeEndBack,
  readTakeBacks: async () => ({ orderId: 'order-1', number: 'SO-1', version: 4, confirm: { paperSent: [], depositAsked: false, teamsStay: false, draftWorkOrders: [] }, asksEnded: 0, acts: [{ kind: 'CANCEL', at: '2026-12-24T10:00:00Z', by: 'Made-up Person', from: null, to: null, told: false, print: null, door: { offered: true, held: null, asksReason: false, stands: [] } }] }),
}))

type Part = ReactElement<{ children?: ReactNode; onClick?: () => void }>
const parts = (node: ReactNode): Part[] => (Array.isArray(node) ? node.flatMap(parts) : isValidElement<{ children?: ReactNode }>(node) ? [node as Part, ...parts(node.props.children)] : [])
let root: Root
beforeEach(() => void (root = createRoot(h.container() as unknown as Element)))
afterEach(() => act(async () => root.unmount()))

it('Take back: the server’s yes, the window goes, the page reads again, the old message ends', async () => {
  const [onClose, onDone, message] = [vi.fn(), vi.fn(), { end: vi.fn() }]
  messageStands('CANCEL', 'order-1', message)
  await act(async () => root.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['order-record-flow', 'undo']) }, createElement(TakeBackWindow, { orderId: 'order-1', number: 'SO-1', onClose, onDone }))))
  const press = parts((h.frame as { children: ReactNode }).children).find((part) => part.props.onClick)!
  await act(async () => press.props.onClick!())
  // A cancel says first what it does: the press in its own step.
  await act(async () => (h.frame as { act: { onAct: () => void } }).act.onAct())
  expect(h.takeEndBack).toHaveBeenCalledTimes(1)
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onDone).toHaveBeenCalledTimes(1)
  expect(message.end).toHaveBeenCalledTimes(1)
  expect(h.toast).toHaveBeenCalledWith(expect.any(String), 'success')
})
