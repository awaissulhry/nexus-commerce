import { describe, expect, it } from 'vitest'
import { outcomeOf, PORTAL_CLAIM_ANSWERS, portalAnswerProblems, portalClaimHeld, portalClaimStateOf, saidOf, SHOW_STATUSES } from './portal'
import { CLAIM_LIMITS, CLAIM_STATUSES } from './rules'

describe('a claim in the supplier’s portal', () => {
  it('a draft or a cancelled one does not exist for the supplier', () => {
    expect(CLAIM_STATUSES.map((status) => [status, portalClaimStateOf(status)])).toEqual([
      ['DRAFT', null],
      ['SENT', 'WAITS_YOU'],
      ['ACCEPTED', 'YOU_SAID_YES'],
      ['REJECTED', 'YOU_SAID_NO'],
      ['CLOSED', 'CLOSED'],
      ['CANCELLED', null],
    ])
    for (const statuses of Object.values(SHOW_STATUSES)) for (const status of statuses) expect(portalClaimStateOf(status), status).not.toBeNull()
  })

  it('yes says what comes, whatever we asked for; no needs words', () => {
    expect(PORTAL_CLAIM_ANSWERS.map(outcomeOf)).toEqual([{ outcome: 'ACCEPTED', remedy: 'CREDIT' }, { outcome: 'ACCEPTED', remedy: 'REPLACEMENT' }, { outcome: 'REJECTED', remedy: null }])
    for (const answer of PORTAL_CLAIM_ANSWERS) expect(saidOf(outcomeOf(answer).outcome, outcomeOf(answer).remedy)).toBe(answer)
    expect(saidOf(null, 'CREDIT')).toBeNull()
    const problems = (input: Parameters<typeof portalAnswerProblems>[0]) => portalAnswerProblems(input, '2026-12-23', 'en')
    expect(problems({ answer: 'CREDIT', words: '  ' })).toEqual([])
    expect(problems({ answer: 'NO', words: '  ' })).toEqual([{ path: 'body/words', message: 'Say why not: a few words are enough.' }])
    expect(problems({ answer: 'NO', words: 'It was good when it left (made-up).' })).toEqual([])
    expect(problems({ answer: 'CREDIT', words: 'x'.repeat(CLAIM_LIMITS.answer + 1) })[0]?.path).toBe('body/words')
    // New goods come by a day, today at the earliest.
    expect([problems({ answer: 'REPLACEMENT' })[0]?.path, problems({ answer: 'REPLACEMENT', by: '2026-12-22' })[0]?.path, problems({ answer: 'REPLACEMENT', by: '2026-12-23' })]).toEqual(['body/by', 'body/by', []])
  })

  it('only while it waits', () => {
    expect([portalClaimHeld('SENT', 'en'), portalClaimHeld('ACCEPTED', 'en'), portalClaimHeld('CLOSED', 'it')]).toEqual([null, 'This claim was answered already. If something changes, write to us in the messages.', 'Questo reclamo è chiuso.'])
  })
})
