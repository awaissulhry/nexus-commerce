/** "Push now": the question names the exact numbers, and "queued" is said only of what was queued. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { going, newlyLeft, notQueued, progressWords, pushNowButton, pushNowTitle, resultWords, stayCount, stayNames, staying, type PushNowJob, type PushNowLine, type PushNowPlan } from './pushNowModel'

const line = (id: string, stock: Partial<PushNowLine['stock']> = {}, data: Partial<PushNowLine> = {}): PushNowLine =>
  ({ channelListingId: id, sku: `T-${id}`, channel: 'EBAY', marketplace: 'IT', stockWas: null, ...data, stock: { sends: true, value: 5, reason: null, ...stock } })
const stays = (id: string, reason: string) => line(id, { sends: false, value: null, reason })
const plan = (lines: PushNowLine[], missing: string[] = []): PushNowPlan => ({ lines, missing, totals: { stock: lines.filter((l) => l.stock.sends).length } })
const job = (data: Partial<PushNowJob>): PushNowJob => ({ status: 'COMPLETED', total: 1, processed: 1, succeeded: 1, failed: 0, errors: [], ...data })

describe('the question', () => {
  it('the exact number, and who stays behind and why, the largest group first', () => {
    const p = plan([line('a'), line('b'), stays('c', 'Paused.'), stays('d', 'A draft.'), stays('e', 'Paused.')], ['gone-1'])
    expect(pushNowTitle(p)).toBe('Send 2 stock numbers again?')
    expect(pushNowButton(p)).toBe('Send 2 again')
    expect(staying(p)).toEqual([
      { reason: 'Paused.', names: ['T-c on eBay IT', 'T-e on eBay IT'] }, { reason: 'A draft.', names: ['T-d on eBay IT'] }, { reason: 'This listing is not here any more.', names: ['gone-1'] },
    ])
    expect(stayCount(staying(p))).toBe(4)
  })
  it('nothing can go: said so, and no number is offered', () => {
    expect(pushNowTitle(plan([stays('a', 'Paused.')]))).toBe('No stock number can go')
    expect(pushNowTitle(plan([line('a')]))).toBe('Send 1 stock number again?')
  })
  it('the numbers that change stand first, with what Nexus showed; the rest is counted', () => {
    const p = plan([line('a'), line('b', { value: 0 }, { stockWas: 3, marketplace: 'GLOBAL', channel: 'SHOPIFY' }), line('c')])
    expect(going(p, 2)).toEqual({ rows: [{ id: 'b', name: 'T-b on Shopify', value: 0, was: 'Nexus showed 3' }, { id: 'a', name: 'T-a on eBay IT', value: 5, was: null }], more: 1 })
  })
  it('two accounts that sell one SKU in one market are told apart by their name; one account is not named', () => {
    const p = plan([line('a', {}, { sku: 'K', account: 'Main' }), line('b', { sends: false, value: null, reason: 'The sign-in ended.' }, { sku: 'K', account: 'Outlet' }), line('c', {}, { account: 'Main' })])
    expect(going(p, 5).rows.map((r) => r.name)).toEqual(['K on eBay IT (Main)', 'T-c on eBay IT'])
    expect(staying(p)[0].names).toEqual(['K on eBay IT (Outlet)'])
  })
  it('a long group names four and counts the rest', () => {
    expect(stayNames({ reason: 'x', names: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBe('a, b, c, d and 2 more')
  })
})

describe('the answer', () => {
  const p = plan([line('a'), line('b'), stays('c', 'Paused.')])
  it('🔴 nothing queued is never called queued', () => {
    const none = job({ status: 'FAILED', succeeded: 0, failed: 3, total: 3, processed: 3, errors: [{ listingId: 'a', reason: 'Paused.' }, { listingId: 'b', reason: 'Paused.' }, { listingId: 'c', reason: 'Paused.' }] })
    expect(resultWords(p, none)).toBe('No stock number was queued. 3 not sent.')
    expect(newlyLeft(p, none)).toBe(2)
    expect(notQueued(p, none)).toEqual([{ reason: 'Paused.', names: ['T-a on eBay IT', 'T-b on eBay IT', 'T-c on eBay IT'] }])
  })
  it('one listing by its name and number; many by their count; what the question already named is nothing new', () => {
    expect(resultWords(plan([line('a')]), job({}))).toBe('T-a on eBay IT: 5 is queued and goes out now.')
    const most = job({ succeeded: 2, failed: 1, total: 3, processed: 3, errors: [{ listingId: 'c', reason: 'Paused.' }] })
    expect(resultWords(p, most)).toBe('2 stock numbers queued. They go out now. 1 not sent.')
    expect(newlyLeft(p, most)).toBe(0)
  })
  it('how far it is', () => {
    expect(progressWords(null)).toBe('Starting')
    expect(progressWords(job({ processed: 300, total: 1000 }))).toBe('300 of 1,000')
  })
})

describe('the pages', () => {
  const source = (file: string) => readFileSync(join(process.cwd(), 'src/app/fulfillment/stock', file), 'utf8')
  it('no page says "queued" itself, or still calls it a Resync', () => {
    expect(source('_sync/SyncPush.tsx')).not.toMatch(/Resync|[Qq]ueued ·/)
    expect(source('_sync/syncPushModel.ts')).not.toMatch(/PENDING and re-queue/)
  })
})
