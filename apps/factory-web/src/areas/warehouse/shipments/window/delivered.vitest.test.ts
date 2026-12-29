import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../../lib/api/errors'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'

/**
 * "Mark delivered" with one press from a list: it says which shipment, with Undo for who may take a delivery back; where the server asks why (the carrier's
 * labels track the goods), the window that asks it opens. The window runs in React's client renderer (a bare "DOM"); the server, the messages and
 * what is drawn are probes. Made-up goods only.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    rights: [] as string[],
    typed: [] as unknown[],
    refuse: null as unknown,
    undone: [] as unknown[],
    said: [] as string[],
    bar: null as null | { message: string; undone: string; undo: (key: string) => Promise<unknown>; onAnswer: () => void },
    asks: null as null | { open: string; shipmentId: string; version: number; onChanged: () => void; onClose: () => void },
    drawn: 0,
    closed: 0,
    changed: 0,
    own: 0,
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }),
  }
})
const SHIPMENT = { id: 'shipment-7', number: 'SH-0007', status: 'SHIPPED', version: 3, companyId: 'c1', siteId: 'site-1', garments: 2, transportBy: 'CARRIER', salesOrderId: 'order-1', salesOrder: { id: 'order-1', number: 'SEED-SO-0101' }, party: { id: 'volta', legalName: 'Volta Riders' }, parcels: [], lines: [], shippedAt: '2026-12-20T10:00:00.000Z', deliveredAt: null }
/** Everything beside the shipment itself could not be read: the press needs none of it. */
const api = { get: async () => Promise.reject(new Error('not read')) }
vi.mock('../../../../lib/session/context', () => ({ useOfficeApi: () => api, useOfficeSession: () => ({ company: { id: 'c1', code: 'SCA' }, permissions: h.rights }) }))
vi.mock('../../../../lib/undo/use-undo', () => ({ useUndo: () => ({ doneWithUndo: (ask: never) => ((h.bar = ask), { end() {} }) }) }))
vi.mock('../../../../record-panels/i18n', () => ({ WithMessages: ({ children }: { children: ReactNode }) => children }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: (words: string) => h.said.push(words) }) }))
vi.mock('../hooks', () => ({ useLive: () => undefined }))
vi.mock('../../leaving/use-door', () => ({ useDoor: () => ({ window: null }) }))
vi.mock('../holds/use-credit-yes', () => ({ useCreditYes: () => ({ state: {}, actions: {}, windows: null }) }))
vi.mock('../api', async (original) => ({ ...(await original<object>()), getShipment: async () => SHIPMENT, undoDelivered: async (...call: unknown[]) => void h.undone.push(call.slice(1)) }))
vi.mock('../booking/api', async (original) => ({
  ...(await original<object>()),
  typeStatus: async (_api: unknown, id: string, body: unknown) => {
    h.typed.push([id, body])
    if (h.refuse) throw h.refuse
  },
}))
vi.mock('./view/ShipmentWindowView', () => ({ ShipmentWindowView: () => ((h.drawn += 1), null) }))
vi.mock('../../../sales/orders/record/shipments/ShipmentTransportDoor', () => ({ ShipmentTransportDoor: (props: never) => ((h.asks = props), null) }))
const { SHIPMENT_WINDOW_NS, ShipmentWindow } = await import('./ShipmentWindow')

const NO_REASON = new ApiError('invalid', 400, 'validation', 'Refused in English.', null, [{ path: 'body/reason', message: 'Say why.' }])

describe('Mark delivered with one press', () => {
  let root: Root | null = null
  const press = async (more: { readonly onMarkDelivered?: () => void } = {}) => {
    root = createRoot(h.container() as never)
    const window = createElement(ShipmentWindow, { open: true, shipmentId: SHIPMENT.id, deliverAtOnce: true, onClose: () => void (h.closed += 1), onChanged: () => void (h.changed += 1), ...more })
    await act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...SHIPMENT_WINDOW_NS]) }, window)))
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))))
  }
  beforeEach(() => Object.assign(h, { rights: ['shipping.view', 'shipping.manage', 'shipping.delivery.undo'], typed: [], refuse: null, undone: [], said: [], bar: null, asks: null, drawn: 0, closed: 0, changed: 0, own: 0 }))
  afterEach(async () => {
    await act(async () => root?.unmount())
  })

  it('says which one, and Undo takes it back with one press', async () => {
    await press()
    expect(h.typed).toEqual([['shipment-7', { version: 3, status: 'DELIVERED' }]])
    expect([h.bar?.message, h.closed, h.changed, h.drawn]).toEqual(['SH-0007 is delivered.', 1, 1, 0])
    await h.bar!.undo('key-1')
    expect(h.undone).toEqual([['shipment-7', null, { reason: 'Undone right after the press', codes: ['DELIVERY_UNDO'] }, 'key-1']])
  })

  it('who may not take a delivery back reads the words alone', async () => {
    h.rights = ['shipping.view', 'shipping.manage']
    await press()
    expect([h.bar, h.said]).toEqual([null, ['SH-0007 is delivered.']])
  })

  it('the carrier\'s labels track the goods: the window that asks why opens, never a refusal with no field', async () => {
    h.refuse = NO_REASON
    await press()
    expect([h.asks?.open, h.asks?.shipmentId, h.asks?.version, h.closed, h.drawn]).toEqual(['delivered', 'shipment-7', 3, 0, 0])
    // Said and saved there: the same words, with Undo.
    act(() => h.asks!.onChanged())
    expect([h.bar?.message, h.changed]).toEqual(['SH-0007 is delivered.', 1])
    act(() => h.asks!.onClose())
    expect(h.closed).toBe(1)
  })

  it('a page with its own window for that gets it, and only one is opened', async () => {
    h.refuse = NO_REASON
    await press({ onMarkDelivered: () => void (h.own += 1) })
    expect([h.own, h.closed, h.asks]).toEqual([1, 1, null])
  })
})
