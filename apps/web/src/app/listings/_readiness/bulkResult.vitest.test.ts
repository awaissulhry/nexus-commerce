/**
 * What a press over many listings says when some stayed as they were (25 December 2026).
 *
 * 🔴 One listing that broke made the bar say "No price was changed" while the others were changed and on their way, without Undo.
 * Now each listing that stayed is named with its reason; the ones that can be tried again are tried again alone; one Undo takes
 * back all that the press did.
 */
import { describe, expect, it } from 'vitest'
import { againIds, backWords, doneWords, pressResult, stayedTitle } from './bulkResult'

const ceiling = { listingId: 'l3', sku: 'RV-3', where: 'Amazon Italy', words: 'It is over the ceiling of this product, €12.00.', reason: 'RV-3 on Amazon Italy: It is over the ceiling of this product, €12.00.' }
const broken = { listingId: 'l2', sku: 'RV-2', where: 'Amazon Italy', words: 'Nexus could not save this one.', reason: 'RV-2 on Amazon Italy: Nexus could not save this one.', again: true }
const sale = { listingId: 'l4', sku: 'RV-4', where: 'Shopify', words: 'A sale runs here until 28 Dec. End the sale first.', reason: 'RV-4 on Shopify: A sale runs here until 28 Dec. End the sale first.', saleId: 's1' }

describe('a press over many listings', () => {
  const first = pressResult('set-price', 'job-1', { status: 'PARTIALLY_COMPLETED', total: 4, processed: 4, succeeded: 1, failed: 3, changed: ['l1'], errors: [broken, ceiling, sale] }, { price: 20 })
  it('🔴 the done ones are counted, each that stayed is named, only the broken one is tried again', () => {
    expect(doneWords(first)).toBe('Price set on 1 listing. The channels get it in about 30 seconds.')
    expect(stayedTitle(first)).toBe('3 listings keep their price')
    expect(first.stayed.map((s) => [s.name, s.again, s.saleId])).toEqual([['RV-2 on Amazon Italy', true, null], ['RV-3 on Amazon Italy', false, null], ['RV-4 on Shopify', false, 's1']])
    expect(againIds(first)).toEqual(['l2'])
  })
  it('"Try again" belongs to the same press: added up, and one Undo for both jobs', () => {
    const second = pressResult('set-price', 'job-2', { status: 'COMPLETED', total: 1, processed: 1, succeeded: 1, failed: 0, changed: ['l2'], errors: [] }, { price: 20 }, first)
    expect(second.jobs).toEqual([{ jobId: 'job-1', changed: ['l1'] }, { jobId: 'job-2', changed: ['l2'] }])
    expect(doneWords(second)).toBe('Price set on 2 listings. The channels get it in about 30 seconds.')
    expect(second.stayed.map((s) => s.listingId)).toEqual(['l3', 'l4'])
    expect([againIds(second), backWords(second)]).toEqual([[], 'The old prices are back.'])
  })
  it('nothing changed: no Undo, and it says so; a note is no listing that stayed', () => {
    const none = pressResult('follow-master', 'job-3', { status: 'FAILED', total: 1, processed: 1, succeeded: 0, failed: 1, changed: [], errors: [sale] })
    expect([none.jobs, doneWords(none), stayedTitle(none)]).toEqual([[], 'Nothing was changed.', '1 listing stays as it was'])
    const noted = pressResult('follow-master', 'job-4', { status: 'COMPLETED', total: 1, processed: 1, succeeded: 1, failed: 0, changed: ['l1'], errors: [{ listingId: 'l1', reason: 'Not sent: This listing is paused.' }] })
    expect([noted.stayed, doneWords(noted)]).toEqual([[], 'Following the master on 1 listing. The channels get the prices in about 30 seconds. 1 is saved and not sent: this listing is paused or a draft.'])
  })
})
