import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { AMEND_PREVIEW, order } from '../_demo/fixtures'
import type { AmendPreview } from '../api'
import { autoReasonOf, customerLocaleOf, customerQuestionOf, feeProblem, savedNotice } from './lines-draft'
import { AUTOMATIC_REASONS } from '@nexus/factory-domain/sales/amendments/reasons'
import type { ReviewState } from './lines-tab-model'
import { lineHasOpenAskWords } from '@nexus/factory-domain/sales/change-requests/line-fields'
import { ApiError } from '../../../../lib/api/errors'
import { overrideOf, overrideWarningsOf } from '../../../../lib/window-shell/override'
import { ReviewSave, type ReviewLine } from './view/lines/ReviewSave'

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place (as lines-held.vitest.test.ts does).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) => (open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), children as never, footer as never) : null)
  return { ...actual, Modal }
})

/**
 * F-OL-03 (Order LINES lane; 10-design-tab §11, §12, §15): the ONE Review window (Why optional, ONE tick, no money for Sales — not even which way the total moved), the notice after a
 * save, and the container's wiring (only my changed lines sent, the ask after a ticked save, a 409 said inside the window). Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const production = order('IN_PRODUCTION')
const rows: ReviewLine[] = [
  { key: 'a', what: 'Line 10 · Giacca pelle demo · 50', field: 'Pieces', before: '2', after: '3' },
  { key: 'b', what: 'Line 20 · Giacca pelle demo · 52', field: 'Pieces', before: '2', after: 'Removed' },
]
const NAMES = () => null
const preview = (over: Partial<AmendPreview> = {}): AmendPreview => ({ ...AMEND_PREVIEW, ok: true, problems: [], amountChanges: true, totalUp: true, ...over })
const review = (over: Partial<ReviewState> = {}): ReviewState => ({ phase: 'ready', key: 'k', preview: preview(), problem: null, words: '', ask: null, tell: { words: '' }, extraOutcome: null, fee: '', changedMeanwhile: false, ...over })

describe('F-OL-03: the notice after a save and the fee of a priced change', () => {
  it('"Saved · WO changed · waiting for production" and "the customer is asked" — never an amendment number or an amount', () => {
    expect(savedNotice({ applied: [], waiting: [] }, null)).toEqual({ key: 'save.done.plain', params: {} })
    // F-OC-304: where the ask really went — by e-mail, or in the portal only — said once it went.
    expect(savedNotice({ applied: [{ changeId: 'c', workOrderId: 'w', number: 'WO-00021', route: 'APPLY_TO_DRAFT' as never, reprint: false }], waiting: [] }, 'email', 'Brand Alpha')).toEqual({ key: 'changesTab.saved.changedEmail', params: { changed: 'WO-00021', customer: 'Brand Alpha' } })
    expect(savedNotice({ applied: [], waiting: [] }, 'portal', 'Brand Alpha')).toEqual({ key: 'changesTab.saved.plainPortal', params: { customer: 'Brand Alpha' } })
    expect(savedNotice({ applied: [], waiting: [] }, 'afterYes', 'Brand Alpha')).toEqual({ key: 'changesTab.saved.plainAfterYes', params: { customer: 'Brand Alpha' } })
    const both = savedNotice({ applied: [{ changeId: 'c', workOrderId: 'w', number: null, route: 'APPLY_TO_DRAFT' as never, reprint: false }], waiting: [{ changeId: 'd', workOrderId: 'v', number: 'WO-00022', words: { it: 'x', en: 'x' } }] }, null)
    expect(both).toEqual({ key: 'save.done.both', params: { changed: 'WO-…', waits: 'WO-00022' } })
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      for (const which of ['plain', 'changed', 'waits', 'both']) {
        expect(t(`save.done.${which}`, { changed: 'WO-1', waits: 'WO-2' }), `${locale} ${which}`).not.toMatch(/save\.done|\{/)
        for (const reach of ['Email', 'Portal']) expect(t(`changesTab.saved.${which}${reach}`, { changed: 'WO-1', waits: 'WO-2', customer: 'Brand Alpha' }), `${locale} ${which}${reach}`).not.toMatch(/changesTab|\{/)
      }
    }
  })

  it('a reason nobody typed (the server\'s automatic words, ol-s1) is said in the reader\'s words; a typed one as typed', () => {
    expect(autoReasonOf(AUTOMATIC_REASONS.amend)).toEqual({ key: 'lines.autoReason.amend' })
    expect(autoReasonOf(AUTOMATIC_REASONS.close)).toEqual({ key: 'lines.autoReason.close' })
    expect(autoReasonOf('Il cliente vuole due giacche in più.')).toBeNull()
    expect(autoReasonOf(null)).toBeNull()
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      for (const kind of Object.keys(AUTOMATIC_REASONS)) expect(t(`lines.autoReason.${kind}`), `${locale} ${kind}`).not.toBe(`lines.autoReason.${kind}`)
    }
  })

  it('a change fee may be empty or 0 (B-OL-016), at most 2 decimals', () => {
    expect(feeProblem('')).toBe(false)
    expect(feeProblem('0')).toBe(false)
    expect(feeProblem('25,50')).toBe(false)
    expect(feeProblem('2,555')).toBe(true)
    expect(feeProblem('-1')).toBe(true)
  })
})

describe('F-OL-03: Review and save — one window, the money wall, ONE tick, Why optional', () => {
  // owr-s2-42 item 4 (pins moved to the design's window, prototype rec.js:392-405 leReviewModal): no `portalGone` (the conversation tick
  // left the window), the table Line · what / Before / After, "Why (if you want)" ONE box, foot Cancel · Discard · Save changes.
  const draw = (seesPrices: boolean, over: Partial<ReviewState> = {}, locale: 'en' | 'it' = 'en') => render(createElement(ReviewSave, { order: seesPrices ? production : { ...production, netAmount: undefined, vatAmount: undefined, grossAmount: undefined }, rows, labelOf: NAMES, review: review(over), seesPrices, freeze: null, saving: false }), locale)

  it('the Owner: the table of what changes, Total before / after / Difference, Why (if you want), the tick on (the total goes up)', () => {
    const text = textOf(draw(true))
    for (const words of ['Review and save', 'Line · what', 'Before', 'After', 'Giacca pelle demo · 50', 'applies now', 'Removed', 'Total before', 'Total after', 'Difference', 'Why (if you want)', 'Ask the customer to accept the new order', 'The customer gets a line in the chat and one button: Accept.', 'Words for the customer (if you want)', 'Cancel', 'Discard', 'Save changes']) expect(text, words).toContain(words)
    expect(draw(true)).toMatch(/<input(?=[^>]*type="checkbox")(?=[^>]*checked="")[^>]*>/)
    // the design's ONE Why box: no quick picks, no "What changes" list, no Production section, no "Back"
    for (const gone of ['Customer asked', 'Our mistake', 'What changes', 'No work orders yet', 'Back']) expect(text, gone).not.toContain(gone)
  })

  it('Sales: no amount, no currency, never which way (the design draws no money block for them); the tick on whenever the amount changes', () => {
    const html = draw(false, { preview: preview({ totalUp: undefined }) })
    const text = textOf(html)
    expect(text).not.toContain('Total before')
    expect(text).not.toMatch(/€|EUR|goes up|goes down/)
    expect(text).not.toMatch(/\d+[.,]\d{2}/)
    expect(html).toMatch(/<input(?=[^>]*type="checkbox")(?=[^>]*checked="")[^>]*>/)
  })

  it('reading: Save changes held "Working out what changes…"; someone saved meanwhile: said at the top (en, it)', () => {
    expect(draw(true, { phase: 'reading', preview: null })).toContain('aria-description="Working out what changes…"')
    expect(textOf(draw(true, { changedMeanwhile: true }))).toContain('The order changed meanwhile: your changes are kept, the rest is new. Check again.')
    expect(textOf(draw(true, { changedMeanwhile: true }, 'it'))).toContain("L'ordine è cambiato nel frattempo")
  })

  it('every new word exists in both languages (no key on screen)', () => {
    for (const locale of LOCALES) {
      const html = draw(true, {}, locale)
      expect(html).not.toMatch(/\b(?:review|save|lines|lineMenu)\.[a-zA-Z.]+/)
    }
  })
})

describe('F-OL-03: the container — only my changes sent, the ask after a ticked save, a 409 said in the window, two people', () => {
  it('the sources say it', () => {
    const hook = read('./lines/use-office-lines.ts')
    expect(hook).toContain('const rest = { version: value.version, ...bodyOf(sent),')
    // owr-ov-b2 (BLOCKS B45): the same ask, and the kit's reason when "Change anyway" sends it again.
    expect(hook).toContain('await applyAmendment(api, orderId, { ...rest, askCustomer: ask }, idempotency)')
    expect(hook).toContain('...(override ? { override } : {}) }')
    // F-OC-201 (R1, L5): flipped — the ask was made on the ORDER (`recordType: 'SalesOrder'`), which the server refuses ("A revised order
    // is asked on SalesOrderAmendment."), and a priced change asked nobody. Now ONE helper asks on the revision the save made, a plain
    // change with the tick and a priced change always.
    expect(hook).not.toContain("recordType: 'SalesOrder'")
    expect(hook).toContain('const target = askTargetOf(done)')
    // F-OC-304: the ask is awaited (it never throws: a failure is its own banner) so the notice says where it went.
    expect(hook).toContain('const reach = ask && target ? await askCustomer(target, customerQuestionOf(value, question), value) : null')
    expect(hook).toContain("savedNotice(done.workOrders, reach?.reach ?? null, value.party?.legalName ?? '')")
    expect(hook).toContain('const reach = await askRevisedOrder(api, value, amendmentId, question, { quotes: can.viewQuotes })')
    // F-OC fx4: "Ask again" when the first ask did go (one open ask per revision, 409 conflict) says so — no failure, no new door.
    expect(hook).toContain("if (isApiError(error) && error.code === 'conflict') {")
    expect(hook).toContain("words: { key: 'changesTab.saved.askedAlready', params: { customer: value.party?.legalName ?? '' } }")
    for (const locale of LOCALES) expect(createTranslator(locale, messagesFor(locale, ['orders']).orders!)('changesTab.saved.askedAlready', { customer: 'Brand Alpha' }), locale).not.toMatch(/changesTab|\{/)
    expect(read('./revised-order-ask.ts')).toContain("recordType: 'SalesOrderAmendment'")
    expect(hook).toContain("words.key === 'problem.write.moved' ? { ...known, changedMeanwhile: true } : { ...known, problem: words }")
    expect(hook).toContain('const rebased = rebaseTyped(typedNow.current, { order: before, rows: rowsOf(before) }, { order, rows: rowsOf(order) })')
    // What was typed goes before the answered order lands: my own save is never "rebased".
    const sent = hook.slice(hook.indexOf('const save = ('))
    expect(sent.indexOf('discard()')).toBeLessThan(sent.indexOf('return done.order'))
    const container = read('./OrderRecord.tsx')
    expect(container).toContain('const officeLines = useOfficeLines({')
    expect(container).toContain('linesTab: officeLines.model, // F-OL-03')
    const tab = read('./view/LinesTab.tsx')
    // owr-s2-42 item 4 (pin moved): + the order's subject for the design's head.
    expect(tab).toContain('<ReviewSave order={order} subject={model.flow?.subject ?? null} rows={reviewRows()}')
    // ⌘S opens the same window from the grid's bar (both doors' ONE bar).
    expect(tab).toContain('onReview={() => void openReview()}')
  })
})

// ---- F-OL-08 (Order LINES lane): the customer reads the default question in THEIR language, in the portal's words ----
describe('F-OL-08: the REVISED_ORDER question — the words typed, else the default in the order\'s language (the portal\'s "voi")', () => {
  it('none typed: the order\'s language, whatever the office person reads; typed: as typed', () => {
    const italian = customerQuestionOf({ language: 'it', number: 'SO-2026-0088' }, '   ')
    expect(italian).toBe("Controllate le modifiche all'ordine SO-2026-0088 e accettate il nuovo ordine.")
    // The portal's register (voi), never the office's "tu".
    expect(italian).not.toMatch(/\b(?:Controlla|accetta)\b/)
    expect(customerQuestionOf({ language: 'en', number: 'SO-2026-0088' }, '')).toBe('Please check the changes to order SO-2026-0088 and accept the new order.')
    // A language the portal does not speak: Italian, as the ask itself is sent.
    expect(customerLocaleOf({ language: 'de' })).toBe('it')
    expect(customerQuestionOf({ language: 'en', number: 'SO-2026-0088' }, ' Le nuove taglie vanno bene? ')).toBe('Le nuove taglie vanno bene?')
  })

  it('the window sends only what was typed; the container picks the default in the customer\'s language and sends that language', () => {
    const review = read('./view/lines/ReviewSave.tsx')
    expect(review).toContain('question: review.tell.words.trim() })')
    expect(review).not.toContain("t('review.question'")
    const hook = read('./lines/use-office-lines.ts')
    expect(hook).toContain('customerQuestionOf(value, question)')
    // owr-s2-42 (the S2 lead's review; prototype rec.js leSave `say(id, words || …)` only when the tick is on): the words go with the ask
    // ONLY — no second message in the order's conversation (the window has no conversation tick), so nothing of that path is left.
    expect(hook).not.toMatch(/tellCustomer|postPortalReplyKeyed|portalGone|tickOn|tellHeld/)
    expect(read('./lines-tab-model.ts')).not.toMatch(/portalGone|chosen: boolean/)
    // the words box takes words only while the ask is on (nothing else would carry them)
    expect(review).toContain('disabled={!ask}')
    // F-OC-201 (W2): the ask moved to the ONE helper on the revision — it sends the order's language.
    expect(read('./revised-order-ask.ts')).toContain('language: customerLocaleOf(order),')
  })
})
// ---- end F-OL-08

describe('s2-lines-tabs: an office change of a line the customer\'s change waits on (409 LINE_HAS_OPEN_ASK) is never a stop', () => {
  const refused = new ApiError('conflict', 409, 'conflict', 'made up', null, [{ path: 'override/LINE_HAS_OPEN_ASK', message: lineHasOpenAskWords([20, 10]).en }])

  it('the Review window\'s Save opens the ONE window: what waits, a reason, "Save changes" — in the reader\'s language', () => {
    const warnings = overrideWarningsOf(refused)
    expect(warnings).toEqual([{ code: 'LINE_HAS_OPEN_ASK', words: lineHasOpenAskWords([10, 20]).en }])
    expect(overrideOf(warnings!, ' agreed on the phone ')).toEqual({ reason: 'agreed on the phone', codes: ['LINE_HAS_OPEN_ASK'] })
    for (const [locale, title] of [['en', 'Do it anyway?'], ['it', 'Procedere comunque?']] as const) {
      const text = textOf(render(createElement(ReviewSave, { order: production, rows, labelOf: NAMES, review: review({ anyway: { warnings: warnings!, question: '' } }), seesPrices: true, freeze: null, saving: false }), locale))
      expect(text, locale).toContain(title)
      expect(text, locale).toContain(lineHasOpenAskWords([10, 20])[locale])
    }
  })

  it('both hosts send the SAME save again with the reason — the plain change and the priced one', () => {
    const [tab, sheet] = ['./lines/use-office-lines.ts', '../list/office-sheet/windows/ReviewChangeWindow.tsx'].map(read) as [string, string]
    for (const source of [tab, sheet]) expect(source).toContain('const warnings = overrideWarningsOf(error)')
    const body = (source: string, call: string) => source.slice(source.indexOf(`await ${call}`)).split('\n')[0]
    for (const call of ['applyAmendment(api,', 'applyPricedChange(api,']) {
      expect(body(sheet, call), call).toContain('...(override ? { override } : {})')
      // The tab has one body for both (`rest`): what is typed, the reason, the cut pieces' outcome and the kit's reason.
      expect(body(tab, call), call).toContain('...rest')
    }
  })
})
