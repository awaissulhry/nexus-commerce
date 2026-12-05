import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { describedLine, kindsRecord, lineOf, TODAY } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { textOrderOf } from './confirm-model'
import { PickProductFirstBody, type ConfirmWindowModel } from './view/ConfirmOrderWindowView'

/**
 * owr-s1-f4c (F4 row 37; prototype office.js:142-145): an order that came as TEXT with a line still without a product opens P's own
 * window "Pick the product first" instead of the Confirm — the warning, the customer's text, Cancel · [Open the sheet] (F4b's address,
 * the cursor on the first line without a product). ONE rule (textOrderOf) for the Draft / Sent page's notice and the window.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DRAFT_NS, ORDER_FLOW_NS, 'ds-words']) }, node))
const TEXT = 'Ten gloves like last year,\nlogo on the back.'
const textRecord = (over: Parameters<typeof kindsRecord>[0] = {}) => {
  const record = kindsRecord({ seesPrices: false, custom: [describedLine({ seq: 2, style: null, description: 'Team gloves as in the mail', colourText: null, quantity: 10, pieces: 10 }, false)], ...over })
  return { ...record, request: { ...record.request, note: TEXT, number: 'SEED-RQ-0042' } }
}
const model = (record: ConfirmWindowModel['record'], over: Partial<ConfirmWindowModel> = {}): ConfirmWindowModel => ({ record, confirm: { entries: {}, promise: '', noDate: false, busy: false, failed: null, anyway: null }, details: {}, styles: [], writeHeld: null, today: TODAY, prefix: '/w/seed', customer: 'Seed Racing', ...over })

describe('owr-s1-f4c: the ONE text-order rule', () => {
  it('a text order with a line without a product → its first such line and the customer\'s text; else null', () => {
    const record = textRecord()
    const described = (record.request.customLines ?? []).find((line) => line.kind === 'DESCRIBED')!
    expect(textOrderOf(record.request)).toEqual({ firstLineId: described.id, text: TEXT })
    // every line names its product: no window of its own
    const picked = { ...record.request, customLines: (record.request.customLines ?? []).map((line) => ({ ...line, style: { id: 's-1', code: 'SEED-GLV-01', name: 'Seed gloves' } })) }
    expect(textOrderOf(picked)).toBeNull()
    // an order typed from the catalogue (no text, no described line): no window of its own
    const typed = kindsRecord({ seesPrices: false, custom: [] })
    expect(textOrderOf({ ...typed.request, lines: [lineOf(1, {}, false)], note: null })).toBeNull()
  })
  it('the Draft / Sent page\'s notice reads the same rule (no second copy)', () => {
    expect(read('./view/OfficeDraftView.tsx')).toContain('const textOrder = !!record && textOrderOf(record.request) !== null')
    expect(read('./view/OfficeDraftView.tsx')).not.toContain('textCardOf(record.request) !== null')
  })
})

describe('owr-s1-f4c: P\'s window "Pick the product first"', () => {
  it('replaces the Confirm: the warning, the customer\'s text, Cancel and [Open the sheet] — no Confirm act', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    // the Confirm window draws P's window for a text order, before any of its own parts
    expect(view).toContain('if (textOrder) return <PickProductFirst model={model} text={textOrder.text} firstLineId={textOrder.firstLineId} actions={actions} />')
    expect(view.indexOf('if (textOrder) return <PickProductFirst')).toBeLessThan(view.indexOf('const product = productHeldOf(rows, confirm.entries)'))
    // its frame: the title, the act "Open the sheet" (Cancel is the frame's own way out), no Confirm act
    const frame = view.slice(view.indexOf('function PickProductFirst('), view.indexOf('export function PickProductFirstBody'))
    expect(frame).toContain("title={f('cf.textTitle')}")
    expect(frame).toContain("words: f('owr.sentLines.openSheet')")
    expect(frame).not.toContain('onSend')
    const drawn = html(createElement(PickProductFirstBody, { model: model(textRecord()), text: TEXT }))
    expect(drawn).toContain('This order came as text. A line has no product yet.')
    expect(drawn).toContain('Read the text and pick the product of each line in the sheet. The agreed price comes by itself. Then you can confirm.')
    expect(drawn).toContain('Ten gloves like last year,')
    expect(drawn).toContain('Seed Racing · sent as text')
    expect(drawn).toContain('SEED-RQ-0042')
  })
  it('Open the sheet goes to F4b\'s address (the cursor on the line) through the hook; without the address it is held in words', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('sheetLineHrefOf(model.prefix, { number, status: record.request.status }, firstLineId)') // owr-s1-fx18: + a draft → the sheet's Drafts
    expect(view).toContain("held: href ? null : f('cf.textNoSheet')")
    expect(view).toContain('onAct: () => (href ? actions?.onOpenSheet?.(href) : undefined)')
    expect(read('./use-confirm-order.ts')).toContain('router.push(href)')
    // the sheet / Incoming / band host closes its window first (the sheet may be the page that opened it)
    expect(read('./ConfirmOrderWindow.tsx')).toContain("prefix: companyPrefix(session.company?.code ?? '')")
    expect(read('./ConfirmOrderWindow.tsx')).toContain('leave()\n          confirm.actions.onOpenSheet?.(href)')
    expect(read('./view/OfficeDraftView.tsx')).toContain('prefix: model.prefix /* owr-s1-f4c */')
  })
  it('no text written: the body draws no empty text block', () => {
    const drawn = html(createElement(PickProductFirstBody, { model: model(textRecord()), text: null }))
    expect(drawn).not.toContain('fw-od-cftext')
  })
  it('the words are in both languages', () => {
    for (const locale of LOCALES) for (const key of ['cf.textTitle', 'cf.textWarn', 'cf.textWhy', 'cf.sentAsText', 'cf.textNoSheet']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
