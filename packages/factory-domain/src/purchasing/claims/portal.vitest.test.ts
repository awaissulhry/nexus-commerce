import { describe, expect, it } from 'vitest'
import type { Actor } from '../../core/permissions'
import { EVENT_CATALOGUE } from '../../events/catalogue'
import { liveMessageFor } from '../../events/live'
import { partnerLiveViewFor } from '../../portal/notifications/live'
import { outcomeOf, PORTAL_CLAIM_ANSWERS, PORTAL_CLAIM_READS, portalAnswerProblems, portalClaimHeld, portalClaimStateOf, saidOf, SHOW_STATUSES } from './portal'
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
    const problems = (input: Parameters<typeof portalAnswerProblems>[0]) => portalAnswerProblems(input, '2026-12-23')
    expect(problems({ answer: 'CREDIT', words: '  ' })).toEqual([])
    expect(problems({ answer: 'NO', words: '  ' })).toEqual([{ path: 'body/words', message: 'Say why not: a few words are enough.', words: { en: 'Say why not: a few words are enough.', it: 'Diteci perché no: bastano poche parole.' } }])
    expect(problems({ answer: 'NO', words: 'It was good when it left (made-up).' })).toEqual([])
    expect(problems({ answer: 'CREDIT', words: 'x'.repeat(CLAIM_LIMITS.answer + 1) })[0]?.path).toBe('body/words')
    // New goods come by a day, today at the earliest.
    expect([problems({ answer: 'REPLACEMENT' })[0]?.path, problems({ answer: 'REPLACEMENT', by: '2026-12-22' })[0]?.path, problems({ answer: 'REPLACEMENT', by: '2026-12-23' })]).toEqual(['body/by', 'body/by', []])
  })

  it('only while it waits', () => {
    expect([portalClaimHeld('SENT', 'en'), portalClaimHeld('ACCEPTED', 'en'), portalClaimHeld('CLOSED', 'it')]).toEqual([null, 'This claim was answered already. If something changes, write to us in the messages.', 'Questo reclamo è chiuso.'])
  })

  it('its open page hears that we closed it or that the goods went back: only this supplier’s, who may open it, the claim’s id alone', () => {
    const [mine, theirs] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b2']
    const base = { supplierClaimId: '00000000-0000-4000-8000-0000000000c3', number: 'SEED-CLM-0001' }
    const message = (type: string, payload: Record<string, unknown>) => {
      const definition = EVENT_CATALOGUE.get(type, 1)
      return liveMessageFor({ eventId: '00000000-0000-4000-8000-0000000000d4', type, version: 1, context: 'purchasing', tenantId: 't-1', companyId: 'co-1', siteId: null, subject: base.supplierClaimId, correlationId: 'x', causationId: null, occurredAt: '2026-12-23T10:00:00.000Z', payload: definition.payload.parse(payload) } as never, definition)!
    }
    const person = (partyId: string, permission: string): Actor => ({ audience: 'partner', tenantId: 't-1', partyId, grants: [{ permissions: [permission], companies: 'all', sites: 'all', parties: [partyId] }] }) as Actor
    const closed = message('supplier_claim.closed', { ...base, status: 'CLOSED', discrepanciesClosed: 1, partyId: mine })
    const back = message('supplier_claim.goods_returned', { ...base, status: 'SENT', lineIds: [], moveIds: [], ddtId: null, partyId: mine })
    for (const event of [closed, back]) {
      for (const permission of PORTAL_CLAIM_READS) {
        expect(partnerLiveViewFor(event, person(mine, permission), EVENT_CATALOGUE)?.fields, permission).toEqual({ supplierClaimId: base.supplierClaimId })
        expect(partnerLiveViewFor(event, person(theirs, permission), EVENT_CATALOGUE)).toBeNull()
      }
      expect(partnerLiveViewFor(event, person(mine, 'portal.home.view'), EVENT_CATALOGUE)).toBeNull()
    }
    // A claim the supplier does not know yet names no party: nobody outside hears it.
    expect(partnerLiveViewFor(message('supplier_claim.goods_returned', { ...base, status: 'DRAFT', lineIds: [], moveIds: [], ddtId: null }), person(mine, PORTAL_CLAIM_READS[0]!), EVENT_CATALOGUE)).toBeNull()
  })
})
