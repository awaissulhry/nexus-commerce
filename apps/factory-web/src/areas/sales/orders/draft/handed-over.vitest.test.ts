import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'

/**
 * "Look and send…" of an order that is not confirmed yet, the page's hook in React's client renderer (a bare "DOM"): the customer refused the first
 * drawing, which is still the order's picture, and the designer handed over the second one. The look shows the second, and only that one goes.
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
  return { container: () => new Node(1, 'DIV', doc), design: null as unknown, handedOver: undefined as undefined | { fileIds: string[]; language: 'it' | 'en' }, lost: false, sent: [] as { fileIds: string[] }[] }
})

const REFUSED = { kind: 'ARTWORK', status: 'REFUSED', createdAt: '2027-03-01T08:00:00.000Z', id: 'a1' }
vi.mock('@nexus/ui/components', () => ({ useToast: () => toast }))
vi.mock('../../../../record-panels/approvals/api', () => ({
  readRecordRequests: async () => {
    if (h.lost) throw new Error('no line')
    return { requests: [REFUSED], ...(h.handedOver ? { handedOver: h.handedOver } : {}) }
  },
  askApproval: async (_api: unknown, body: { fileIds: string[] }) => {
    h.sent.push(body)
    return { request: { id: 'a2' }, url: null }
  },
}))
vi.mock('../../quotes/api', () => ({ getParty: async () => ({ contacts: [] }) }))
vi.mock('../record/flow-words', () => ({ bringDesignWords: async () => undefined, designQuestion: () => 'Seed?', useFlowWords: () => words }))
const toast = { toast: () => undefined }
const words = (key: string) => key
const api = {} as never
const permissions = [ORDERS_MANAGE, 'orders.view', 'partners.approvals.view', 'partners.approvals.ask']

type Hook = ReturnType<(typeof import('./use-request-design'))['useRequestDesign']>
const design = () => h.design as Hook
let root: Root | null = null
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 4; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
const page = async (picture: string | null) => {
  const { useRequestDesign } = await import('./use-request-design')
  const band = { send: picture ? { pictureFileId: picture, language: 'it' } : null, withDesigner: null } as never
  const Page = () => {
    h.design = useRequestDesign({ api, permissions, requestId: 'r1', status: 'SENT', band, partyId: null, words: 'SEED-RQ-1' })
    return null
  }
  root = createRoot(h.container() as unknown as Element)
  await settle(() => root!.render(createElement(Page)))
}
beforeEach(() => void Object.assign(h, { design: null, handedOver: undefined, lost: false, sent: [] }))
afterEach(async () => void (await act(async () => root?.unmount())))

describe('"Look and send…": what the designer handed over goes before the order’s picture', () => {
  it('the second drawing is looked at and sent, never the refused first one', async () => {
    h.handedOver = { fileIds: ['drawing-2'], language: 'en' }
    await page('drawing-1')
    await settle(() => design().model!.send!.onSend())
    expect(design().look).toMatchObject({ open: true, fileId: 'drawing-2', others: [] })
    await settle(() => design().look.onSend())
    expect(h.sent.map((body) => body.fileIds)).toEqual([['drawing-2']])
  })

  it('handed over after the page was opened: read at the press', async () => {
    await page('drawing-1')
    h.handedOver = { fileIds: ['drawing-3', 'jacket-3'], language: 'it' }
    await settle(() => design().model!.send!.onSend())
    expect(design().look).toMatchObject({ open: true, fileId: 'drawing-3', others: ['jacket-3'] })
  })

  it('no picture chosen, a drawing waits: the button is no dead end; with neither it says why', async () => {
    h.handedOver = { fileIds: ['drawing-1'], language: 'it' }
    await page(null)
    expect(design().model!.send!.held).toBeNull()
    await act(async () => root?.unmount())
    h.handedOver = undefined
    await page(null)
    expect(design().model!.send!.held).toBe('design.noPicture')
  })

  it('nothing handed over: the order’s picture, as always', async () => {
    await page('drawing-1')
    await settle(() => design().model!.send!.onSend())
    expect(design().look).toMatchObject({ open: true, fileId: 'drawing-1' })
  })

  it('it could not be read: no other drawing is shown in its place', async () => {
    await page('drawing-1')
    h.lost = true
    await settle(() => design().model!.send!.onSend())
    expect(design().look.open).toBe(false)
    expect(design().model!.problem).toBe('design.failed')
  })
})
