import { describe, expect, it } from 'vitest'
import { ANSWER_WAYS, buysAsPerson, theirAnswerProblem, waysOf, type TheirAnswerFacts, type TheirAnswerInput } from './their-answer'

const facts = (patch: Partial<TheirAnswerFacts> = {}, version: Partial<TheirAnswerFacts['version']> = {}): TheirAnswerFacts => ({
  quoteStatus: 'SENT',
  version: { id: 'v1', revision: 1, status: 'SENT', validUntil: '2026-12-20', noWithdrawal: false, ...version },
  sentRevisions: [1],
  currentRevision: 1,
  today: '2026-12-18',
  sentOn: '2026-12-10',
  person: false,
  ...patch,
})
const input = (patch: Partial<TheirAnswerInput> = {}): TheirAnswerInput => ({ answer: 'ACCEPTED', way: 'PHONE', name: 'Made-up Buyer', on: '2026-12-18', askedVersionId: 'v1', noWithdrawalAccepted: false, reason: null, ...patch })
const held = (of: TheirAnswerFacts, patch: Partial<TheirAnswerInput> = {}) => theirAnswerProblem(of, input(patch))

describe('the customer’s answer, written down by the office', () => {
  it('takes a business at its word, however it is said, on a day the offer stood', () => {
    for (const way of ANSWER_WAYS) expect(held(facts(), { way })).toBeNull()
    expect(held(facts(), { on: '2026-12-10' })).toBeNull()
    expect(held(facts(), { on: '2026-12-09' })?.path).toBe('body/on')
    expect(held(facts(), { on: '2026-12-19' })?.path).toBe('body/on')
    expect(held(facts(), { on: '2026-13-01' })?.path).toBe('body/on')
  })

  it('a yes counts to the last day of the offer, written down later too; a no at any time', () => {
    const later = facts({ today: '2026-12-22' })
    expect(held(later, { on: '2026-12-20' })).toBeNull()
    expect(held(later, { on: '2026-12-21' })).toMatchObject({ path: 'body/on', state: false })
    expect(held(later, { on: '2026-12-21', answer: 'DECLINED' })).toBeNull()
  })

  it('a private person: only a yes in writing or signed; made to measure, only with their word that it does not come back', () => {
    expect(buysAsPerson({ taxMode: 'IT_B2C', partyKind: 'ORGANISATION' })).toBe(true)
    expect(buysAsPerson({ taxMode: null, partyKind: 'PERSON' })).toBe(true)
    // One person with a VAT number buys as a business.
    expect(buysAsPerson({ taxMode: 'IT_B2B', partyKind: 'PERSON' })).toBe(false)
    expect(waysOf('ACCEPTED', true)).toEqual(['MAIL', 'SIGNED'])
    expect(waysOf('DECLINED', true)).toEqual(ANSWER_WAYS)
    const person = facts({ person: true }, { noWithdrawal: true })
    expect(held(person)?.path).toBe('body/way')
    expect(held(person, { way: 'IN_PERSON' })?.path).toBe('body/way')
    expect(held(person, { way: 'SIGNED' })?.path).toBe('body/noWithdrawalAccepted')
    expect(held(person, { way: 'SIGNED', noWithdrawalAccepted: true })).toBeNull()
    expect(held(person, { answer: 'DECLINED' })).toBeNull()
  })

  it('an offer that was answered, replaced or taken back takes no answer; one that is being made anew waits for it', () => {
    expect(held(facts({ quoteStatus: 'ACCEPTED' }, { status: 'ACCEPTED' }))).toMatchObject({ state: true })
    expect(held(facts({ quoteStatus: 'CANCELLED' }, { status: 'CANCELLED' }))).toMatchObject({ state: true })
    expect(held(facts({ quoteStatus: 'DRAFT', currentRevision: 2 }))).toMatchObject({ state: true, words: { en: expect.stringContaining('being made') } })
    expect(held(facts(), { askedVersionId: 'v0' })).toMatchObject({ path: 'body/versionId', state: true })
  })

  it('names who answered', () => {
    expect(held(facts(), { name: '  ' })?.path).toBe('body/name')
    expect(held(facts(), { name: 'x'.repeat(201) })?.path).toBe('body/name')
  })
})
