import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { PackFacts } from './api'
import { facts, PACKAGE } from './fixtures'
import { PACK_NS } from './model'
import type { PackWindowActions, PackWindowModel } from './view/PackWindowView'

/**
 * "Pack…" is read again while it is open: the yes to the credit comes from somebody else, or the line was cut. What is typed meanwhile stays. The window
 * runs in React's client renderer (a bare "DOM"); the server and what is drawn are probes. Made-up goods only.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    reads: [] as ((answer: unknown) => void)[],
    fails: [] as ((why: unknown) => void)[],
    drawn: null as unknown,
    live: null as null | { change: (change: { type: string; fields: Record<string, unknown> }) => void; back: () => void },
    done: 0,
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }),
  }
})
const session = { company: { id: 'c1', code: 'SCA' }, permissions: ['shipping.view', 'shipping.pack'] }
const api = {}
vi.mock('../../../lib/session/context', () => ({ useOfficeApi: () => api, useOfficeSession: () => session }))
vi.mock('../../../lib/undo/use-undo', () => ({ useUndo: () => ({ doneWithUndo: () => ({ end() {} }) }) }))
vi.mock('../../../record-panels/i18n', () => ({ WithMessages: ({ children }: { children: ReactNode }) => children }))
vi.mock('@nexus/ui/components', async (original) => ({ ...(await original<object>()), useToast: () => ({ toast: () => undefined }) }))
vi.mock('../shipments/hooks', () => ({ useLive: (change: never, back: never) => void (h.live = { change, back }) }))
vi.mock('../shipments/holds/use-holds', () => ({ useShipmentHolds: () => ({ holds: null, actions: {}, model: {} }) }))
vi.mock('../shipments/holds/use-credit-yes', () => ({ useCreditYes: () => ({ state: {}, actions: {}, windows: null }) }))
vi.mock('../papers-needed/use-ask', () => ({ useAskForPaper: () => ({ busy: false, ask: () => undefined }) }))
vi.mock('../leaving/use-door', () => ({ useDoor: () => ({ window: null }) }))
vi.mock('../leaving/use-note-late', () => ({ useNoteLate: () => () => undefined }))
vi.mock('./api', async (original) => ({ ...(await original<object>()), readPack: () => new Promise((resolve, reject) => void (h.reads.push(resolve), h.fails.push(reject))), openBox: async () => undefined, leaveBox: async () => undefined }))
vi.mock('./view/PackWindowView', () => ({ PackWindowView: (props: unknown) => ((h.drawn = props), null) }))
const { PackWindow } = await import('./PackWindow')

describe('read again while somebody types', () => {
  let root: Root | null = null
  const shown = () => h.drawn as { model: PackWindowModel; actions: PackWindowActions }
  const weight = () => shown().model.draft!.boxes[0]!.weight
  const type = (text: string) => act(async () => shown().actions.onDraft({ ...shown().model.draft!, boxes: shown().model.draft!.boxes.map((box, index) => (index === 0 ? { ...box, weight: text } : box)) }))
  const answer = (next: PackFacts) => act(async () => h.reads.shift()!(next))
  beforeEach(async () => {
    h.reads = []
    h.fails = []
    h.done = 0
    root = createRoot(h.container() as never)
    await act(async () => root!.render(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [PACK_NS]) }, createElement(PackWindow, { target: PACKAGE, onClose: () => undefined, onDone: () => void (h.done += 1) }))))
    await answer(facts({ hold: 'CREDIT' }))
  })
  afterEach(async () => {
    await act(async () => root?.unmount())
  })

  it('the yes comes from somebody else: the hold goes, and the weight typed while it was read stays', async () => {
    await type('1')
    await act(async () => h.live!.change({ type: 'shipment.hold_released', fields: { shipmentId: 'shipment-3' } }))
    await type('12.5')
    await answer(facts({ hold: null }))
    expect([shown().model.facts!.hold, weight()]).toEqual([null, '12.5'])
    // The list behind it hears it by itself: nothing chosen there is lost.
    expect(h.done).toBe(0)
  })

  it('a reading that nobody pressed for fails quietly: what stands there stays, and nothing red', async () => {
    await type('4')
    await act(async () => h.live!.back())
    await act(async () => h.fails.at(-1)!(new Error('the line is still cut')))
    expect([shown().model.readFailed, shown().model.problem, weight()]).toEqual([false, null, '4'])
  })

  it('and it is tried again by itself, until it answers; never after the window is closed', async () => {
    vi.useFakeTimers()
    try {
      await act(async () => h.live!.change({ type: 'shipment.hold_released', fields: { shipmentId: 'shipment-3' } }))
      await act(async () => h.fails.at(-1)!(new Error('no answer')))
      h.reads = []
      await act(async () => void (await vi.advanceTimersByTimeAsync(4_900)))
      expect(h.reads).toHaveLength(0)
      await act(async () => void (await vi.advanceTimersByTimeAsync(200)))
      expect(h.reads).toHaveLength(1)
      await type('6')
      await answer(facts({ hold: null }))
      expect([shown().model.facts!.hold, weight()]).toEqual([null, '6'])
      await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)))
      expect(h.reads).toHaveLength(0)
      await act(async () => h.live!.back())
      await act(async () => h.fails.at(-1)!(new Error('no answer')))
      h.reads = []
      await act(async () => root!.unmount())
      root = null
      await vi.advanceTimersByTimeAsync(20_000)
      expect(h.reads).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('closed while such a reading is on its way: its late failure asks nothing again', async () => {
    vi.useFakeTimers()
    try {
      await act(async () => h.live!.back())
      await act(async () => root!.unmount())
      root = null
      h.reads = []
      await act(async () => h.fails.at(-1)!(new Error('no answer')))
      await vi.advanceTimersByTimeAsync(20_000)
      expect(h.reads).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a no is no missing answer: it is said, and not asked again', async () => {
    vi.useFakeTimers()
    try {
      await type('5')
      await act(async () => h.live!.back())
      await act(async () => h.fails.at(-1)!(new ApiError('forbidden', 403, 'forbidden', 'You may not see this shipment.', null, [])))
      expect([shown().model.readFailed, shown().model.problem !== null, weight()]).toEqual([true, true, '5'])
      h.reads = []
      await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)))
      expect(h.reads).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('after the line was cut it is read again; another shipment\'s hold is none of its business', async () => {
    await type('3')
    await act(async () => h.live!.change({ type: 'shipment.hold_released', fields: { shipmentId: 'shipment-4' } }))
    expect(h.reads).toHaveLength(0)
    await act(async () => h.live!.back())
    await answer(facts({ hold: null }))
    expect([shown().model.facts!.hold, weight()]).toEqual([null, '3'])
  })
})
