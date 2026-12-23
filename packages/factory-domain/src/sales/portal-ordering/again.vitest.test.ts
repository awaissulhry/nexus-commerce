import { describe, expect, it } from 'vitest'
import type { BusinessDate } from '../../core/time'
import { againHeaderOf } from './again'
import { discardAtOf } from './discard'

describe('"Change it and send again"', () => {
  const from = { subject: 'Seed jackets', customerRef: 'SEED-PO-1', note: null, requestedDate: '2027-01-15' }
  const today = '2026-12-22' as BusinessDate

  it('takes the words, the day and the address', () => {
    expect(againHeaderOf(from, 'address-1', today)).toEqual({ subject: 'Seed jackets', customerRef: 'SEED-PO-1', note: null, requestedDate: '2027-01-15', shipToAddressId: 'address-1' })
  })

  it('leaves out a day that is past and an address no longer in use', () => {
    expect(againHeaderOf({ ...from, requestedDate: '2026-12-21' }, null, today)).toEqual({ subject: 'Seed jackets', customerRef: 'SEED-PO-1', note: null })
  })
})

it('a deleted draft waits longer than the page shows its Undo', () => {
  const now = new Date('2026-12-22T10:00:00Z')
  expect(discardAtOf(now).getTime() - now.getTime()).toBeGreaterThan(10_000)
})
