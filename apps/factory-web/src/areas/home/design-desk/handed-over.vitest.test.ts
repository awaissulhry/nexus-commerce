import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeskWork } from './work'

/** The design desk's "Look and send…" without a new file, really pressed: what the designer handed over last, never the order's refused picture. */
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
  return { container: () => new Node(1, 'DIV', doc), desk: null as unknown, handedOver: undefined as undefined | { fileIds: string[]; language: 'it' | 'en' }, lost: false, looks: [] as { fileIds: readonly string[]; saidNoAt?: string | null }[] }
})

const undo = { doneWithUndo: () => undefined }
vi.mock('../../../lib/undo/use-undo', () => ({ useUndo: () => undo }))
vi.mock('../../../record-panels/approvals/api', () => ({
  askApproval: async () => ({}),
  readRecordRequests: async () => {
    if (h.lost) throw new Error('no line')
    return { requests: [{ kind: 'ARTWORK', status: 'REFUSED', createdAt: '2027-03-01T08:00:00.000Z', pictureBefore: false, answer: { at: '2027-03-02T08:00:00.000Z' } }], ...(h.handedOver ? { handedOver: h.handedOver } : {}) }
  },
}))

type Desk = ReturnType<(typeof import('./use-desk-send'))['useDeskSend']>
const desk = () => h.desk as Desk
const card = { key: 'k1', id: 'o1', kind: 'ORDER', toOffice: false, language: 'it', send: { pictureFileId: 'drawing-1', language: 'it' } } as unknown as DeskWork
const api = {} as never
let root: Root | null = null
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  for (let turn = 0; turn < 3; turn += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
beforeEach(async () => {
  Object.assign(h, { desk: null, handedOver: undefined, lost: false, looks: [] })
  const { useDeskSend } = await import('./use-desk-send')
  const Page = () => {
    h.desk = useDeskSend({ api, words: {} as never, bodyOf: async () => ({}) as never, onLook: (_card, design) => void h.looks.push(design), noDesign: 'no design yet', refused: () => ({ words: 'not read', reread: false }), reload: () => undefined })
    return null
  }
  root = createRoot(h.container() as unknown as Element)
  await settle(() => root!.render(createElement(Page)))
})
afterEach(async () => void (await act(async () => root?.unmount())))

describe('the desk of the office', () => {
  it('after a no, with a new drawing: the new one, all its files', async () => {
    h.handedOver = { fileIds: ['drawing-2', 'jacket-2'], language: 'it' }
    await settle(() => void desk().send(card))
    expect(h.looks).toEqual([{ fileIds: ['drawing-2', 'jacket-2'], language: 'it' }])
  })
  it('no new one: the order’s picture, and the look can say when the customer said no to it', async () => {
    await settle(() => void desk().send(card))
    expect(h.looks).toMatchObject([{ fileIds: ['drawing-1'], saidNoAt: '2027-03-02T08:00:00.000Z' }])
  })
  it('it could not be read, or there is none: nothing opens, and the card says why', async () => {
    h.lost = true
    await settle(() => void desk().send(card))
    expect(desk().drafts.k1).toMatchObject({ busy: false, problem: 'not read' })
    h.lost = false
    await settle(() => void desk().send({ ...card, send: null } as DeskWork))
    expect(desk().drafts.k1).toMatchObject({ problem: 'no design yet' })
    expect(h.looks).toEqual([])
  })
})
