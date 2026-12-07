import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { readProblem } from '../../finance/receivables/model'
import { claimLinkRefusal } from '../../sales/returns/claim-link/model'
import { replyRefusal, sendReason } from './state'

/**
 * Glitch hunt C9–C11 (2026-12-07): an own server before its mail has no ready sending address. The API's refusal carries the
 * issue `refusal/NO_SENDER` (a 400 when there is none, a 409 when it is not verified). The screens said "the thread changed
 * meanwhile", "refused as it is", "someone changed this" or "try again in a moment" — untrue, and a retry fails the same way.
 * Now each says no mail can go from here yet, and what to do instead. Made-up words only.
 */

const NO_SENDER = { path: 'refusal/NO_SENDER', message: 'No mail can go from this company yet: it has no sending address.' }
const none = new ApiError('invalid', 400, 'validation_failed', 'No sending address for this company.', null, [{ path: 'body/identityId', message: 'The company has no default sending identity; name one.' }, NO_SENDER])
const unverified = new ApiError('conflict', 409, 'invalid_state', 'This sending address is not verified in SES yet (domain and DKIM), or it is disabled.', null, [{ ...NO_SENDER, message: 'not verified' }])
const changed = new ApiError('conflict', 409, 'stale_version', 'Changed meanwhile.')
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it', ns: string): Record<string, any> => JSON.parse(read(`../../../../messages/${locale}/${ns}.json`)) as Record<string, any>

describe('no mail can go from here yet: every screen says so', () => {
  it('the record thread: the text back in the box with the notice; the card names the reason', () => {
    expect(replyRefusal(none)).toBe('notice.noSender')
    expect(replyRefusal(unverified)).toBe('notice.noSender')
    expect(replyRefusal(changed)).toBeNull()
    expect(sendReason(none)).toBe('reason.noSender')
    expect(sendReason(unverified)).toBe('reason.noSender')
    expect(sendReason(changed)).toBe('reason.conflict')
  })

  it('the customer statement and reminders', () => {
    expect(readProblem(none)).toBe('problem.noSender')
    expect(readProblem(unverified)).toBe('problem.noSender')
    expect(readProblem(changed)).toBe('problem.conflict')
  })

  it('the claim link', () => {
    expect(claimLinkRefusal(none)).toBe('claim.refusal.NO_SENDER')
    expect(claimLinkRefusal(unverified)).toBe('claim.refusal.NO_SENDER')
    expect(claimLinkRefusal(changed)).toBe('claim.refusal.other')
  })

  it('the words, en + it', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(words(locale, 'record-thread-send').notice.noSender, `${locale} send`).toBeTruthy()
      expect(words(locale, 'record-thread-card').reason.noSender, `${locale} card`).toBeTruthy()
      expect(words(locale, 'finance-receivables').problem.noSender, `${locale} receivables`).toBeTruthy()
      expect(words(locale, 'order-shipments').claim.refusal.NO_SENDER, `${locale} claim`).toBeTruthy()
    }
    expect(words('en', 'order-shipments').claim.refusal.NO_SENDER).toContain('Log a complaint or a return…')
    expect(words('it', 'order-shipments').claim.refusal.NO_SENDER).toContain('Registra un reclamo o un reso…')
  })
})
