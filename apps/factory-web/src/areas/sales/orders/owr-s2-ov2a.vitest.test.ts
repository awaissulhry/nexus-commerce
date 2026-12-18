import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { canOf, MANUAL_PREVIEW, TODAY } from './_demo/fixtures'
import { confirmAsOf, promiseProblemOf } from './draft/confirm-model'
import { passedSoFar } from './draft/use-confirm-order'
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
    expect(view).toContain("disabled={confirm.noDate}")
    expect(view).toContain("<Checkbox checked={confirm.noDate} onChange={(event) => actions?.onNoDate?.(event.target.checked)} label={f('cf.noDate')} />")
  })
})

describe('owr-s2-ov2a A12: "Confirm as order" beside the quote act of a custom-size row', () => {
  it('a custom-size row still opens as a quote; the second act sends the same body as an ORDER (the server asks why: MTM_AS_ORDER)', () => {
    expect(confirmAsOf([{ madeToMeasure: true }, { madeToMeasure: false }])).toBe('QUOTE')
    const view = read('./draft/view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('<Button variant="secondary" heldReason={actHeld} onClick={() => actions?.onSendAsOrder?.()}>')
    expect(view).toContain("{f('cf.asOrder')}")
    expect(view.indexOf('beside={')).toBeGreaterThan(view.indexOf("act={{ words: quote ? t('cf.goQuote') : f('lm.confirm.act')"))
    const hook = read('./draft/use-confirm-order.ts')
    expect(hook).toContain("onSendAsOrder: () => onSend('ORDER'),")
    expect(hook).toContain('...(as ? { as } : {})')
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
  it('the hook keeps the body it sent; the window’s act sends it again with the reason; the window is the kit’s ONE, its act the Confirm’s own', () => {
    const hook = read('./draft/use-confirm-order.ts')
    expect(hook).toContain('const warnings = overrideWarningsOf(error)')
    // Pins moved (PR-3, A5): the window keeps what its send passed, and its act sends every code passed so far in this Confirm.
    expect(hook).toContain('anyway: warnings ? { warnings, ...confirm, passed: override ?? null } : null')
    expect(hook).toContain('if (asked && !latest.current.state?.busy) run({ body: asked.body, sent: asked.sent }, passedSoFar(asked.passed, override))')
    const view = read('./draft/view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('<DoItAnywayWindow')
    expect(view).toContain("act={{ words: anyway?.body.as === 'QUOTE' ? t('cf.goQuote') : f('lm.confirm.act'), run: (override) => actions?.onAnyway?.(override), busy: confirm.busy }}")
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
      for (const key of ['cf.noDate', 'cf.noDateHint', 'cf.asOrder', 'cf.promiseEmpty']) expect(f(key), `${locale} ${key}`).not.toBe(key)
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

/**
 * PR-3 (A5; the hard review's claim 3) — the Confirm windows went round for ever: the server plans again from the body alone, and a window
 * sent only ITS codes. Window 1 asked SIZE_NOT_OFFERED; passed, the product was fixed and the plan met PRICE_TO_FOLLOW (window 2); window 2
 * sent PRICE_TO_FOLLOW alone, so the plan met window 1's stop again. Now each window sends every code passed so far in this Confirm.
 */
describe('PR-3 (A5): a second window keeps the first window’s codes; the order is made after the windows', () => {
  // The server as the review traced it: stateless; the price stop only once the size stop is passed (its product fixed first).
  const plan = (codes: readonly string[]): string[] => (!codes.includes('SIZE_NOT_OFFERED') ? ['SIZE_NOT_OFFERED'] : !codes.includes('PRICE_TO_FOLLOW') ? ['PRICE_TO_FOLLOW'] : [])
  const press = (send: (passed: OverrideInput | null, window: OverrideInput) => OverrideInput) => {
    const sent: string[][] = []
    let passed: OverrideInput | null = null
    let asked = plan([]) // the act's own press: no override
    for (let window = 1; asked.length > 0 && window <= 6; window += 1) {
      passed = send(passed, { reason: `Made-up reason ${window}`, codes: asked })
      sent.push([...passed.codes])
      asked = plan(passed.codes)
    }
    return { sent, made: asked.length === 0 }
  }
  it('two windows, then the order is made — the second send names both codes', () => {
    expect(press(passedSoFar)).toEqual({ sent: [['SIZE_NOT_OFFERED'], ['PRICE_TO_FOLLOW', 'SIZE_NOT_OFFERED']], made: true })
  })
  it('the old send (this window’s codes only) never got there: the windows went round', () => {
    expect(press((_, window) => window).made).toBe(false)
  })
  it('the first window sends its own; the reasons typed go each once, the newest alone when together too long; at most 20 codes', () => {
    const first = { reason: 'Size agreed on the phone.', codes: ['SIZE_NOT_OFFERED'] }
    expect(passedSoFar(null, first)).toBe(first)
    expect(passedSoFar(first, { reason: ' Price later. ', codes: ['PRICE_TO_FOLLOW'] })).toEqual({ reason: 'Size agreed on the phone. · Price later.', codes: ['PRICE_TO_FOLLOW', 'SIZE_NOT_OFFERED'] })
    expect(passedSoFar(first, { reason: 'Size agreed on the phone.', codes: ['SIZE_NOT_OFFERED'] })).toEqual(first)
    const long = { reason: 'x'.repeat(400), codes: ['A1'] }
    expect(passedSoFar(long, { reason: 'y'.repeat(200), codes: ['B1'] }).reason).toBe('y'.repeat(200))
    const many = { reason: 'Many.', codes: Array.from({ length: 20 }, (_, index) => `OLD_${index}`) }
    const next = passedSoFar(many, { reason: 'More.', codes: ['NEW_ONE'] })
    expect(next.codes).toHaveLength(20)
    expect(next.codes[0]).toBe('NEW_ONE')
  })
  it('the hook: the act’s own press starts fresh (no override); a window’s act sends what was passed with its own', () => {
    const hook = read('./draft/use-confirm-order.ts')
    expect(hook).toContain("run({ body: { ...body, ...(as ? { as } : {}), promiseDate: now.noDate ? null : now.promise.trim() }, sent })")
    expect(hook).toContain('passedSoFar(asked.passed, override)')
  })
})
