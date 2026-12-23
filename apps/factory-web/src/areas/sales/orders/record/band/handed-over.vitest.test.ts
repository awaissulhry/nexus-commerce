import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * "Look and send…" of a CONFIRMED order, the page's hook in React's client renderer (a bare "DOM"), its button really pressed: the customer refused the
 * first drawing, which is still the order's picture, and the designer handed over the second one.
 */
const h = vi.hoisted(() => {
  class Node {
    childNodes: Node[] = []
    parentNode: Node | null = null
    textContent = ''
    namespaceURI = 'http://www.w3.org/1999/xhtml'
    constructor(readonly nodeType: number, readonly nodeName: string, readonly ownerDocument: unknown) {}
    get tagName() {
      return this.nodeName
    }
    get firstChild() {
      return this.childNodes[0] ?? null
    }
    appendChild(child: Node) {
      this.childNodes.push(child)
      child.parentNode = this
      return child
    }
    insertBefore(child: Node) {
      return this.appendChild(child)
    }
    removeChild(child: Node) {
      this.childNodes = this.childNodes.filter((node) => node !== child)
      return child
    }
    addEventListener() {}
    removeEventListener() {}
  }
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, body: null as Node | null, defaultView: null as unknown, cookie: '', visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
  doc.body = new Node(1, 'BODY', doc)
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return { container: () => new Node(1, 'DIV', doc), design: null as unknown, flow: null as unknown, handedOver: undefined as undefined | { fileIds: string[]; language: 'it' | 'en' }, lost: false, sent: [] as { fileIds: string[]; override?: unknown }[] }
})

const REFUSED = { kind: 'ARTWORK', status: 'REFUSED', createdAt: '2027-03-01T08:00:00.000Z', id: 'a1', pictureBefore: false, answer: { at: '2027-03-02T08:00:00.000Z', typedName: 'Seed Buyer', words: 'orange' } }
const toast = { toast: () => undefined }
const words = (key: string) => key
vi.mock('@nexus/ui/components', async (actual) => ({ ...(await actual<object>()), useToast: () => toast }))
vi.mock('../../../../../record-panels/approvals/api', async (actual) => ({
  ...(await actual<object>()),
  readRecordRequests: async () => {
    if (h.lost) throw new Error('no line')
    return { requests: [REFUSED], ...(h.handedOver ? { handedOver: h.handedOver } : {}) }
  },
  askApproval: async (_api: unknown, body: { fileIds: string[] }) => {
    h.sent.push(body)
    return { request: { id: 'a2' }, url: null }
  },
}))
vi.mock('../revised-order-ask', () => ({ askRecipientOf: async () => null }))
vi.mock('../flow-words', () => ({ bringDesignWords: async () => undefined, designQuestion: () => 'Seed?', useFlowWords: () => words }))
vi.mock('../../../../../lib/live/use-live', () => ({ useLive: () => undefined }))

// Every other read of the page never answers: only the design is asked about here.
const silent = new Promise<never>(() => undefined)
const api = new Proxy({}, { get: () => () => silent }) as never
const permissions = ['orders.view', 'orders.manage', 'partners.approvals.view', 'partners.approvals.ask']
const order = { id: 'o1', number: 'SEED-SO-1', status: 'CONFIRMED', version: 1, language: 'it', pictureFileId: 'drawing-1', companyId: 'c1', partyId: 'p1', chain: { printedAt: null, portalOrder: null }, lines: [{ takenOut: false, artwork: [{ fileId: 'line-1' }] }] }

type Flow = ReturnType<(typeof import('./use-order-flow'))['useOrderFlow']>
const flow = () => h.flow as Flow
let root: Root | null = null
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 5; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
const page = async (over: object = {}) => {
  const { useOrderFlow } = await import('./use-order-flow')
  const now = { ...order, ...over } as never
  const nothing = () => undefined
  const Page = () => {
    h.flow = useOrderFlow({ api, order: now, permissions, files: null, onReload: nothing, onFilesChanged: nothing } as never)
    return null
  }
  root = createRoot(h.container() as unknown as Element)
  await settle(() => root!.render(createElement(Page)))
}
beforeEach(() => void Object.assign(h, { flow: null, handedOver: undefined, lost: false, sent: [] }))
afterEach(async () => void (await act(async () => root?.unmount())))

describe('the confirmed order: "Look and send…" is pressed', () => {
  it('the drawing the designer handed over is looked at and sent, never the refused one', async () => {
    h.handedOver = { fileIds: ['drawing-2', 'jacket-2'], language: 'en' }
    await page()
    await settle(() => flow().actions.onSendDesign!())
    expect(flow().designLook).toMatchObject({ open: true, fileId: 'drawing-2', others: ['jacket-2'], saidNoAt: null })
    await settle(() => flow().designLook.onSend())
    expect(h.sent.map((body) => body.fileIds)).toEqual([['drawing-2', 'jacket-2']])
  })

  it('nothing handed over: the order’s designs with those of its lines, and the look says when the customer said no to them', async () => {
    await page()
    await settle(() => flow().actions.onSendDesign!())
    expect(flow().designLook).toMatchObject({ open: true, fileId: 'drawing-1', others: ['line-1'], saidNoAt: '2027-03-02T08:00:00.000Z' })
  })

  it('no picture yet and a drawing waits: the button is no dead end; it could not be read: nothing is shown', async () => {
    h.handedOver = { fileIds: ['drawing-1'], language: 'it' }
    await page({ pictureFileId: null, lines: [] })
    expect(flow().model!.design.held).toBeNull()
    h.lost = true
    await settle(() => flow().actions.onSendDesign!())
    expect(flow().designLook.open).toBe(false)
    expect(flow().model!.design.problem).toBe('design.failed')
  })
})
