import { describe, expect, it } from 'vitest'
import { bothOf } from '../../core/errors'
import * as basket from './basket'

/** The floor and the office read why a basket is not passed, and the one thing to do about it: both have their Italian. */
describe('a basket that is not passed', () => {
  const B = 'B-100'
  const refusals = [
    basket.notAtTheCheckRefusal(B), basket.changedMeanwhileRefusal(B), ...basket.PAGE_WHYS.map((why) => basket.onItsPageRefusal(B, why)), basket.nothingToCheckRefusal(B), basket.statementRefusal(B),
    basket.releasedAlreadyRefusal(B), basket.releasedBasketRefusal(B), basket.checkSignedRefusal(B), basket.undoReleaseInsteadRefusal(B),
    basket.quietUndoRefusal({ basket: B, own: true, reversed: true })!, basket.quietUndoRefusal({ basket: B, own: false, reversed: false })!,
  ]
  it.each(refusals.map((refusal) => [refusal.message, refusal.fix] as const))('%s', (message, fix) => {
    expect(bothOf(message)?.it).toContain(B)
    expect(bothOf(fix)?.it).toMatch(/\w/)
  })
})
