import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { NEW_FACTS, ORDERS } from './fixtures'
import { PACK_NS } from './model'
import type { PackWindowActions, PackWindowModel } from './view/PackWindowView'

/**
 * "Pack…" for orders that were taken before anybody knew where they go: the window asks it first, once, and every request that needs the address has it.
 * The window runs in React's client renderer (a bare "DOM"); the server and what is drawn are probes. Made-up goods only.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    /** The orders that have no address yet; what was asked of the server; the customer's addresses. */
    follow: new Set<string>(),
    asked: [] as { readonly salesOrderId: string; readonly salesOrderIds?: readonly string[]; readonly shipToAddressId?: string }[],
    party: null as null | (() => Promise<unknown>),
    drawn: null as unknown,
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }),
  }
})
const session = { company: { id: 'c1', code: 'SCA' }, permissions: ['shipping.view', 'shipping.pack'] }
const api = {}
const address = (id: string) => ({ id, kinds: ['SHIP_TO'], status: 'ACTIVE', name: null, line1: `Seed Street ${id}`, postalCode: '20100', city: 'Seedtown', country: 'IT', isDefaultShipTo: false })
const noAddress = () => new ApiError('invalid', 400, 'validation_failed', 'still to follow', null, [{ path: 'body/shipToAddressId', message: 'still to follow' }])
vi.mock('../../../lib/session/context', () => ({ useOfficeApi: () => api, useOfficeSession: () => session }))
vi.mock('../../../lib/undo/use-undo', () => ({ useUndo: () => ({ doneWithUndo: () => ({ end() {} }) }) }))
vi.mock('../../../record-panels/i18n', () => ({ WithMessages: ({ children }: { children: ReactNode }) => children }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: () => undefined }) }))
vi.mock('../shipments/hooks', () => ({ useLive: () => undefined }))
vi.mock('../shipments/holds/use-holds', () => ({ useShipmentHolds: () => ({ holds: null, actions: {}, model: {} }) }))
vi.mock('../shipments/holds/use-credit-yes', () => ({ useCreditYes: () => ({ state: {}, actions: {}, windows: null }) }))
vi.mock('../papers-needed/use-ask', () => ({ useAskForPaper: () => ({ busy: false, ask: () => undefined }) }))
vi.mock('../leaving/use-door', () => ({ useDoor: () => ({ window: null, close: () => undefined, askAll: () => false }) }))
vi.mock('../leaving/use-note-late', () => ({ useNoteLate: () => () => undefined }))
vi.mock('../../parties/_shared/api', async (original) => ({ ...(await original<object>()), getParty: () => h.party!() }))
vi.mock('./api', async (original) => ({
  ...(await original<object>()),
  readNewPack: async (_: unknown, create: (typeof h.asked)[number]) => {
    h.asked.push(create)
    if (create.shipToAddressId === undefined && h.follow.has(create.salesOrderId)) throw noAddress()
    return NEW_FACTS
  },
}))
vi.mock('../shipments/api', async (original) => ({
  ...(await original<object>()),
  createShipment: async (_: unknown, create: (typeof h.asked)[number]) => {
    h.asked.push(create)
    if (create.shipToAddressId === undefined && h.follow.has(create.salesOrderId)) throw noAddress()
    return {}
  },
}))
vi.mock('./view/PackWindowView', () => ({ PackWindowView: (props: unknown) => ((h.drawn = props), null) }))
const { PackWindow } = await import('./PackWindow')

describe('orders that nobody said where they go', () => {
  let root: Root | null = null
  const shown = () => h.drawn as { model: PackWindowModel; actions: PackWindowActions }
  const [first, second] = ORDERS.orders
  const open = async () => {
    root = createRoot(h.container() as never)
    await act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [PACK_NS]) }, createElement(PackWindow, { target: ORDERS, onClose: () => undefined }))))
  }
  beforeEach(() => {
    h.asked = []
    h.follow = new Set([first!.id])
  })
  afterEach(async () => {
    await act(async () => root?.unmount())
  })

  it('it is asked before anything else; the one that is chosen goes with the reading, and with the shipment', async () => {
    h.party = async () => ({ id: 'volta', country: 'IT', addresses: [address('a'), address('b')] })
    await open()
    expect(shown().model).toMatchObject({ facts: null, readFailed: false, problem: null, where: { failed: null, mayAdd: false, choices: [{ id: 'a' }, { id: 'b' }] } })
    await act(async () => shown().actions.onWhere!('b'))
    expect(shown().model).toMatchObject({ facts: NEW_FACTS, where: null })
    expect(h.asked.at(-1)).toMatchObject({ salesOrderIds: [first!.id, second!.id], shipToAddressId: 'b' })
    await act(async () => shown().actions.onDraftOnly!())
    expect(h.asked.at(-1)).toMatchObject({ salesOrderIds: [first!.id, second!.id], shipToAddressId: 'b' })
  })

  it('there is one address only: nothing is asked; one by one, the order that has its own address keeps it', async () => {
    h.party = async () => ({ id: 'volta', country: 'IT', addresses: [address('a')] })
    await open()
    expect(shown().model).toMatchObject({ facts: NEW_FACTS, where: null })
    await act(async () => shown().actions.onDraft({ ...shown().model.draft!, way: 'EACH' }))
    h.asked = []
    await act(async () => shown().actions.onDraftOnly!())
    expect(h.asked.map((create) => [create.salesOrderId, create.shipToAddressId])).toEqual([[first!.id, undefined], [first!.id, 'a'], [second!.id, undefined]])
  })

  it('who may not read the addresses reads whom to ask; a line that was cut is tried again in the same place', async () => {
    h.party = async () => Promise.reject(new ApiError('forbidden', 403, 'forbidden', 'no', null, []))
    await open()
    expect(shown().model.where).toMatchObject({ failed: 'NO_RIGHT', choices: null })
    h.party = async () => Promise.reject(new Error('the line is cut'))
    await act(async () => shown().actions.onAgainWhere!())
    expect(shown().model.where).toMatchObject({ failed: 'LOST' })
    h.party = async () => ({ id: 'volta', country: 'IT', addresses: [address('a')] })
    await act(async () => shown().actions.onAgainWhere!())
    expect(shown().model).toMatchObject({ facts: NEW_FACTS, where: null })
  })
})
