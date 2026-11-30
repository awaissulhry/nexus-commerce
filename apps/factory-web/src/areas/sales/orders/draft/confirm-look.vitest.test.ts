import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../record/flow-words'

/**
 * owb-of-lm10 (LOOK MATCH; prototype office.js officeModal confirm, ui.js modalShell; look/S2-B.md B12) — the Confirm window is THE
 * window frame with the design's head (a check in a blue tile, "Confirm the order"), the order card on top, the open details as words
 * only, the promised day beside the day the customer wants, the promise said once in a blue note, and ONE act "✓ Confirm the order".
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owb-of-lm10: the Confirm window as the prototype', () => {
  it('THE window frame: blue check tile, "Confirm the order", the act with its check icon; the stops stay (A-5, the promised day)', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('<WindowShell')
    expect(view).toContain('icon={Check}')
    expect(view).toContain('tone="blue"')
    expect(view).toContain("title={quote ? t('cf.windowQuote', { title }) : f('lm.confirm.title')}")
    expect(view).toContain("act={{ words: quote ? t('cf.goQuote') : f('lm.confirm.act'), icon: <Check aria-hidden />, held: actHeld, onAct: () => actions?.onSend?.() }}")
    expect(view).toContain("(product ? f('cf.pickProduct', { seq: product.seq }) : null)")
    expect(view).toContain('(promise ? f(promise) : null)')
    expect(view).not.toContain('<Modal')
    // owr-s2-4 step 5 (M-2, pin moved): the design's window is 560 wide (the frame's md), never 660 (lg)
    expect(view).toContain('size="md" /* owr-s2-4 step 5 (M-2)')
    expect(view).not.toContain('size="lg"')
  })
  it('the order of the parts: the order card, the open details (words only), the two days, the blue promise note, the rows', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    // owr-s2-4 step 5 (M-2, pin moved): the blue note says its sentence ONCE — the design's words as its one line, no bold title over a repeat.
    const at = ['className="fw-od-cfcard"', '<YellowLine>', "label={f('cf.promised')}", "<b>{f('owr.confirm.promiseNoteHead')}</b> {f('owr.confirm.promiseNote')}" /* owr-s2-30: the pin moved — ONE paragraph, the bold sentence inline */, '{rows.map((row) => {'].map((part) => view.indexOf(part))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(view).not.toContain('onGoOn')
  })
  it('every new word is in English and Italian', () => {
    const keys = ['lm.confirm.title', 'lm.confirm.act', 'lm.confirm.pieces_one', 'lm.confirm.pieces_other', 'lm.confirm.promiseTitle', 'cf.promiseHint']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
