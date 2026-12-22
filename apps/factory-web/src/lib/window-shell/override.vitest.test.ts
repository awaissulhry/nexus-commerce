import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/errors'
import { CATALOGUE } from '../i18n/messages'
import { SIZE_ON_LINE_ONLY, sizeOnLineOnlyWords } from '@nexus/factory-domain/sales/other-products/custom-size'
import { OWN_DESIGN_COMPLETED, ownDesignWords } from '@nexus/factory-domain/sales/other-products/own-design'
import { SIZE_NOT_NAMED, sizeNotNamedWords } from '@nexus/factory-domain/sales/other-products/size-not-named'
import { poNumberProblem, poNumberWords } from '@nexus/factory-domain/parties/company-terms/terms'
import { overrideOf, overrideWarningsOf, reasonReady, warningWordsIn } from './override'
import { WINDOW_SHELL_NS } from './words'

/** owr-b-61 — the override kit's web side: the ONE "Do it anyway…" window. */
const refusal = (status: number, issues: { path: string; message: string }[]) => new ApiError('conflict', status, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)

describe('owr-b-61: which refusal opens "Do it anyway…"', () => {
  it('a 409 whose every issue is override/<CODE> → its warnings', () => {
    expect(overrideWarningsOf(refusal(409, [{ path: 'override/ORDER_NO_PRICE', message: 'No price (made-up).' }, { path: 'override/ORDER_LATE', message: 'Late (made-up).' }]))).toEqual([
      { code: 'ORDER_NO_PRICE', words: 'No price (made-up).' },
      { code: 'ORDER_LATE', words: 'Late (made-up).' },
    ])
  })
  it('a hard stop in it, another status, no issue or another error → null (the refusal as today)', () => {
    expect(overrideWarningsOf(refusal(409, [{ path: 'override/ORDER_NO_PRICE', message: 'x' }, { path: 'check/WALL_BRAND', message: 'y' }]))).toBeNull()
    expect(overrideWarningsOf(refusal(400, [{ path: 'override/ORDER_NO_PRICE', message: 'x' }]))).toBeNull()
    expect(overrideWarningsOf(refusal(409, []))).toBeNull()
    expect(overrideWarningsOf(refusal(409, [{ path: 'override/', message: 'x' }]))).toBeNull()
    expect(overrideWarningsOf(new Error('boom'))).toBeNull()
  })
  it('the reason (3 characters, trimmed) and what the act sends again', () => {
    expect(reasonReady(' ab ')).toBe(false)
    expect(reasonReady(' abc ')).toBe(true)
    expect(overrideOf([{ code: 'ORDER_NO_PRICE', words: 'x' }, { code: 'ORDER_LATE', words: 'y' }], '  Urgent  ')).toEqual({ reason: 'Urgent', codes: ['ORDER_NO_PRICE', 'ORDER_LATE'] })
  })
})

describe('owr-b-61: the window (pins) and its words', () => {
  it('the warnings, the reason box, the act\'s OWN button held until a reason', () => {
    const view = readFileSync(new URL('./view/DoItAnywayWindow.tsx', import.meta.url), 'utf8')
    expect(view).toContain("act={{ words: act.words, onAct: () => (ready ? act.run(overrideOf(warnings, reason)) : undefined), held: ready ? null : t('override.reasonFirst'), busy: act.busy ?? false }}")
    expect(view).toContain('<Banner tone="warning" title={t(\'override.lead\')}>')
    expect(view).toContain('<Textarea rows={3} maxLength={OVERRIDE_REASON.max} value={reason}')
  })
  it('every word in English and Italian', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['title', 'lead', 'reason', 'reasonHint', 'reasonFirst']) expect(CATALOGUE[locale][WINDOW_SHELL_NS]?.[`override.${key}`], `${locale} ${key}`).toBeTruthy()
  })
})

describe('a warning in the reader\'s language', () => {
  it('says a custom size of an order line, a design completed and a size no words name in Italian before anyone goes on; any other warning as the API says it', () => {
    const words = sizeOnLineOnlyWords('SEED-JKT-01', [{ asked: '58', madeAs: '56' }])
    expect(warningWordsIn({ code: SIZE_ON_LINE_ONLY, words: words.en }, 'it')).toBe(words.it)
    expect(warningWordsIn({ code: SIZE_ON_LINE_ONLY, words: words.en }, 'en')).toBe(words.en)
    const design = ownDesignWords([{ code: 'VIO-482913', colours: ['Nero'], sizes: ['54'] }])
    expect(warningWordsIn({ code: OWN_DESIGN_COMPLETED, words: design.en }, 'it')).toBe(design.it)
    const size = sizeNotNamedWords([{ line: 'Line 2', words: 'as the sample', size: '50', guessed: 'BASE' }])
    expect(warningWordsIn({ code: SIZE_NOT_NAMED, words: size.en }, 'it')).toBe(size.it)
    expect(warningWordsIn({ code: 'ORDER_LATE', words: 'Late (made-up).' }, 'it')).toBe('Late (made-up).')
  })

  // FR-2 (fix round 2026-12-21, R2 #17): the PO number a customer's terms want said English in an Italian "Do it anyway…" window.
  it('says the PO number the customer\'s terms want in Italian (a company named, or none); in English as the API says it', () => {
    const named = poNumberProblem(true, '', { code: 'SEED-P9', company: 'Seed Leather Srl' })!
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: named }, 'it')).toBe(poNumberWords({ code: 'SEED-P9', company: 'Seed Leather Srl' }).it)
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: named }, 'it')).toBe("SEED-P9 vuole il suo numero d'ordine d'acquisto (PO) su ogni ordine con Seed Leather Srl: scrivi il numero PO del cliente (Ordine del cliente) prima di confermare l'ordine.")
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: named }, 'en')).toBe(named)
    const unnamed = poNumberProblem(true, null, { code: 'SEED-P9', company: null })!
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: unnamed }, 'it')).toContain('su ogni ordine con questa azienda:')
    // Other words under the same code (an older API): as the API says them.
    expect(warningWordsIn({ code: 'PO_NUMBER_REQUIRED', words: 'The customer\'s PO number is needed.' }, 'it')).toBe('The customer\'s PO number is needed.')
  })
})
