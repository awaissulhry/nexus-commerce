import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { scanText } from '../../../lib/testing/brand-scan'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { AskChangeBody, type AskChangeWindowModel } from './view/AskChangeWindow'
import { ClaimWindowBody, type ClaimWindowModel } from '../../../lib/order-claim/view/ClaimWindow' // owr-s2-33: ONE window, both doors
import { ReaderProvider } from '../../../lib/i18n/provider'
import { MessageLook } from './view/MessageLook' // N32 (owner round 2026-12-17, Session 3)
import { textCardOf } from '../../../lib/order-draft/written'
import { ChangeLog } from '../../../lib/change-log/view/ChangeLog'
import { changeKindOf, CHANGE_KINDS } from '../../../lib/change-log/model'
import { fixedDepartments } from '../../../lib/department/model'
import { acceptFileAsk, askFileAgain, ASK_AGAIN_WHY_MAX, type PortalFileAsk } from './api'
import { mayAnswerAsk } from './files-tab'
import { recordHref } from './model'
import type { ApiClient } from '../../../lib/api/client'

/**
 * owr-s2-17 (look round 2 fixes, LF2/look/S2.md § "Real-side round 2" Batch D + E) — the portal order page and the New order window as
 * the prototype draws them (P/app.js `askchg`, P/ship.js claimModal, P/rec.js changesWindow / orderBody, P/portal.js composeWin). Made-up
 * data only. Written, not run (the Owner's rule: checks at the end).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

// ── S2-6 (walk 40; P/app.js `askchg`): "Ask for a change" — one sentence and three doors, no steps, no foot ───────────────────────────
describe('S2-6 — "Ask for a change": the design’s three doors (Change a line · Ask a question · Ask to cancel the order)', () => {
  const model = (over: Partial<AskChangeWindowModel> = {}): AskChangeWindowModel => ({ open: true, subtitle: 'Your order 14 · Race suits 2027', linesHref: recordHref('/p/BRAND-ALPHA', 'order-14', 'lines'), askHeld: null, cancelHeld: null, ...over })
  const draw = (over: Partial<AskChangeWindowModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(AskChangeBody, { model: model(over), actions: { onClose: () => undefined } }), locale)

  it('the sentence, then the three doors in the design’s order with their small lines; a link to THIS order's lines for "Change a line"', () => {
    const html = draw()
    const text = textOf(html)
    expect(text).toContain('The factory confirmed this order. So a change is an ask: the factory says yes or no. Nothing changes before that.')
    const order = ['Change a line', 'Pieces, material or sizes. Type the new value in the line.', 'Ask a question', 'Write to the factory in the chat of this order.', 'Ask to cancel the order', 'The factory answers. The order stays until then.']
    let at = -1
    for (const words of order) {
      const next = text.indexOf(words)
      expect(next, words).toBeGreaterThan(at)
      at = next
    }
    // This order's own Lines tab, never the list of orders.
    expect(html).toContain('href="/p/BRAND-ALPHA/orders/order-14?tab=lines"')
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
    expect(html).not.toContain('href="/p/BRAND-ALPHA/orders') // the held door is no link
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
    expect(page).toContain("linesHref: recordHref(frame.prefix, record.order.id, 'lines'),")
    expect(page).toContain("frame.ask({ type: 'SalesOrder', id: record.order.id, label: orderNameOf(record.order, locale, t) })")
    // held only for a preview or offline (Ask a question is every reader's)
    expect(page).toContain("ask: { held: preview ? t('held.preview') : offline ? t('held.offline') : null },")
    const view = read('./view/AskChangeWindow.tsx')
    expect(view).toContain('icon={ArrowLeftRight} tone="blue"')
    expect(view).not.toContain('footer=')
  })

  it('wall: the window names the customer’s own order only — never an office series, never another brand', () => {
    // Brand Beta's window (its own address) holds nothing of Brand Alpha
    const html = draw({ subtitle: 'Your order 3 · Beta jackets', linesHref: `/p/${BRAND_BETA.code}/orders/order-3?tab=lines` })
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
  // owr-s2-33: the portal reads the window as a reader outside (its words: "Report…", "Tell the factory")
  const draw = (over: Partial<ClaimWindowModel> = {}) => render(createElement(ReaderProvider, { reader: 'outside', children: createElement(ClaimWindowBody, { model: claimModel(over), actions: { onClose: () => undefined } }) }))

  // ds-controls PR-C (2026-12-19, the Owner: "not aligning with the Nexus design system"; pin moved): the card is the DS RadioCard with
  // the DS's own radio (was a hand-drawn one). PR-D: the design's order is the markup's — the icon tile (the RadioCard's `leading`)
  // first, the words, the DS radio last at the RIGHT (`markAt="end"`); the picked card (the RadioCard's `on`) filled; no CSS `order`.
  it('each card: the icon tile first, then the words, then the radio at the RIGHT; the picked card is filled', () => {
    const html = draw()
    expect(html).toMatch(/class="nds-radiocard on mark-end lead fw-pord-choice"><span class="rc-lead"><span class="fw-pord-choice-i" aria-hidden="true"><svg[\s\S]*?<\/span><\/span><span class="rc-body">[\s\S]*?<\/span><\/span><input type="radio" name="claim-kind" checked="" value="COMPLAINT"\/><\/label>/)
    expect(html).toMatch(/class="nds-radiocard mark-end lead fw-pord-choice"><span class="rc-lead">[\s\S]*?<input type="radio" name="claim-kind" value="RETURN"\/><\/label>/)
    expect(html).not.toContain('fw-pord-choice-r')
    const css = read('../../../lib/order-claim/claim-window.css') // owr-s2-33: the cards' rules live with the ONE window
    expect(css).not.toMatch(/\border:/)
    expect(css).toContain('.fw-pord-choice.on .fw-pord-choice-i { background: var(--nds-primary); color: var(--nds-text-inverse); }')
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
describe('M-49 / M-109 — the Lines tab’s Totals as the design', () => {
  it('Pieces · Lines · Charges · Total — no VAT row; the Total says the sum of the lines and the charges', () => {
    const tab = read('./view/LinesTab.tsx')
    expect(tab).not.toContain("t('look.totals.vat')")
    expect(tab).toContain('linesTotal !== null && chargesTotal !== null ? linesTotal + chargesTotal : null')
    expect(CATALOGUE.en['portal-orders']!['look.totals.vat']).toBeUndefined()
    expect(CATALOGUE.it['portal-orders']!['look.totals.vat']).toBeUndefined()
  })
})

// ── S2-8 (walk 60; P/files.js fileModal 'fask'): "Ask" carries its send icon ──────────────────────────────────────────────────────────
describe('S2-8 — "Ask the factory for a file…": Ask with the design’s send icon', () => {
  it('the window’s act names the Send icon', () => {
    expect(read('./view/DocumentsTab.tsx')).toContain("act={{ words: page('filesTab.ask.act'), icon: <Send size={14} aria-hidden />,")
  })
})

// ── C-P3 (P/ui.js orderTextCard): "The order as it was written" — files alone make the card; no text says so ───────────────────────────
describe('C-P3 — "The order as it was written": files alone make the card, "No text. Only a subject."', () => {
  it('a Sent order with only its files and a subject has the card, saying it has no text', () => {
    const card = textCardOf({ subject: 'Made-up: race suits', note: null, customLines: [], files: { references: [{ id: 'f-1', originalName: 'sketch.pdf' }] } } as never)
    expect(card).toEqual({ subject: 'Made-up: race suits', text: null, lines: [], files: [{ id: 'f-1', name: 'sketch.pdf' }] })
    // N32 (pin moved): the ONE message card says it, from the server's `message`.
    const message = { subject: 'Made-up: race suits', text: null, lines: [], sentAt: null, sentBy: null, files: [] }
    const text = (locale: 'en' | 'it') => textOf(render(createElement(MessageLook, { page: { message: { model: { door: 'portal', customer: null, factory: null, message, files: [], previews: {}, viewer: null, problem: false }, actions: {} } } }), locale))
    expect(text('en')).toContain('The order as it was written')
    expect(text('en')).toContain('No text. Only a subject.')
    expect(textCardOf({ note: null, customLines: [] })).toBeNull() // nothing written, no file: not "sent as text" (as before)
    expect(text('it')).toContain('Nessun testo. Solo un oggetto.')
  })
})

// ── M-7 / M-119 (P/rec.js storiesTable `CHG_KINDS`): What changed — the kind chips All · Asks · Lines · Dates · Design · Status ───────────
describe('M-7 — What changed: the design’s kind chips over the rows', () => {
  const row = (id: string, action: string) => ({ id, at: '2026-11-20T10:00:00.000Z', action, icon: 'pencil', who: { face: 'THE_FACTORY', name: null, departmentNo: null }, subject: { kind: 'ORDER', label: null }, from: null, to: null, reason: null })
  const rows = [row('r-1', 'LINE_CHANGED'), row('r-2', 'PROMISE_MOVED'), row('r-3', 'CONFIRMED'), row('r-4', 'FILE_ADDED')]
  const draw = (kinds: boolean) => render(createElement(ChangeLog, { model: { rows: rows as never, status: 'ready', more: 'none', departments: fixedDepartments((key) => key), kinds } }))

  it('each action has its kind (lines, dates, design and files, an ask answered, else status)', () => {
    expect(CHANGE_KINDS).toEqual(['all', 'asks', 'lines', 'dates', 'design', 'status'])
    expect(['LINE_CHANGED', 'PROMISE_MOVED', 'FILE_ADDED', 'FILE_ASKED', 'CHANGE_ACCEPTED', 'CONFIRMED', 'SHIPPED'].map(changeKindOf)).toEqual(['lines', 'dates', 'design', 'design', 'asks', 'status', 'status'])
  })

  it('the portal window shows the chips with their counts ("All 4" … "Asks 0" held); the office log without `kinds` shows none', () => {
    const text = textOf(draw(true))
    for (const words of ['All 4', 'Asks 0', 'Lines 1', 'Dates 1', 'Design 1', 'Status 1']) expect(text, words).toContain(words)
    expect(draw(false)).not.toContain('fw-clog-kinds')
    expect(read('./view/AsksChangesWindow.tsx')).toContain('<OrderChangeLog read={model.log} kinds')
    for (const locale of ['en', 'it'] as const) for (const key of ['label', 'all', 'asks', 'lines', 'dates', 'design', 'status', 'none']) expect(CATALOGUE[locale]['change-log']![`kind.${key}`], `${locale} ${key}`).toBeTruthy()
  })
})

// ── P10 (owr-s2-9b's contract; P/files.js:28 askRow + `fask|<order>|<ask>`): your own arrived ask — Accept · Ask again… (why) ───────────
describe('P10 — "Accept" and "Ask again…" on your own arrived file ask', () => {
  const ask = (over: Partial<PortalFileAsk> = {}): PortalFileAsk => ({ id: 'a-1', from: 'YOU', words: { en: 'Photos of the finished suit', it: 'Foto della tuta finita' }, dueOn: null, lateDays: 0, state: 'ARRIVED', version: 3, file: { id: 'f-1', name: 'suit-photos.zip' }, mayWithdraw: false, ...over })

  it('only the asker’s own ARRIVED ask with its version, for who may add files, never held', () => {
    expect(mayAnswerAsk(ask(), { ask: true }, null)).toBe(true)
    expect(mayAnswerAsk(ask({ state: 'OPEN' }), { ask: true }, null)).toBe(false)
    expect(mayAnswerAsk(ask({ from: 'FACTORY' }), { ask: true }, null)).toBe(false) // the factory's ask to you: you upload, you do not accept
    expect(mayAnswerAsk(ask({ version: undefined }), { ask: true }, null)).toBe(false)
    expect(mayAnswerAsk(ask(), { ask: false }, null)).toBe(false)
    expect(mayAnswerAsk(ask(), { ask: true }, 'A preview cannot change anything.')).toBe(false)
  })

  it('the calls: accept { version } and ask-again { version, why } on the ask, each with its key', async () => {
    const posts: Array<{ path: string; body: unknown; key: unknown }> = []
    const api = { post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => (posts.push({ path, body: options.body, key: options.idempotencyKey }), { ask: { id: 'a-1', version: 4 } }) } as unknown as ApiClient
    await acceptFileAsk(api, 'a-1', { version: 3 }, 'k-1')
    await askFileAgain(api, 'a-1', { version: 3, why: 'The logo is cut off on the left' }, 'k-2')
    expect(posts).toEqual([
      { path: '/portal/file-asks/a-1/accept', body: { version: 3 }, key: 'k-1' },
      { path: '/portal/file-asks/a-1/ask-again', body: { version: 3, why: 'The logo is cut off on the left' }, key: 'k-2' },
    ])
    expect(ASK_AGAIN_WHY_MAX).toBe(200)
  })

  it('the row draws Accept · Ask again… (mine); the window asks "Why? What must be different?" with the design’s words', () => {
    const tab = read('./view/DocumentsTab.tsx')
    expect(tab).toContain("<Check size={14} aria-hidden /> {page('filesTab.ask.accept')}")
    expect(tab).toContain("<Undo2 size={14} aria-hidden /> {page('filesTab.ask.again')}")
    expect(tab).toContain('icon={Undo2} tone="yellow" title={page(\'filesTab.again.title\')}')
    const en = CATALOGUE.en['portal-order-page']!
    expect([en['filesTab.ask.accept'], en['filesTab.ask.again'], en['filesTab.again.title'], en['filesTab.again.why'], en['filesTab.again.note']]).toEqual(['Accept', 'Ask again…', 'Ask again', 'Why? What must be different?', 'The factory reads these words. The file that came stays as a version.'])
    for (const key of ['filesTab.ask.accept', 'filesTab.ask.again', 'filesTab.ask.accepted', 'filesTab.ask.acceptFailed', 'filesTab.ask.againDone', 'filesTab.ask.accepting', 'filesTab.again.title', 'filesTab.again.why', 'filesTab.again.whyPh', 'filesTab.again.needWhy', 'filesTab.again.note', 'filesTab.again.act', 'filesTab.again.failed']) expect(CATALOGUE.it['portal-order-page']![key], key).toBeTruthy()
  })
})
