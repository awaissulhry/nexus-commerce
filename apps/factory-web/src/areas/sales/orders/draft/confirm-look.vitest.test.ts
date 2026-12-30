import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../record/flow-words'

/**
 * The Confirm window as it is drawn: the garment and "Confirm the order" with the order's name in the head; the day we promise beside the day
 * the customer wants; every question with its answer where it stands, before the press; what is good to know after them; ONE act.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the Confirm window as it is drawn', () => {
  it('THE window frame, wide enough for the size buttons: the garment in the head, the one act with its check, held in words', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('<WindowShell')
    expect(view).toContain('size="lg"')
    expect(view).toContain('<ConfirmHead ')
    expect(view).toContain("act={{ words: f(quote ? 'lm.confirm.quoteAct' : 'lm.confirm.act'), icon: <Check aria-hidden />, held: actHeld, onAct: () => (quote ? actions?.onSendAsQuote?.() : actions?.onSend?.()) }}")
    expect(view).toContain('(promiseSaid ? f(promiseSaid) : null)') // PR-3 (B8): said once touched; the stop stays
    expect(view).not.toContain('<Modal')
    // No second window asks why: what comes up only with the press joins the questions here.
    expect(view).not.toContain('DoItAnywayWindow')
  })
  it('the order of the parts: the days, the lines that still ask something, the questions with what is good to know', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    const at = ['<ConfirmDays ', '<ConfirmLines ', '<ConfirmQuestions '].map((part) => view.indexOf(part))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    const asks = read('./view/ConfirmQuestions.tsx')
    const inside = ["f('cf.toAnswer'", "f('cf.size.title'", "f('cf.q.why')", "f('cf.goodToKnow')", "f('cf.price.title')"].map((part) => asks.indexOf(part))
    expect(inside.every((index) => index >= 0)).toBe(true)
    expect([...inside].sort((a, b) => a - b)).toEqual(inside)
  })
  it('every new word is in English and Italian', () => {
    const keys = ['lm.confirm.title', 'lm.confirm.act', 'lm.confirm.pieces_one', 'lm.confirm.pieces_other', 'cf.backLater', 'lm.confirm.quoteTitle', 'lm.confirm.quoteAct', 'cf.quoteStays', 'cf.clear', 'cf.goodToKnow', 'cf.asQuote']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
