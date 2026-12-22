import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { canOf, MANUAL_PREVIEW, TODAY } from './_demo/fixtures'
import { hasMadeToMeasure, promiseProblemOf } from './draft/confirm-model'
import { lateQuestionsOf } from './draft/use-confirm-order'
import { confirmHeld } from './new/new-model'

/**
 * owr-s2-ov2a (design/finish-audit-2026-12-03 BLOCKS A8, A12, A14 + S4's A20 / A21 on the typed order; the override kit) — the web:
 *   the Confirm window   "No date yet" (A14: no promised day sent; a past day still stops), "Confirm as order" beside the quote act
 *                        of a custom-size row (A12), and a refusal of warnings only opens the ONE "Do it anyway…" window that sends
 *                        the SAME body again with `override` (a new idempotency key: another body) — both hosts, one hook
 *   the typed New order  problems that may all be passed never hold "Confirm order"; its 409 opens the same window
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string) => JSON.parse(read(path)) as Record<string, any>
const LOCALES = ['en', 'it'] as const
const flow = (locale: (typeof LOCALES)[number]) => createTranslator(locale, catalogueFor(locale, 'order-record-flow', 'office'))

describe('owr-s2-ov2a A14: "No date yet" in the Confirm window', () => {
  it('no day is sent and the empty day does not stop it; without it the empty and the past day stop as before', () => {
    expect(promiseProblemOf('', TODAY, true)).toBeNull()
    expect(promiseProblemOf('', TODAY)).toBe('cf.promiseEmpty')
    expect(promiseProblemOf('2026-10-01', TODAY)).toBe('cf.promisePast')
    const hook = read('./draft/use-confirm-order.ts')
    expect(hook).toContain('promiseDate: now.noDate ? null : now.promise.trim()')
    expect(hook).toContain('onNoDate: (on) => setState((now) => (now ? { ...now, noDate: on } : now))')
    const view = read('./draft/view/ConfirmOrderWindowView.tsx')
    // Pin moved (PR-3, B8): the window says the day's problem once touched — promiseSaidOf passes `noDate` on to promiseProblemOf.
    expect(view).toContain('const promiseSaid = promiseSaidOf(confirm, model.today)')
    expect(read('./draft/confirm-model.ts')).toContain('state.touched ? promiseProblemOf(state.promise, today, state.noDate) : null')
    expect(read('./draft/view/ConfirmQuestions.tsx')).toContain("<Checkbox checked={noDate} onChange={(event) => onNoDate?.(event.target.checked)} label={f('cf.noDate')} />")
  })
})

describe('a made-to-measure row: an order at once, "As a quote" beside it', () => {
  it('the same body goes as an order or as a quote; the quote is offered only where such a row stands', () => {
    expect(hasMadeToMeasure([{ madeToMeasure: true }, { madeToMeasure: false }])).toBe(true)
    expect(hasMadeToMeasure([{ madeToMeasure: false }])).toBe(false)
    const view = read('./draft/view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('hasMadeToMeasure(lines.asks) && model.mayQuote !== false')
    expect(view).toContain("{f('cf.asQuote')}")
    const hook = read('./draft/use-confirm-order.ts')
    expect(hook).toContain("onSend: () => onSend('ORDER'),")
    expect(hook).toContain("onSendAsQuote: () => onSend('QUOTE'),")
  })
})

describe('owr-s2-ov2a A8 / A12: the ONE "Do it anyway…" window over the Confirm window', () => {
  it('a 409 whose every issue may be passed is its warnings; a hard stop (TOO_MANY_LINES) stays a refusal', () => {
    const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)
    const warnings = refusal([
      { path: 'override/SIZES_NOT_TOTAL', message: 'Line 3: the sizes do not add up to the total asked.' },
      { path: 'override/MTM_AS_ORDER', message: 'Line 2 is made to measure.' },
    ])
    expect(overrideWarningsOf(warnings)?.map((warning) => warning.code)).toEqual(['SIZES_NOT_TOTAL', 'MTM_AS_ORDER'])
    expect(overrideWarningsOf(refusal([{ path: 'check/TOO_MANY_LINES', message: 'At most 200 lines.' }, { path: 'override/SIZES_NOT_TOTAL', message: 'x' }]))).toBeNull()
  })
  it('a stop that comes only with the press joins the questions of the same window; answered and refused again, it is a refusal', () => {
    const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)
    const all = refusal([{ path: 'override/ADDRESS_LATER', message: 'No address.' }, { path: 'override/PARTY_BLOCKED', message: 'Blocked.' }, { path: 'check/CREDIT_STOP', message: 'No.' }])
    expect(lateQuestionsOf(all, [])?.map((question) => question.answer)).toEqual(['TICK', 'WORDS', 'STOP'])
    expect(lateQuestionsOf(all, ['PARTY_BLOCKED'])).toBeNull()
    expect(lateQuestionsOf(refusal([]), [])).toBeNull()
    // Both hosts draw the same view through the same hook; each send a new idempotency key for another body.
    expect(read('./draft/view/OfficeDraftView.tsx')).toContain('<ConfirmOrderWindowView model={{ record, confirm: model.confirm')
    expect(read('./draft/ConfirmOrderWindow.tsx')).toContain('confirmDraft(api, requestId, { version: recordRef.current?.request.version ?? 0, ...body })')
    expect(read('./draft/api.ts')).toContain('export const confirmDraft = (api: ApiClient, id: string, body: ConfirmBody, idempotencyKey: string = newIdempotencyKey())')
    expect(read('./draft/OfficeDraftPage.tsx')).toContain("keyFor('confirm', { id: current.request.id, body })")
    expect(read('./draft/api.ts')).toContain('override?: OverrideInput')
  })
  it('every new word in English and Italian (the custom-size row names both ways)', () => {
    for (const locale of LOCALES) {
      const f = flow(locale)
      for (const key of ['cf.noDate', 'cf.noDateHint', 'cf.asQuote', 'cf.promiseEmpty']) expect(f(key), `${locale} ${key}`).not.toBe(key)
      expect(json(`../../../../messages/${locale}/order-draft.json`).cf.quote, locale).toMatch(locale === 'en' ? /as a quote, or as an order/ : /come preventivo, o come ordine/)
    }
  })
})

describe('owr-s2-ov2a: the typed New order — S4’s BELOW_MINIMUM / A20 never hold "Confirm order"; its 409 asks why', () => {
  const draft = { lines: [{ key: 'a', lineId: null, styleId: 's1', colourwayId: 'c1', sizes: { '48': 2 }, price: '', locked: false }], requestedDate: '', promiseDate: '', internalNote: '' }
  const preview = (problems: { path: string; message: string }[]) => ({ phase: 'ready' as const, value: { ...MANUAL_PREVIEW, ok: false, order: null, problems }, problem: null })
  it('problems that may all be passed leave the button free; one that may not holds it as before', () => {
    expect(confirmHeld({ can: canOf('sales'), draft, preview: preview([{ path: 'override/BELOW_MINIMUM', message: 'Below the minimum of 10.' }, { path: 'override/SIZE_NOT_IN_RANGE', message: 'Size 56 is not in the range.' }]), today: TODAY, busy: false })).toBeNull()
    expect(confirmHeld({ can: canOf('sales'), draft, preview: preview([{ path: 'override/BELOW_MINIMUM', message: 'x' }, { path: 'body/lines/0/unitPrice', message: 'Type its price.' }]), today: TODAY, busy: false })?.key).toBe('newOrder.held.problems')
    expect(confirmHeld({ can: canOf('sales'), draft, preview: preview([]), today: TODAY, busy: false })?.key).toBe('newOrder.held.problems')
  })
  it('the editor opens the window on the 409, sends the same order with the reason and a new key; both frames draw it', () => {
    const editor = read('./new/NewOrderEditor.tsx')
    expect(editor).toContain('const warnings = overrideWarningsOf(error)')
    expect(editor).toContain('if (override) confirmKey.current = newIdempotencyKey()')
    expect(editor).toContain('...(override ? { override } : {})')
    expect(editor).toContain('onConfirmAnyway: (override) => void confirm(override)')
    const view = read('./new/view/NewOrderView.tsx')
    expect(view).toContain("act={{ words: t('newOrder.confirm'), run: (override) => actions?.onConfirmAnyway?.(override), busy: model.busy }}")
    expect(view.match(/\{anyway\}/g)).toHaveLength(2)
    expect(read('./api.ts')).toContain('override?: OverrideInput\n}')
  })
})
