import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../../../../../messages/en/sales.json'
import it_ from '../../../../../messages/it/sales.json'
import { ANSWER_WAYS } from '@nexus/factory-domain/sales/quotes/their-answer'
import { nextStep } from '../model'
import { CAN, PEOPLE, quote } from './fixtures'
import { answerHeld, waysOffered, type TheirAnswerForm, endedOn } from './TheirAnswer'

const ask = { noWithdrawal: false, mayYes: true, yesWays: [...ANSWER_WAYS] }
const form = (patch: Partial<TheirAnswerForm> = {}): TheirAnswerForm => ({ answer: 'ACCEPTED', way: 'PHONE', name: 'Made-up Buyer', on: '2026-12-29', keeps: false, reason: '', ...patch })

describe('the customer’s answer to a sent offer, written down', () => {
  it('says what is missing one after the other, and nothing when it is all there', () => {
    expect(answerHeld(form({ answer: null, way: null, name: '' }), ask)).toBe('theirAnswer.held.answer')
    expect(answerHeld(form({ way: null }), ask)).toBe('theirAnswer.held.way')
    expect(answerHeld(form({ name: ' ' }), ask)).toBe('theirAnswer.held.name')
    expect(answerHeld(form({ on: '' }), ask)).toBe('theirAnswer.held.on')
    expect(answerHeld(form(), ask)).toBeNull()
    expect(answerHeld(form({ answer: 'DECLINED' }), { ...ask, mayYes: false })).toBeNull()
    expect(answerHeld(form(), { ...ask, mayYes: false })).toBe('theirAnswer.held.mayYes')
  })

  it('a private person’s yes is written or signed: the ways of a call are not offered, and one picked before counts no more', () => {
    const person = { ...ask, yesWays: ['MAIL', 'SIGNED'] as ('MAIL' | 'SIGNED')[] }
    expect(waysOffered('ACCEPTED', person)).toEqual(['MAIL', 'SIGNED'])
    expect(waysOffered('DECLINED', person)).toEqual(ANSWER_WAYS)
    expect(answerHeld(form(), person as never)).toBe('theirAnswer.held.way')
    expect(answerHeld(form({ way: 'SIGNED' }), { ...person, noWithdrawal: true } as never)).toBe('theirAnswer.held.keeps')
    expect(answerHeld(form({ way: 'SIGNED', keeps: true }), { ...person, noWithdrawal: true } as never)).toBeNull()
  })

  it('is the next step of a sent offer for who sends offers and sees prices; for the others a new version stays it', () => {
    const sent = quote({ status: 'SENT', current: { status: 'SENT' } })
    expect(nextStep(sent, PEOPLE.owner, CAN.owner, { price: true }).step).toBe('answer')
    expect(nextStep(sent, PEOPLE.sales, CAN.sales, { price: false }).step).toBe('revise')
  })

  it('says before the press that a yes and a no stay, in both languages', () => {
    expect([it_.theirAnswer.stays, it_.theirAnswer.afterNo]).toEqual([expect.stringContaining('non si toglie più'), expect.stringContaining('non si toglie più')])
    expect([en.theirAnswer.stays, en.theirAnswer.afterNo]).toEqual([expect.stringContaining('cannot be taken back'), expect.stringContaining('cannot be taken back')])
    expect(readFileSync(new URL('./TheirAnswer.tsx', import.meta.url), 'utf8')).toContain('above={form?.answer ?')
  })

  it('an offer that is over asks for the day, by its last one, and puts none in', () => {
    expect(endedOn({ validUntil: '2026-12-18', today: '2026-12-21' })).toBe('2026-12-18')
    expect(endedOn({ validUntil: '2026-12-21', today: '2026-12-21' })).toBeNull()
    expect(endedOn({ validUntil: null, today: '2026-12-21' })).toBeNull()
  })
})
