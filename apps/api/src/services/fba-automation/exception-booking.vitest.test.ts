/**
 * FBA v3 FB-17c — the exception window's booking facts (GET /api/fba/inbound/automation/exceptions/:id): planId, the
 * quoted € in cents, the carrier and the void deadline, read through FB-17's `readBooking` (mocked here; its own suite
 * holds its rules). No plan, a plan gone, or no partnered pick → null with words; another error is not swallowed.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
vi.mock('../fba-inbound/booking.service.js', () => ({ readBooking: vi.fn() }))

import { readBooking } from '../fba-inbound/booking.service.js'
import { FbaSendError } from '../fba-inbound/contract.js'
import { bookingFactsOf } from './exceptions.service.js'

const NOW = new Date('2026-12-14T10:00:00Z')
const booking = (over: Record<string, unknown> = {}) => ({
  amountCents: 23140, currency: 'EUR', carrier: 'UPS', void: { state: 'OPEN', voidableUntil: '2026-12-15T10:12:00Z', msLeft: 1, urgent: false, words: '' }, ...over,
})

describe('FB-17c exception window — booking facts', () => {
  it('no plan yet: every fact null, with the words, and FB-17 is not asked', async () => {
    const facts = await bookingFactsOf(null, NOW)
    expect(facts).toMatchObject({ quotedCents: null, currency: null, carrier: null, voidableUntil: null })
    expect(facts.why).toMatch(/No plan yet/)
    expect(readBooking).not.toHaveBeenCalled()
  })

  it('a plan with a partnered pick: the €, carrier and void deadline from readBooking', async () => {
    vi.mocked(readBooking).mockResolvedValueOnce(booking() as never)
    expect(await bookingFactsOf('plan-1', NOW)).toEqual({ quotedCents: 23140, currency: 'EUR', carrier: 'UPS', voidableUntil: '2026-12-15T10:12:00Z', why: null })
    expect(readBooking).toHaveBeenCalledWith('plan-1', NOW)
  })

  it('no partnered quote: € and currency null with words; the carrier stays as read', async () => {
    vi.mocked(readBooking).mockResolvedValueOnce(booking({ amountCents: null, carrier: 'DHL', void: { state: 'UNKNOWN', voidableUntil: null } }) as never)
    const facts = await bookingFactsOf('plan-1', NOW)
    expect(facts).toMatchObject({ quotedCents: null, currency: null, carrier: 'DHL', voidableUntil: null })
    expect(facts.why).toMatch(/No partnered carrier quote/)
  })

  it('the plan is gone: nulls with words; any other error is thrown', async () => {
    vi.mocked(readBooking).mockRejectedValueOnce(new FbaSendError('NOT_FOUND', 'FBA plan not found'))
    expect((await bookingFactsOf('gone', NOW)).why).toMatch(/gone/)
    vi.mocked(readBooking).mockRejectedValueOnce(new Error('db down'))
    await expect(bookingFactsOf('plan-1', NOW)).rejects.toThrow('db down')
  })
})
