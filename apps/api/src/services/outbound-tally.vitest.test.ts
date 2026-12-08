/**
 * SAFE-3 (Bulk Operations) — the tally counts what the database stores.
 *
 * 🔴 WHAT THIS GUARDS. A row created without a `syncStatus` is PENDING: that is the column's default. SAFE-2's tally read
 * a missing status as nothing, so a door that relies on the default would send a push the toast never counted (and
 * the 2,000 cap never saw). It also keeps the live listings, for "reaches N live listings".
 */
import { describe, expect, it } from 'vitest'
import { addTally, countSendsInto, emptyTally, noteCreatedRows, noteRefusedListings, sendsOf } from './outbound-tally.js'

describe('SAFE-3 — the outbound tally', () => {
  it('a row with no status counts as queued (the column default), SKIPPED as held, others not at all', async () => {
    const tally = emptyTally()
    await countSendsInto(tally, async () => {
      noteCreatedRows([
        { channelListingId: 'L1' },
        { channelListingId: 'L2', syncStatus: 'PENDING' },
        { channelListingId: 'L2', syncStatus: 'PENDING' },
        { channelListingId: 'L3', syncStatus: 'SKIPPED' },
        { channelListingId: 'L4', syncStatus: 'CANCELLED' },
        { syncStatus: 'PENDING' },
      ])
      noteRefusedListings({ currency: 1, amazonBounds: 2 })
    })
    expect(sendsOf(tally, 2)).toEqual({ queued: 4, held: 1, refused: 3, refusedBy: { currency: 1, productBounds: 0, amazonBounds: 2 }, listings: 2, markets: 2 })
  })

  it('outside a tally nothing is counted; tallies add up without counting a listing twice', async () => {
    noteCreatedRows([{ channelListingId: 'L9' }])
    const unit = emptyTally()
    await countSendsInto(unit, async () => noteCreatedRows([{ channelListingId: 'L1' }, { channelListingId: 'L2' }]))
    const operation = emptyTally()
    await countSendsInto(operation, async () => noteCreatedRows([{ channelListingId: 'L1' }]))
    addTally(operation, unit)
    expect(sendsOf(operation, 1)).toMatchObject({ queued: 3, listings: 2 })
  })
})
