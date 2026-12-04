import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { orderLineSchema, type OrderLine, type OrderRecord } from './api'
import { dayAt, orderRecord, orderWords, PREFIX, progressRead, requestsOf, shipmentsRead } from './design-data'
import { whereAnswerOf, workCountsOf } from './overview/look'
import { pairOf, WhereLook, type WhereLookModel } from './view/overview/LookWhere'
import type { OrderRecordActions, OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab'
import { WrittenLook } from './view/overview/LookCards'
import { ClaimWindowBody, CLAIM_TEXT_MAX, type ClaimWindowModel } from '../../../lib/order-claim/view/ClaimWindow' // owr-s2-33: ONE window, both doors
import { ReaderProvider } from '../../../lib/i18n/provider'
import { agreementOf, AsksChangesBody, canChangeOf, changeStageOf } from './view/AsksChangesWindow'
import { textCardOf } from '../../../lib/order-draft/written'
import { textCardOf as officeTextCardOf } from '../../../areas/sales/orders/record/band/model'

/**
 * owr-s2-6 (owr- S2 "orders, both doors" — the portal order page + New order; LF2 plan.md § 1 group 3, R5 P2–P16, the 2026-11-30
 * coverage P3, P4, P5, P7) — the new truth of the customer's order page, made-up data only. Each describe names its R5 item and its
 * look row (LF2/look/S2.md). Written, not run (the Owner's rule: checks at the end).
 */

const small = (url: string) => ({ small: { url, expiresAt: dayAt(1) } })
const lineOf = (over: Partial<OrderLine> = {}): OrderLine => ({ ...orderRecord().lines[0]!, ...over })
const where = (lines: readonly OrderLine[]): WhereLookModel => ({
  life: 'confirmed',
  tone: 'emerald',
  head: 'Confirmed',
  line: 'The factory prepares the work.',
  cancelled: null,
  steps: [],
  next: 'The factory prints the work.',
  facts: { pieces: 3, promised: '—', open: 0 },
  lines,
  where: null,
  linesHref: '/p/BRAND-ALPHA/orders/o-1?tab=lines',
  info: 'Where your order is.',
  failed: null,
})
const drawWhere = (lines: readonly OrderLine[], locale: 'en' | 'it' = 'en') => render(createElement(WhereLook, { model: where(lines) }), locale)

/** The order page's view model as OrderPage fills it (the Overview's parts only), with today's reads. */
function viewModel(record: OrderRecord, over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'ready', read: progressRead() },
    requests: { state: 'ready', items: requestsOf() },
    withdrawHeld: null,
    changeHeld: null,
    pay: {},
    shipments: { state: 'ready', read: shipmentsRead() },
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'hidden', read: null },
    waitingHref: `${PREFIX}/waiting`,
    ...over,
  }
}
const drawOverview = (record: OrderRecord, actions: OrderRecordActions = {}, over: Partial<OrderRecordViewModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(OverviewTab, { model: viewModel(record, over), record, actions }), locale)

// ── P11 (look S2-7, walk 24): the mockup — the line's file name + "A4 page", its colour picture, the FRONT + BACK pair (D3 a) ──────────
describe('P11 — the mockup viewer: file name + "A4 page · front and back on one page", the front + back pair in the line’s colour', () => {
  it('reads owr-s2-1’s `pictures` (front, back; each null when not marked); an older answer without it parses', () => {
    const read = orderLineSchema.parse({ ...orderRecord().lines[0]!, pictures: { front: small('https://files.example.com/front.png'), back: null } })
    expect(read.pictures?.front?.small?.url).toBe('https://files.example.com/front.png')
    expect(read.pictures?.back).toBeNull()
    expect(orderLineSchema.parse({ ...orderRecord().lines[0]!, pictures: undefined }).pictures).toBeUndefined()
    expect(pairOf(lineOf({ pictures: null }))).toBeNull()
    expect(pairOf(lineOf({ pictures: { front: null, back: null } }))).toBeNull()
    expect(pairOf(lineOf({ pictures: { front: small('f.png'), back: small('b.png') } }))).toEqual({ front: 'f.png', back: 'b.png' })
  })

  it('a line with its design file: the file’s NAME, then "A4 page · front and back on one page" (never the line’s name under it)', () => {
    const text = textOf(drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: { name: 'Race-suit-new-design-mockup-1.pdf', pages: 1 } })]))
    expect(text).toContain('Race-suit-new-design-mockup-1.pdf A4 page · front and back on one page')
    expect(textOf(drawWhere([lineOf({ picture: small('https://files.example.com/l1.png'), mockup: { name: 'm.pdf', pages: 1 } })], 'it'))).toContain('Pagina A4 · fronte e retro su una pagina')
  })

  // owr-s2-where (pins moved; the Owner's picture, P/ui.js mockPage): a line with no design file lays its pair (else its one picture) on the
  // white A4 page of the shared face (lib/mockup-view), and the strip shows each line's page the same way.
  it('FRONT and BACK side by side in the line’s colour when marked; else the one picture; the strip’s thumb is the line’s page', () => {
    const pair = drawWhere([
      lineOf({ id: 'l-1', picture: small('https://files.example.com/main.png'), pictures: { front: small('https://files.example.com/red-front.png'), back: small('https://files.example.com/red-back.png') } }),
      lineOf({ id: 'l-2', seq: 2, picture: small('https://files.example.com/main-2.png') }),
    ])
    expect(pair).toContain('class="fw-plk-pair"')
    expect(pair).toContain('src="https://files.example.com/red-front.png"')
    expect(pair).toContain('src="https://files.example.com/red-back.png"')
    expect(textOf(pair)).toMatch(/Front .*Back/)
    expect(pair.indexOf('red-front.png')).toBeLessThan(pair.indexOf('red-back.png'))
    // the stage shows the pair, never the product's main picture beside it
    expect(pair.slice(0, pair.indexOf('fw-mk-cap'))).not.toContain('main.png')
    const one = drawWhere([lineOf({ picture: small('https://files.example.com/main.png'), pictures: null })])
    expect(one).not.toContain('fw-plk-pair')
    expect(one).toContain('src="https://files.example.com/main.png"')
    expect(textOf(drawWhere([lineOf({ pictures: { front: small('f.png'), back: null } })], 'it'))).toMatch(/Fronte .*Retro/)
    expect(readFileSync(new URL('./view/overview/LookWhere.tsx', import.meta.url), 'utf8')).toContain('<LinePage line={entry} sheets={sheets} name={lineName(entry, t)} small />')
  })

  it('the word "product" in the customer’s words (R6 C12) — never "style" on the order page’s change words', () => {
    const en = CATALOGUE.en['portal-orders']!
    expect(en['change.colourwayHint']).toContain('this product')
    expect(en['ask.colourPick']).toContain('of the product')
    expect(en['lines.col.style']).toBe('Product')
    expect(CATALOGUE.it['portal-orders']!['change.colourwayHint']).toContain('questo prodotto')
  })

  it('brand wall: Brand Beta’s viewer holds nothing of Brand Alpha (made-up names, its own pictures only)', () => {
    const html = drawWhere([lineOf({ style: { code: BRAND_BETA.numbers.style, name: 'Beta jacket' }, pictures: { front: small('https://files.example.com/beta-front.png'), back: small('https://files.example.com/beta-back.png') }, mockup: { name: 'beta-mockup.pdf', pages: 1 } })])
    expect(scanText(html, BRAND_ALPHA)).toEqual([])
  })
})

// ── P4 (coverage 2026-11-30; look C-P4): "The factory designer helps you with the graphics…" when the read sends design HELP ─────────
describe('P4 — design HELP: "The factory designer helps you with the graphics. Write in the chat of this order." + Chat, never a name', () => {
  it('drawn with HELP (owr-s2-1); "Need help with the graphics?" then goes (the design: only while no designer helps)', () => {
    let chats = 0
    const help = textOf(drawOverview(orderRecord({ status: 'CONFIRMED', design: 'HELP' }), { onAsk: () => void (chats += 1) }))
    expect(help).toContain('The factory designer helps you with the graphics.')
    expect(help).toContain('Write in the chat of this order.')
    expect(help).toContain('Chat')
    expect(help).not.toContain('Need help with the graphics?')
    expect(textOf(drawOverview(orderRecord({ status: 'CONFIRMED', design: 'HELP' }), { onAsk: () => undefined }, {}, 'it'))).toContain('Il designer della fabbrica vi aiuta con la grafica.')
    // owr-s1-p2 (FINISH PORTAL H9): the card's button is the one-press "Ask the factory designer" (onDesignerHelp), not the chat alone.
    const none = textOf(drawOverview(orderRecord({ status: 'CONFIRMED', design: null }), { onAsk: () => undefined, onDesignerHelp: () => undefined }))
    expect(none).not.toContain('The factory designer helps you')
    expect(none).toContain('Need help with the graphics?')
    expect(chats).toBe(0) // drawing presses nothing
  })

  it('wall: never a designer’s name or an office person — the note names "the factory designer" only', () => {
    const html = drawOverview(orderRecord({ status: 'CONFIRMED', design: 'HELP' }), { onAsk: () => undefined })
    expect(textOf(html)).not.toMatch(/Sara|Dina|Diana|supervisor|backup/i)
    expect(scanText(html, BRAND_BETA)).toEqual([])
  })
})

// ── P3 (coverage 2026-11-30; look C-P3): "The order as it was written" on the portal order page too — the office's ONE model ──────────
describe('P3 — "The order as it was written" on the customer’s order page: the office’s ONE card model (lib), never a copy', () => {
  const written = { subject: 'Made-up: team jackets', note: 'Made-up: 12 jackets with the yellow piping.\nSizes come Monday.', customLines: [{ seq: 1, kind: 'DESCRIBED', description: ' Jacket with a hood ' }, { seq: 2, kind: 'STYLE', description: null }], files: { references: [{ id: 'f-1', originalName: 'sketch.pdf' }, { id: 'f-2', originalName: null }] } }

  it('one model for both doors: the office’s band model re-exports lib’s `textCardOf` (no second copy)', () => {
    expect(officeTextCardOf).toBe(textCardOf)
    expect(textCardOf(written)).toEqual({ subject: 'Made-up: team jackets', text: 'Made-up: 12 jackets with the yellow piping.\nSizes come Monday.', lines: [{ seq: 1, words: 'Jacket with a hood' }], files: [{ id: 'f-1', name: 'sketch.pdf' }] })
    expect(textCardOf({ note: null, customLines: [] })).toBeNull() // typed from the catalogue: no card
    const office = readFileSync(new URL('../../../areas/sales/orders/record/band/model.ts', import.meta.url), 'utf8')
    expect(office).toContain("export { textCardOf, type TextCard, type WrittenRequest } from '../../../../../lib/order-draft/written'")
    expect(office).not.toContain('export function textCardOf')
  })

  it('the card: its title, the text with its own line breaks, the lines in the customer’s words, the files by name; Remake of in its head', () => {
    const card = textCardOf(written)!
    const html = render(createElement(WrittenLook, { card, remake: { href: `${PREFIX}/orders/o-13`, name: 'Your order 13' } }))
    const text = textOf(html)
    for (const words of ['The order as it was written', 'Made-up: 12 jackets with the yellow piping.', 'Line 1 Jacket with a hood', 'sketch.pdf', 'Remake of Your order 13']) expect(text, words).toContain(words)
    expect(html).toContain(`href="${PREFIX}/orders/o-13"`)
    expect(textOf(render(createElement(WrittenLook, { card }), 'it'))).toContain("L'ordine come è stato scritto")
  })

  it('the Draft / Sent order page draws it from its own draft read; the page names no office series or person', () => {
    const page = readFileSync(new URL('./RequestOrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('written: record ? textCardOf(record.request) : null')
    const view = readFileSync(new URL('./view/RequestOrderView.tsx', import.meta.url), 'utf8')
    // owr-portal-fb (H7, pin moved: the card sits in the request's Overview, after the two columns as on a confirmed order).
    expect(view).toContain('written={model.written ?? null}')
    expect(readFileSync(new URL('./view/RequestTabs.tsx', import.meta.url), 'utf8')).toContain('{card ? <WrittenLook card={card} remake={look.remake} /> : null}')
    const html = render(createElement(WrittenLook, { card: textCardOf(written)! }))
    expect(html.match(/\b(SO|RQ|SH)-\d{4}-\d+/)).toBeNull()
    expect(scanText(html, BRAND_BETA)).toEqual([])
  })
})

// ── P7 (coverage 2026-11-30; look C-P7): "Report a complaint or a return" — the order's WINDOW (was a link), the same commands ───────
describe('P7 — "Report a complaint or a return": the order’s window on the Returns page’s commands (P/ship.js claimModal)', () => {
  const claimModel = (over: Partial<ClaimWindowModel> = {}): ClaimWindowModel => ({
    open: true,
    title: 'Your order 4 · Race suits 2027',
    kind: 'COMPLAINT',
    pieces: { state: 'ready', rows: [{ key: 'k-1', words: 'Race suit · size 52' }] },
    pieceKey: 'k-1',
    reasons: [{ code: 'FIT', words: 'Does not fit' }],
    reasonCode: '',
    text: '',
    held: null,
    busy: false,
    failed: null,
    ...over,
  })
  // owr-s2-33: the portal reads the ONE window as a reader outside (its words: "Report…", "Tell the factory", voi)
  const outside = (over: Partial<ClaimWindowModel> = {}) => createElement(ReaderProvider, { reader: 'outside', children: createElement(ClaimWindowBody, { model: claimModel(over), actions: { onClose: () => undefined } }) })
  const drawClaim = (over: Partial<ClaimWindowModel> = {}, locale: 'en' | 'it' = 'en') => textOf(render(outside(over), locale))

  it('the design’s face: A complaint / A return with their words, "What is wrong? Say which piece." — one piece: no piece question', () => {
    const text = drawClaim()
    for (const words of ['A complaint', 'Something is wrong with a piece or a parcel.', 'A return', 'You send a piece back to the factory.', 'What is wrong? Say which piece.']) expect(text, words).toContain(words)
    expect(text).not.toContain('Which piece?')
    expect(text).not.toContain('Why does it go back?') // a complaint asks no reason
    expect(drawClaim({}, 'it')).toContain('Un reclamo')
    expect(CLAIM_TEXT_MAX).toBe(300)
  })

  it('kept beside the design (the server’s rules): several pieces ask "Which piece?"; a return asks its reason from the factory’s list', () => {
    const many = drawClaim({ pieces: { state: 'ready', rows: [{ key: 'k-1', words: 'Race suit · size 52' }, { key: 'k-2', words: 'Gloves · size M' }] }, pieceKey: '' })
    expect(many).toContain('Which piece?')
    expect(many).toContain('Gloves · size M')
    const back = drawClaim({ kind: 'RETURN' })
    expect(back).toContain('Why does it go back?')
    expect(back).toContain('Does not fit')
    expect(drawClaim({ pieces: { state: 'error', rows: [] } })).toContain('The pieces of this order could not be read.')
  })

  it('the door opens the window (no link to the Returns page); Tell the factory sends today’s commands, and the claims are read again', () => {
    const tab = readFileSync(new URL('./view/ShipmentsTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("<Button key=\"report\" size=\"sm\" variant=\"secondary\" onClick={() => onClaim?.()}>")
    expect(tab).not.toContain('model.reportHref')
    const page = readFileSync(new URL('./OrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('written = reportComplaint(api, body, keyFor(body))')
    expect(page).toContain('written = requestReturn(api, body, keyFor(body))')
    expect(page).not.toContain('/returns?start=CHOOSE')
    expect(page).toContain("setNotice({ tone: 'success', key: 'notice.claimSent' })")
  })

  it('wall: the window names only this customer’s order (its own number), never an office series or another brand', () => {
    const html = render(outside({ title: 'Your order 4' }))
    expect(html.match(/\b(SO|RQ|SH)-\d{4}-\d+/)).toBeNull()
    expect(scanText(html, BRAND_ALPHA)).toEqual([])
  })
})

// ── walk 53 (S1's re-shoot, shared-asks 03:09): "I paid: tell the factory" as the design (P/rec.js moneyModal 'opaid') ─────────────
describe('walk 53 — "I paid: tell the factory": three figures, this step or another amount, How chips, Date + Your reference, the notice line', () => {
  it('the window’s face in the design’s order (moved on purpose: it was Amount · Paid on · How free text · Note)', () => {
    const view = readFileSync(new URL('./view/MoneyTab.tsx', import.meta.url), 'utf8')
    const at = (words: string) => view.indexOf(words)
    // owr-s2-31 (look M-53, moved on purpose; P/rec.js moneyModal 'opaid'): ONE grey box of three figures (was three tiles), the design's
    // choice cards, five separate "How" pills (was a segmented bar) — the same order: figures · choices · How · Date + reference · notice.
    for (const words of ['<div className="fw-pord-money"', 'name="notice-mode"', "page('money.mode.partTitle')", 'aria-labelledby="fw-pord-how"', "page('money.field.notePh')", "page('money.windowNote')"]) expect(view, words).toContain(words)
    expect(at('<div className="fw-pord-money"')).toBeLessThan(at("{choice('step', Check,"))
    expect(at('aria-labelledby="fw-pord-how"')).toBeLessThan(at("page('money.field.notePh')"))
    expect(view).not.toContain("page('money.windowLine')")
    const page = readFileSync(new URL('./OrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("method: pageT('money.how.BANK')")
    expect(page).toContain('onNoticeMode: (mode) =>')
  })

  it('the words, en + it: Bank transfer · Cash · Card · PayPal · Other; "This is a notice…"', () => {
    const en = CATALOGUE.en['portal-order-page']!
    expect(['BANK', 'CASH', 'CARD', 'PAYPAL', 'OTHER'].map((how) => en[`money.how.${how}`])).toEqual(['Bank transfer', 'Cash', 'Card', 'PayPal', 'Other'])
    expect(en['money.mode.step']).toBe('You paid this step.')
    expect(en['money.mode.partTitle']).toBe('Another amount')
    expect(en['money.field.note']).toBe('Your reference (if you want)')
    expect(en['money.windowNote']).toBe('This is a notice. The factory checks its bank and records the payment. The amount stays open until then.')
    expect(CATALOGUE.it['portal-order-page']!['money.how.BANK']).toBe('Bonifico')
    expect(en['money.windowLine']).toBeUndefined()
  })
})

// ── walks 7 + 119 (S1's re-shoot): "Asks & changes" — the window behind "All changes" (P/rec.js changesWindow) ─────────────────────────
describe('walks 7 + 119 — "Asks & changes": Waiting · Can it still change? · Your agreement · What changed, and its foot', () => {
  const drawChanges = (record: OrderRecord, locale: 'en' | 'it' = 'en') =>
    render(createElement(AsksChangesBody, { model: { open: true, title: 'Your order 4 · Race suits 2027', record, you: [], factory: [], requests: null, items: [], log: null, ask: true } }), locale)

  it('the four sections in the design’s order (moved on purpose: it was "All changes" with the log alone)', () => {
    const text = textOf(drawChanges(orderRecord({ status: 'CONFIRMED' })))
    const at = (words: string) => text.indexOf(words)
    for (const words of ['Waiting', 'Can it still change?', 'Your agreement', 'What changed']) expect(text, words).toContain(words)
    expect(at('Waiting')).toBeLessThan(at('Can it still change?'))
    expect(at('Can it still change?')).toBeLessThan(at('Your agreement'))
    expect(at('Your agreement')).toBeLessThan(at('What changed'))
    expect(text).toContain('Nothing waits.')
    expect(CATALOGUE.en['portal-order-page']!['changes.title']).toBe('Asks & changes')
    expect(textOf(drawChanges(orderRecord({ status: 'CONFIRMED' }), 'it'))).toContain('Si può ancora cambiare?')
  })

  it('"Can it still change?": by an ask in the factory (the design after the print: fixed); No once it left; the price only with prices', () => {
    expect(changeStageOf('CONFIRMED')).toBe('mid')
    expect(changeStageOf('IN_PRODUCTION')).toBe('printed')
    expect(changeStageOf('DELIVERED')).toBe('left')
    expect(canChangeOf('mid', true).parts.map((row) => [row.part, row.now, row.next])).toEqual([['lines', 'yes', 'yes'], ['design', 'yes', 'no'], ['promise', 'yes', 'yes'], ['price', 'yes', 'yes'], ['delivery', 'can', 'can']])
    expect(canChangeOf('printed', false).parts.map((row) => row.part)).toEqual(['lines', 'design', 'promise', 'delivery'])
    expect(canChangeOf('left', true).parts.every((row) => row.now === 'no' && row.next === 'no')).toBe(true)
    const text = textOf(drawChanges(orderRecord({ status: 'CONFIRMED' })))
    for (const words of ['Yes, by an ask.', 'Each part', 'Next: when the design is on the pieces', 'Needs the factory’s yes', 'Can change']) expect(text, words).toContain(words)
    expect(textOf(drawChanges(orderRecord({ status: 'DELIVERED' })))).toContain('It left the factory. A change now is a return.')
  })

  it('"Your agreement": the change to accept first, then not confirmed, the design, agreed — with the factory’s confirmation', () => {
    expect(agreementOf({ reconfirmNeeded: true, status: 'IN_PRODUCTION', design: null })).toBe('waiting')
    expect(agreementOf({ reconfirmNeeded: false, status: 'REQUESTED', design: null })).toBe('notConfirmed')
    expect(agreementOf({ reconfirmNeeded: false, status: 'CONFIRMED', design: 'WAITING_YOU' })).toBe('design')
    expect(agreementOf({ reconfirmNeeded: false, status: 'CONFIRMED', design: null })).toBe('agreed')
    const text = textOf(drawChanges(orderRecord({ status: 'CONFIRMED' })))
    expect(text).toContain('Agreed You and the factory agree on this order.')
    expect(text).toContain('The factory’s confirmation')
  })

  it('the page draws it from the Overview’s "All changes"; its foot asks; the log stays the portal’s ONE log', () => {
    const view = readFileSync(new URL('./view/OrderRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<AsksChangesWindow')
    const page = readFileSync(new URL('./OrderPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("orderLogReader(api, orderLogPath('portal', 'order', id))")
    expect(page).toContain('changes: changesOpen ? { open: true, log: changeLog, ask:')
    expect(page).not.toContain('<AllChangesWindow')
    expect(scanText(drawChanges(orderRecord({ status: 'CONFIRMED' })), BRAND_BETA)).toEqual([])
  })
})

// ── walk 47 (S1's re-shoot): in production the answer says the pieces in work and ready (P/rec.js orderBody › where) ─────────────────
describe('walk 47 — "In production · <stage>. 1 piece in work, 0 ready." where the level shares the pieces', () => {
  it('the counts from the production figures (ready = packed, not shipped); none at the level Status or without figures', () => {
    expect(workCountsOf({ ordered: 5, packed: 1 }, 0)).toEqual({ inWork: 4, ready: 1 })
    expect(workCountsOf({ ordered: 5, packed: 3 }, 2)).toEqual({ inWork: 2, ready: 1 })
    expect(workCountsOf({ ordered: 5, packed: null }, 0)).toBeNull()
    expect(workCountsOf(null, 0)).toBeNull()
    const en = orderWords('en')
    expect(whereAnswerOf({ life: 'production', stage: 'Patch & print', counts: { inWork: 1, ready: 0 } }, en)).toEqual({ head: 'In production · Patch & print', line: '1 piece in work, 0 ready.' })
    expect(whereAnswerOf({ life: 'production', stage: 'Patch & print', counts: null }, en).line).toBeNull()
    expect(whereAnswerOf({ life: 'production', stage: null, counts: { inWork: 3, ready: 2 } }, orderWords('it')).line).toBe('3 capi in lavorazione, 2 pronti.')
    expect(readFileSync(new URL('./view/OverviewTab.tsx', import.meta.url), 'utf8')).toContain('counts: !statusLevel && production?.inProduction ? workCountsOf(production.progress?.whole, record.pieces.shipped) : null')
  })
})
