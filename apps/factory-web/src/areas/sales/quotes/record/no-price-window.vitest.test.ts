import { act, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Banner } from '@nexus/ui/components'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import type { QuoteDetail } from '../api'
import { CAN, GRAINS, PEOPLE, pending, quote as draftQuote } from './fixtures'
import type { QuoteNotice } from './record-model'
import { useQuoteDialog } from './use-quote-dialog'
import { CostWindow } from './view/CostWindow'
import { QuoteDialogs, type QuoteDialogsActions, type QuoteDialogsModel } from './view/Dialogs'

const server = vi.hoisted(() => ({ quote: null as unknown, reads: 0, asked: [] as number[] }))
vi.mock('../api', async (original) => ({
  ...(await original<object>()),
  getQuote: async () => ((server.reads += 1), server.quote),
  askApproval: async (_api: unknown, quote: { version: number }) => {
    server.asked.push(quote.version)
    if (quote.version !== (server.quote as { version: number }).version) throw new ApiError('conflict', 409, 'version_conflict', 'Made-up', 'req-1', [])
    return server.quote
  },
}))

/**
 * A quote with a line that nobody priced goes for approval only with the reason why it is free. The window says so to everybody, also to who reads
 * no prices, before the press, with the way to put it right; and a refusal of any of these windows stands in the window, not behind it.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  return {
    live: false,
    frame: null as unknown,
    dom: () => Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true }),
    noDom: () => void ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].forEach((name) => Reflect.deleteProperty(globalThis, name)),
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, childNodes: [], textContent: '', addEventListener() {}, removeEventListener() {} }),
  }
})
// The window draws only once hydrated: here it draws in place, or (live) keeps what it is handed.
vi.mock('../../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<object>()),
  Modal: (props: { title?: ReactNode; children?: ReactNode; footer?: ReactNode }) => ((h.frame = props), h.live ? null : createElement('section', null, props.title, props.children, props.footer)),
}))

const unpriced = (quote: QuoteDetail, count = 1): QuoteDetail => ({
  ...quote,
  issues: [...quote.issues, ...quote.lines.slice(0, count).map((line) => ({ code: 'NOT_PRICED', severity: 'WARNING', path: 'lines/0/unitPrice', message: '', lineId: line.id, size: null }) as QuoteDetail['issues'][number])],
})
const SEES = { ...GRAINS.owner, price: true }
const SELLER = { ...GRAINS.sales, price: false }
const modelOf = (dialog: QuoteDialogsModel['dialog'], over: Partial<QuoteDialogsModel> = {}): QuoteDialogsModel => ({ dialog, me: PEOPLE.sales, can: CAN.sales, grains: SELLER, busy: false, notice: null, ...over })
const element = (locale: 'en' | 'it', quote: QuoteDetail, model: QuoteDialogsModel, actions: QuoteDialogsActions = {}) =>
  createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'sales']) }, createElement(QuoteDialogs, { quote, model, actions, linesHref: '/w/DEMO/sales/quotes/q-1?tab=lines' }))
const drawn = (...args: Parameters<typeof element>) => renderToStaticMarkup(element(...args)).replace(/&#x27;/g, "'")

let root: Root | null = null
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  h.live = false
  h.noDom()
})

describe('"Ask for approval" with a line that has no price', () => {
  it('who reads no prices is told which line, whom to ask and what to write; no "optional", and no door they cannot use', () => {
    const quote = unpriced(draftQuote())
    const seq = quote.lines[0]!.seq
    const [en, it] = [drawn('en', quote, modelOf('ask')), drawn('it', quote, modelOf('ask'))]
    expect(en).toContain(`Line ${seq} has no price`)
    expect(en).toContain('Somebody who sees prices types it: ask them first.')
    expect(en).toContain('Why is it free?')
    expect(en).toContain('aria-disabled="true"')
    expect(en).not.toContain('(optional)')
    expect(en).not.toContain('Type the price<')
    expect(it).toContain(`La riga ${seq} non ha un prezzo`)
    expect(it).toContain('Perché è gratis?')
  })

  it('who reads prices has the way to the line; several lines are named together', () => {
    const quote = unpriced(draftQuote(), 2)
    const html = drawn('en', quote, modelOf('ask', { grains: SEES }))
    expect(html).toContain(`Lines ${quote.lines[0]!.seq}, ${quote.lines[1]!.seq} have no price`)
    expect(html).toMatch(/href="\/w\/DEMO\/sales\/quotes\/q-1\?tab=lines"[^>]*>Type the price</)
  })

  it('every line has its price: the note stays optional and nothing is said', () => {
    const html = drawn('en', draftQuote(), modelOf('ask'))
    expect(html).toContain('(optional)')
    expect(html).not.toMatch(/no price|aria-disabled="true"/)
  })

  it('who approves reads that the customer pays nothing for it, and the note', () => {
    const quote = unpriced(pending())
    const note = { ...quote, approval: { ...quote.approval, requests: quote.approval.requests.map((request) => ({ ...request, requestNote: 'Made-up: a gift for the team' })) } }
    const html = drawn('en', note, modelOf('approve', { me: PEOPLE.owner, can: CAN.owner, grains: SEES }))
    expect(html).toContain(`Line ${quote.lines[0]!.seq} has no price`)
    expect(html).toContain('The customer pays nothing for it. Approve it only if it is free. The note says: “Made-up: a gift for the team”')
  })
})

describe('"Ask for approval" when nobody knows what a product costs', () => {
  const uncosted = (): QuoteDetail => {
    const quote = draftQuote()
    return {
      ...quote,
      lines: quote.lines.map((line) => ({ ...line, costComplete: false, unitCost: null, costAmount: null })),
      approval: { ...quote.approval, needed: true, rules: [{ reason: 'MARGIN_FLOOR', known: false, broken: true, message: '', lines: [] }] },
    }
  }
  const COSTS = { ...CAN.owner, costs: true }

  it('never says that the margin is under the floor; who sets the costs has the way that needs nobody', () => {
    const quote = uncosted()
    const own = modelOf('ask', { me: PEOPLE.owner, can: COSTS, grains: GRAINS.owner })
    const [en, it] = [drawn('en', quote, own, { onCostWindow: () => undefined }), drawn('it', quote, own, { onCostWindow: () => undefined })]
    expect(en).toContain(`What ${quote.lines[0]!.style.name} costs is not written yet`)
    expect(en).toContain('the quote goes out without an approval')
    expect(en).toContain('>Write what it costs…<')
    expect(en).not.toMatch(/margin under the floor|The quote breaks/)
    expect(it).toContain(`Non è ancora scritto quanto costa ${quote.lines[0]!.style.name}`)
    expect(it).not.toContain('margine sotto la soglia')
  })

  it('who does not set the costs reads who can, and has no door they cannot use; nor has a list without that window', () => {
    const quote = uncosted()
    for (const [model, actions] of [[modelOf('ask'), { onCostWindow: () => undefined }], [modelOf('ask', { can: COSTS, grains: GRAINS.owner }), {}]] as const) {
      const html = drawn('en', quote, model, actions)
      expect(html).toContain('Who sets the costs can write it in this quote')
      expect(html).not.toContain('Write what it costs…')
    }
  })

  it('the window: one number, and what it does to the margin; a cost over the price is said too', () => {
    const quote = uncosted()
    const drawnCost = (locale: 'en' | 'it', value: QuoteDetail) =>
      renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'sales']) }, createElement(CostWindow, { quote: value, seesMargin: true, busy: false, onClose: () => undefined }))).replace(/&#x27;/g, "'")
    const empty = drawnCost('en', quote)
    expect(empty).toContain(`What does ${quote.lines[0]!.style.name} cost to make?`)
    expect(empty).toContain('For this quote only: the product stays as it is.')
    expect(empty).toContain('aria-disabled="true"')
    const written = { ...quote, lines: quote.lines.map((line) => ({ ...line, costComplete: true, costByHand: true, unitCost: '100.5' })) }
    expect(drawnCost('it', written)).toContain('value="100,5"')
    expect(drawnCost('it', written)).toMatch(/il margine è \d+,\d\s?%\. L’azienda chiede almeno il \d+,\d\s?%: basta\./)
    const dear = { ...written, lines: written.lines.map((line) => ({ ...line, unitCost: '9999' })) }
    expect(drawnCost('en', dear)).toContain(': an approver decides.')
  })
})

describe('a refusal stands in the window', () => {
  it('said beside the press, only for the press of this window, and gone with the next one', async () => {
    h.live = true
    h.dom()
    root = createRoot(h.container() as unknown as Element)
    let answer: (done: boolean) => void = () => undefined
    const closed = vi.fn()
    const actions: QuoteDialogsActions = { onDialog: closed, onAsk: () => new Promise((resolve) => (answer = resolve)) }
    const old: QuoteNotice = { key: 'problem.write.forbidden', tone: 'danger' }
    const show = (notice: QuoteNotice | null) => act(async () => root!.render(element('en', draftQuote(), modelOf('ask', { notice }), actions)))
    const parts = (node: ReactNode): ReactElement<{ children?: ReactNode; tone?: string; title?: string; onClick?: () => void }>[] => (Array.isArray(node) ? node.flatMap(parts) : isValidElement<{ children?: ReactNode }>(node) ? [node, ...parts(node.props.children)] : [])
    const said = () => parts((h.frame as { children: ReactNode }).children).filter((part) => part.type === Banner && part.props.tone === 'danger').map((part) => part.props.title)
    const press = () => act(async () => parts((h.frame as { footer: ReactNode }).footer).at(-1)!.props.onClick!())
    // What the page said before the window was opened is not this window's.
    await show(old)
    expect(said()).toEqual([])
    await press()
    await act(async () => answer(false))
    await show({ key: 'problem.write.invalid', tone: 'danger' })
    expect(said()).toEqual(['The server refused the values: check what you typed.'])
    expect(closed).not.toHaveBeenCalled()
    await press()
    expect(said()).toEqual([])
    await act(async () => answer(true))
    expect(closed).toHaveBeenCalledWith(null)
  })
  it('approve: withdrawn, changed and asked anew under the open window, the yes is held until it was read again', async () => {
    h.live = true
    h.dom()
    root = createRoot(h.container() as unknown as Element)
    const held = () => (((h.frame as { footer: ReactElement<{ children: ReactElement<{ heldReason?: string | null }>[] }> }).footer.props.children)[1]!.props.heldReason ?? null)
    const model = modelOf('approve', { me: PEOPLE.owner, can: CAN.owner, grains: SEES })
    const anew = { ...pending(), approval: { ...pending().approval, requests: pending().approval.requests.map((request) => ({ ...request, id: 'another-request' })) } }
    const show = (quote: QuoteDetail, over: QuoteDialogsModel = model) => act(async () => root!.render(element('en', quote, over)))
    await show(pending())
    expect(held()).toBeNull()
    await show(anew)
    expect(held()).toBe('It was asked anew meanwhile: close this window and read it again.')
    // Closed and opened again: read, so it may go.
    await show(anew, { ...model, dialog: null })
    await show(anew)
    expect(held()).toBeNull()
  })

  it('in a list: after "changed meanwhile" the quote is read again, and the next press goes with what stands there now', async () => {
    h.live = true
    h.dom()
    root = createRoot(h.container() as unknown as Element)
    Object.assign(server, { quote: draftQuote({ version: 7 } as never), reads: 0, asked: [] })
    server.quote = { ...(server.quote as QuoteDetail), version: 7 }
    const told: QuoteNotice[] = []
    let hook: ReturnType<typeof useQuoteDialog> | null = null
    const List = () => ((hook = useQuoteDialog({ api: {} as ApiClient, me: PEOPLE.sales, can: CAN.sales, grains: SELLER, onDone: (notice) => void told.push(notice) })), null)
    await act(async () => root!.render(createElement(List)))
    await act(async () => hook!.openOn('q-1', 'ask'))
    server.quote = { ...(server.quote as QuoteDetail), version: 8 }
    let done = true
    await act(async () => void (done = (await hook!.actions.onAsk!('Made-up note')) as boolean))
    expect([done, server.asked, hook!.open?.quote.version, hook!.open?.model.notice]).toEqual([false, [7], 8, { key: 'problem.write.moved', tone: 'danger' }])
    await act(async () => void (done = (await hook!.actions.onAsk!('Made-up note')) as boolean))
    expect([done, server.asked]).toEqual([true, [7, 8]])
    expect(told.at(-1)).toEqual({ key: 'notice.asked', tone: 'success' })
  })
})
