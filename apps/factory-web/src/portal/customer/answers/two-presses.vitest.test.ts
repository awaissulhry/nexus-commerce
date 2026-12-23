import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ask } from './model'
import type { Answers } from './use-answers'
import type { AnswerWindowProps } from './view/AnswerWindow'

/**
 * The window of the customer's answers in React's client renderer (a bare "DOM"; the window is a probe that keeps what it is handed): "Yes" is
 * pressed twice, quickly. The second press must never be a yes to another picture.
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
  return { container: () => new Node(1, 'DIV', doc), window: null as unknown, answers: null as unknown, sent: [] as string[][] }
})

const same = { api: {}, frame: { me: { user: { displayName: 'Made-up Buyer' }, permissions: [], preview: null } }, toast: { toast: () => undefined }, undo: { doneWithUndo: () => undefined } }
vi.mock('../../shell/frame', () => ({ usePortalApi: () => same.api, usePortalFrame: () => same.frame }))
vi.mock('@nexus/ui/components', () => ({ useToast: () => same.toast }))
vi.mock('@nexus/ui/primitives', () => ({ Button: () => null }))
vi.mock('../../../lib/undo/use-undo', () => ({ useUndo: () => same.undo }))
vi.mock('./words', () => ({ useAnswerWords: () => ({ t: (key: string) => key }) }))
vi.mock('./AskFacts', () => ({ AskFacts: () => null }))
vi.mock('../home/api', () => ({ fetchApproval: async () => ({}) }))
vi.mock('./use-files', () => ({ useAskFiles: () => ({ of: () => null, want: () => undefined }), sightOf: () => () => 'seen' }))
vi.mock('./view/AnswerWindow', () => ({
  AnswerWindow: (props: AnswerWindowProps) => {
    h.window = props
    return null
  },
}))
vi.mock('./send', () => ({
  sendOnce: async (_api: unknown, answers: readonly { requestId: string }[]) => {
    h.sent.push(answers.map((answer) => answer.requestId))
    return { state: 'went', holds: answers.map((answer) => ({ holdId: `h-${answer.requestId}`, requestId: answer.requestId })), failed: 0, why: null, seconds: 10 }
  },
}))

const file = (id: string, contentType: string) => ({ id, originalName: `${id}.x`, contentType })
const asks = [
  { id: 'suit', files: [file('f1', 'image/png')] },
  { id: 'jacket', files: [file('f2', 'application/pdf')] },
  { id: 'gloves', files: [file('f3', 'image/png')] },
].map((one) => ({ version: 1, kind: 'ARTWORK', name: one.id, about: '#1', question: '', order: null, ...one }) as unknown as Ask)

const shown = () => h.window as AnswerWindowProps | null
let root: Root | null = null
const settle = async (work?: () => void) => {
  await act(async () => work?.())
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
}
beforeEach(async () => {
  vi.useFakeTimers()
  Object.assign(h, { window: null, sent: [] })
  const { useAnswers } = await import('./use-answers')
  const Page = () => {
    h.window = null
    const answers = useAnswers({ held: null, onChanged: () => undefined })
    h.answers = answers
    return answers.window as never
  }
  root = createRoot(h.container() as unknown as Element)
  await settle(() => root!.render(createElement(Page)))
})
afterEach(async () => {
  await act(async () => root?.unmount())
  vi.useRealTimers()
})
const open = (pressed?: string) => settle(() => (h.answers as Answers).open(asks, pressed))

describe('"Yes", pressed twice', () => {
  for (const pressed of ['jacket', 'suit']) {
    it(`the ${pressed} was pressed on Home: one yes, for it; the window closes and the others stay on the page`, async () => {
      await open(pressed)
      expect(shown()!.asks.map((ask) => ask.id)).toEqual([pressed])
      expect(shown()!.left).toBe(0)
      const { onSend } = shown()!
      await settle(() => {
        onSend()
        onSend()
      })
      expect(h.sent).toEqual([[pressed]])
      expect(shown()).toBeNull()
    })
  }

  it('"Look at all": the next one rests a moment, so the second press is no yes to it; then it is asked as always, and the keyboard goes back to the button', async () => {
    const button = { name: 'Look at all' }
    Object.assign(document, { activeElement: button })
    await open()
    Object.assign(document, { activeElement: null })
    expect(shown()!.asks.map((ask) => ask.id)).toEqual(['suit', 'gloves'])
    await settle(() => shown()!.onSend())
    expect(shown()!.asks.map((ask) => ask.id)).toEqual(['jacket'])
    expect(shown()!.held).toBe('window.next')
    await settle(() => shown()!.onSend())
    expect(h.sent).toEqual([['suit', 'gloves']])
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)))
    expect(shown()!.held).toBeNull()
    const back = shown()!.returnFocusTo!
    await settle(() => shown()!.onSend())
    expect(h.sent).toEqual([['suit', 'gloves'], ['jacket']])
    expect(back()).toBe(button)
    expect(shown()).toBeNull()
  })
})
