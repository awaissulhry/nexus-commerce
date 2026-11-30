import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA } from '../../../lib/testing/two-brands'
import { AskChangeBody, type AskChangeWindowModel } from './view/AskChangeWindow'
import { ClaimWindowBody, type ClaimWindowModel } from './view/ClaimWindow'

/**
 * owr-s2-17 (look round 2 fixes, LF2/look/S2.md § "Real-side round 2" Batch D + E) — the portal order page and the New order window as
 * the prototype draws them (P/app.js `askchg`, P/ship.js claimModal, P/rec.js changesWindow / orderBody, P/portal.js composeWin). Made-up
 * data only. Written, not run (the Owner's rule: checks at the end).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// ── S2-6 (walk 40; P/app.js `askchg`): "Ask for a change" — one sentence and three doors, no steps, no foot ───────────────────────────
describe('S2-6 — "Ask for a change": the design’s three doors (Change a line · Ask a question · Ask to cancel the order)', () => {
  const model = (over: Partial<AskChangeWindowModel> = {}): AskChangeWindowModel => ({ open: true, subtitle: 'Your order 14 · Race suits 2027', sheetHref: '/p/BRAND-ALPHA/orders', askHeld: null, cancelHeld: null, ...over })
  const draw = (over: Partial<AskChangeWindowModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(AskChangeBody, { model: model(over), actions: { onClose: () => undefined } }), locale)

  it('the sentence, then the three doors in the design’s order with their small lines; a link to the sheet for "Change a line"', () => {
    const html = draw()
    const text = textOf(html)
    expect(text).toContain('The factory confirmed this order. So a change is an ask: the factory says yes or no. Nothing changes before that.')
    const order = ['Change a line', 'Pieces, material or sizes. Type the new value in the sheet.', 'Ask a question', 'Write to the factory in the chat of this order.', 'Ask to cancel the order', 'The factory answers. The order stays until then.']
    let at = -1
    for (const words of order) {
      const next = text.indexOf(words)
      expect(next, words).toBeGreaterThan(at)
      at = next
    }
    expect(html).toContain('href="/p/BRAND-ALPHA/orders"')
    expect(html.match(/class="fw-pord-choice"/g)?.length).toBe(3)
    expect(html.match(/class="fw-pord-choice-i"/g)?.length).toBe(3)
  })

  it('no wizard: no "Step 1 of 3", no Next, no "Make it urgent", no "Report a problem"', () => {
    const text = textOf(draw())
    for (const words of ['Step 1 of 3', 'Next', 'Make it urgent', 'Report a problem', 'What you would like']) expect(text, words).not.toContain(words)
  })

  it('a door that is not this person’s says why on its card (a colleague who may order asks); "Ask a question" stays open', () => {
    const html = draw({ askHeld: 'Only colleagues who may ask change an order.' })
    expect(textOf(html)).toContain('Only colleagues who may ask change an order.')
    expect(html.match(/aria-disabled="true"/g)?.length).toBe(2)
    expect(html).not.toContain('href="/p/BRAND-ALPHA/orders"') // the held door is no link
    expect(textOf(html)).toContain('Write to the factory in the chat of this order.')
  })

  it('Italian with voi; every word key in en and it', () => {
    expect(textOf(draw({}, 'it'))).toContain('Chiedete di annullare l’ordine')
    for (const locale of ['en', 'it'] as const) {
      for (const key of ['title', 'lead', 'line.title', 'line.hint', 'question.title', 'question.hint', 'cancel.title', 'cancel.hint']) expect(CATALOGUE[locale]['portal-order-page']![`askChange.${key}`], `${locale} ${key}`).toBeTruthy()
    }
  })

  it('the band’s "Ask for a change…" and All changes’ foot open THIS window (the design’s swap icon, blue); its doors do the real thing', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain('onAsk: () => setAskChangeOpen(true),')
    expect(page).toContain("setAskChangeOpen(true) // owr-s2-17: the same window as the band's")
    expect(page).toContain("openAsk('CANCEL')")
    expect(page).toContain("frame.ask({ type: 'SalesOrder', id: record.order.id, label: orderNameOf(record.order, locale, t) })")
    // held only for a preview or offline (Ask a question is every reader's)
    expect(page).toContain("ask: { held: preview ? t('held.preview') : offline ? t('held.offline') : null },")
    const view = read('./view/AskChangeWindow.tsx')
    expect(view).toContain('icon={ArrowLeftRight} tone="blue"')
    expect(view).not.toContain('footer=')
  })

  it('wall: the window names the customer’s own order only — never an office series, never another brand', () => {
    const html = draw()
    expect(textOf(html)).not.toMatch(/\b(SO|RQ|SH)-/)
    expect(scanText(html, BRAND_ALPHA)).toEqual([])
  })
})

// ── C-P7 / M-57 (walk 57; P/ship.js claimModal + v2.css:856-858): the choice card — icon tile left, radio right; Tell the factory filled
describe('C-P7 — "Report a complaint or a return": the design’s choice cards and a filled "Tell the factory"', () => {
  const claimModel = (over: Partial<ClaimWindowModel> = {}): ClaimWindowModel => ({
    open: true,
    title: 'Your order 2',
    kind: 'COMPLAINT',
    pieces: { state: 'ready', rows: [{ key: 'k-1', words: 'Race suit · size 52' }] },
    pieceKey: '',
    reasons: [],
    reasonCode: '',
    text: '',
    held: null,
    busy: false,
    failed: null,
    ...over,
  })
  const draw = (over: Partial<ClaimWindowModel> = {}) => render(createElement(ClaimWindowBody, { model: claimModel(over), actions: { onClose: () => undefined } }))

  it('each card: the icon tile first, then the words, then the radio at the RIGHT; the picked card is filled', () => {
    const html = draw()
    const card = html.slice(html.indexOf('data-kind="COMPLAINT"'), html.indexOf('data-kind="RETURN"'))
    expect(card.indexOf('fw-pord-choice-i')).toBeLessThan(card.indexOf('fw-pord-choice-t'))
    expect(card.indexOf('fw-pord-choice-t')).toBeLessThan(card.indexOf('type="radio"'))
    expect(html).toContain('class="fw-pord-choice is-on" data-kind="COMPLAINT"')
    expect(html).toContain('class="fw-pord-choice" data-kind="RETURN"')
    expect(html).not.toContain('nds-radiocard')
    const css = read('./view/order-tabs.css')
    expect(css).toContain('.fw-pord-choice.is-on .fw-pord-choice-i { background: var(--nds-primary); color: var(--nds-text-inverse); }')
  })

  it('"Tell the factory" is filled at once: what is still to fill is said on the press, never a pale button', () => {
    const page = read('./OrderPage.tsx')
    const held = page.slice(page.indexOf('const claimHeld = '), page.indexOf('const claimMissing = '))
    expect(held).not.toContain("'claim.held.text'")
    expect(held).not.toContain("'claim.held.piece'")
    expect(page).toContain('const missing = claimMissing(claim)')
    expect(page).toContain('setClaim({ ...claim, failed: missing })')
  })
})

// ── M-53 (walk 53): "I paid: tell the factory" — no "Proof of payment" block (the design's window has none) ────────────────────────────
describe('M-53 — "I paid": no proof block', () => {
  it('the window ends with its notice line, no file field', () => {
    const tab = read('./view/MoneyTab.tsx')
    expect(tab).not.toContain('Proof of payment')
    expect(tab).not.toContain("page('money.file.")
    expect(CATALOGUE.en['portal-order-page']!['money.field.file']).toBeUndefined()
  })
})

// ── M-49 / M-109 (walks 49, 109; P/rec.js linesTab `totals` + head): Totals = Pieces · Lines · Charges · Total (no VAT line); the head's
// total is the same sum; no "N pieces in all" under a card ───────────────────────────────────────────────────────────────────────────
describe('M-49 / M-109 — the Lines tab’s Totals and head total as the design', () => {
  it('Pieces · Lines · Charges · Total — no VAT row; the Total and the head say the sum of the lines and the charges', () => {
    const tab = read('./view/LinesTab.tsx')
    expect(tab).not.toContain("t('look.totals.vat')")
    expect(tab).toContain('linesTotal !== null && chargesTotal !== null ? linesTotal + chargesTotal : null')
    expect(CATALOGUE.en['portal-orders']!['look.totals.vat']).toBeUndefined()
    expect(CATALOGUE.it['portal-orders']!['look.totals.vat']).toBeUndefined()
    const look = read('./overview/look.ts')
    expect(look).toContain('const gross = record.seesPrices ? words.money(sum, record.order.currency) : null')
  })
})

// ── S2-8 (walk 60; P/files.js fileModal 'fask'): "Ask" carries its send icon ──────────────────────────────────────────────────────────
describe('S2-8 — "Ask the factory for a file…": Ask with the design’s send icon', () => {
  it('the window’s act names the Send icon', () => {
    expect(read('./view/DocumentsTab.tsx')).toContain("act={{ words: page('filesTab.ask.act'), icon: <Send size={14} aria-hidden />,")
  })
})
