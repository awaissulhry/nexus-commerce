import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { BookBulkSelect } from './view/BookBulk'

/**
 * FR-3 (fix round 2026-12-21, R1 CUS-04): the sheet's bulk band "For your customer…" stood greyed with its reason only as a native `title`
 * on a disabled select (no focus, no hover on a phone, not read). The placeholder stays (Owner rule), and the reason is small visible
 * text beside it, tied to it by aria-describedby. Server render, en and it. Written, not run (Owner rule: checks at the end).
 * (A .ts file: the web's vitest reads `*.vitest.test.ts` only.)
 */

const draw = (count: number, locale: 'en' | 'it' = 'en', said: { readonly linked: number } | null = null) =>
  render(createElement(BookBulkSelect, { choices: [{ id: 'c1', name: 'Marco Milano' }], count, busy: false, said, onPick: () => undefined }), locale)
const REASON = { en: 'Pick a sent or confirmed order: a draft is linked once it is sent.', it: 'Scegliete un ordine inviato o confermato: una bozza si collega quando è inviata.' } as const

describe('R1 CUS-04 — the greyed "For your customer…" says why, in words on the screen', () => {
  it('count 0: the select stays (greyed, the placeholder kept) and the reason is TEXT beside it, not a title', () => {
    const html = draw(0)
    expect(html).toContain('<select')
    expect(html).toMatch(/<select[^>]*disabled/)
    expect(textOf(html)).toContain('For your customer…')
    expect(html).toMatch(new RegExp(`<small id="[^"]+">${REASON.en}</small>`))
    expect(html).not.toMatch(/<select[^>]*title=/)
  })

  it('the select is described by the reason (a screen reader reads it with the select)', () => {
    const html = draw(0)
    const reasonId = /<small id="([^"]+)">/.exec(html)?.[1]
    expect(reasonId).toBeTruthy()
    expect(html).toMatch(new RegExp(`<select[^>]*aria-describedby="${reasonId!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  })

  it('count above 0: no reason, nothing described, the select may be used', () => {
    const html = draw(2)
    expect(textOf(html)).not.toContain(REASON.en)
    expect(html).not.toContain('aria-describedby')
    expect(html).not.toMatch(/<select[^>]*disabled/)
  })

  it('in Italian too: the reason is shown as words, beside "Per il vostro cliente…"', () => {
    const text = textOf(draw(0, 'it'))
    expect(text).toContain('Per il vostro cliente…')
    expect(text).toContain(REASON.it)
    expect(text).not.toContain('ordersSheet.bulkCustomerNone')
  })

  it('what was said after a link still shows (the same small place)', () => {
    expect(textOf(draw(2, 'en', { linked: 2 }))).toContain('2 orders linked to your customer.')
  })
})
