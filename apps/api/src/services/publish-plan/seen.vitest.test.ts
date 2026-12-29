import { describe, expect, it } from 'vitest'
import type { StudioPublishChange, StudioPublishReview, StudioPublishValue } from '@nexus/shared/studio-publication'
import { actionDifferences, differences, markOf, priceMark, seenReview } from './seen.js'
import type { SeenAction } from './types.js'

/** Publish on a day — a review at the hour is laid beside the one the person saw. Any difference is named; none means it may go. */
const value = (v: unknown): StudioPublishValue => ({ state: 'value', value: v })
const line = (field: string, over: Partial<StudioPublishChange> = {}): StudioPublishChange => ({ id: `["p1","${field}"]`, productId: 'p1', sku: 'COAT-S', field, label: field === 'title' ? 'Title' : field, current: value('New title'),
  lastAccepted: value('Old title'), channel: value('Old title'), status: 'SEND', localChanged: true, channelChanged: false, selectable: true, selectedByDefault: true, reason: 'Nexus changed since the last accepted publish.', operation: 'replace', ...over })
const review = (over: Partial<StudioPublishReview> = {}): StudioPublishReview => ({ id: 'r1', productId: 'p1', scope: { channel: 'EBAY', marketplace: 'IT', accountId: 'a' }, accountLabel: 'Shop', aliasLabel: '', mode: 'live', action: 'update', excluded: 0,
  rows: [{ productId: 'p1', sku: 'COAT-S', title: 'Coat', existing: true, mode: 'partial' }], issues: [], expiresAt: '2026-12-28T17:15:00Z', changes: [line('title'), line('description', { status: 'SAME', current: value('Warm'), channel: value('Warm') })], ...over })
const TICKS = ['["p1","title"]']
const against = (now: Partial<StudioPublishReview>, was: Partial<StudioPublishReview> = {}, ticks = TICKS) => differences('eBay · IT', seenReview(review(was)), ticks, review(now))
const only = (found: ReturnType<typeof against>) => { expect(found).toHaveLength(1); return found[0] }

describe('nothing changed', () => {
  it('the same review, read later: another id, another end, the same everything', () => {
    expect(against({ id: 'r2', expiresAt: '2027-01-02T07:15:00Z', accountLabel: 'Shop (new name)' })).toEqual([])
  })
  it('the order of keys in a value is not a change', () => {
    expect(markOf({ a: 1, b: [{ c: 2, d: 3 }] })).toBe(markOf({ b: [{ d: 3, c: 2 }], a: 1 }))
    expect(markOf(['a', 'b'])).not.toBe(markOf(['b', 'a']))
  })
  it('the stock number of a new listing moves with every sale and is no change; its price and the limit per buyer are', () => {
    const create = (over: Record<string, unknown>) => ({ action: 'create' as const, changes: [line('__create__', { id: '["p1","__create__"]', channel: { state: 'absent' }, current: value({ Title: 'Coat', Quantity: '9', StartPrice: '99.00', QuantityRestrictionPerBuyer: { MaximumQuantity: '3' }, Variations: { Variation: [{ SKU: 'S', Quantity: '4' }] }, ...over }) })] })
    const ticks = ['["p1","__create__"]']
    expect(against(create({ Quantity: '2', Variations: { Variation: [{ SKU: 'S', Quantity: '0' }] } }), create({}), ticks)).toEqual([])
    expect(only(against(create({ StartPrice: '79.00' }), create({}), ticks))).toMatchObject({ kind: 'changed', text: expect.stringContaining('was changed in Nexus') })
    expect(against(create({ QuantityRestrictionPerBuyer: { MaximumQuantity: '1' } }), create({}), ticks)).toHaveLength(1)
  })
  it('a problem that stood there already on a field that is not ticked does not stop the rest', () => {
    const issues = [{ severity: 'error' as const, productId: 'p1', sku: 'COAT-S', field: 'description', message: 'The description is too long.' }]
    expect(against({ issues }, { issues })).toEqual([])
  })
  it('a field that Publish can not send there moves on the channel by itself: no change; a field it can send is one', () => {
    const end = (day: string, over = {}) => ({ changes: [line('title'), line('ListingDetails', { current: value({ BuyItNowPrice: '0' }), channel: value({ EndTime: day }), status: 'DIFFERS', selectable: false, reason: 'ListingDetails: unsupported by change-only Publish.', ...over })] })
    expect(against(end('2027-02-01'), end('2027-01-01'))).toEqual([])
    expect(only(against(end('2027-02-01', { selectable: true }), end('2027-01-01')))).toMatchObject({ kind: 'changed' })
    expect(only(against(end('2027-02-01', { selectable: true }), end('2027-01-01', { selectable: true })))).toMatchObject({ kind: 'changed' })
    expect(only(against(end('2027-01-01', { current: value({ BuyItNowPrice: '9' }) }), end('2027-01-01')))).toMatchObject({ kind: 'changed', text: expect.stringContaining('was changed in Nexus') })
  })
  it('a photo that the channel shows only as its own copy: a new address there says nothing', () => {
    const photo = (url: string, ours = 'https://nexus/1.jpg') => ({ changes: [line('pictures', { id: '["p1","pictures"]', label: 'Photos', current: value([ours]), channel: value([url]), status: 'SAME', reason: "Nexus has not changed since the last accepted publish (eBay shows its own copy, so only Nexus's side is compared); nothing will be sent." })] })
    expect(against(photo('https://i.ebayimg.com/2.jpg'), photo('https://i.ebayimg.com/1.jpg'), [])).toEqual([])
    expect(against(photo('https://i.ebayimg.com/1.jpg', 'https://nexus/2.jpg'), photo('https://i.ebayimg.com/1.jpg'), [])).toHaveLength(1)
  })
})

describe('something changed since the plan', () => {
  it('the value in Nexus, with both values in words', () => {
    expect(only(against({ changes: [line('title', { current: value('Newer title') }), review().changes![1]] }))).toEqual({ kind: 'changed', text: 'eBay · IT: Title of COAT-S was changed in Nexus (it was New title, it is Newer title now).' })
  })
  it('the value on the channel, also when Nexus is as it was', () => {
    expect(only(against({ changes: [line('title', { channel: value('Changed there'), status: 'DIFFERS' }), review().changes![1]] }))).toEqual({ kind: 'changed', text: 'eBay · IT: Title of COAT-S is not the same on the channel as it was (it was Old title, it is Changed there now).' })
  })
  it('a line that is not ticked counts too: the person said yes to what they saw', () => {
    expect(only(against({ changes: [line('title'), line('description', { current: value('Warm and dry'), channel: value('Warm') })] }))).toMatchObject({ kind: 'changed' })
  })
  it('somebody published it already: the channel holds the new value now', () => {
    expect(only(against({ changes: [line('title', { channel: value('New title'), status: 'SAME' }), review().changes![1]] }))).toMatchObject({ kind: 'changed' })
  })
  it('a line that came or went, a variation that came, went or goes another way', () => {
    expect(only(against({ changes: [line('title')] }))).toMatchObject({ text: expect.stringContaining('is not in the check any more') })
    expect(only(against({ changes: [...review().changes!, line('colour', { label: 'Colour' })] }))).toMatchObject({ text: 'eBay · IT: Colour of COAT-S is new in the check.' })
    const row = review().rows[0]
    expect(only(against({ rows: [row, { ...row, productId: 'p2', sku: 'COAT-M' }] }))).toMatchObject({ text: 'eBay · IT: COAT-M is new in this listing.' })
    expect(only(against({ rows: [] }))).toMatchObject({ text: 'eBay · IT: COAT-S is not in this listing any more.' })
    expect(only(against({ rows: [{ ...row, blocked: 'It is being ended.' }] }))).toMatchObject({ text: 'eBay · IT: COAT-S: It is being ended.' })
    expect(only(against({ rows: [{ ...row, startsAs: 'active' }] }))).toMatchObject({ kind: 'changed' })
  })
  it('a listing that is new was made in the meantime, or a listing is gone', () => {
    expect(only(against({ action: 'update' }, { action: 'create' })).text).toContain('The listing exists there now'.replace('The', 'the'))
    expect(only(against({ action: 'create' })).text).toContain('is not there any more')
  })
  it('a new note, a new thing that would be removed, a line that can not be ticked any more', () => {
    expect(only(against({ issues: [{ severity: 'warning', message: 'Changing a live variation theme can regroup its variants.' }] }))).toMatchObject({ kind: 'changed', text: expect.stringContaining('this is new: Changing a live') })
    expect(only(against({ removals: [{ productId: 'p1', sku: 'COAT-S', field: 'brand', label: 'Brand', value: 'X' }] })).text).toContain('would be removed there')
    expect(only(against({ changes: [line('title', { selectable: false, reason: 'eBay does not take it here.' }), review().changes![1]] })).text).toContain('eBay does not take it here.')
  })
  it('Shopify, which has no lines: the mark of the whole product', () => {
    const shopify = review({ changes: undefined, action: 'create', visibility: 'DRAFT' })
    expect(differences('Shopify', seenReview(shopify, 'mark-1'), [], shopify, 'mark-1')).toEqual([])
    expect(only(differences('Shopify', seenReview(shopify, 'mark-1'), [], shopify, 'mark-2')).text).toBe('Shopify: the product was changed since.')
    expect(only(differences('Shopify', seenReview(shopify, 'm'), [], { ...shopify, visibility: 'ACTIVE' }, 'm')).text).toContain('would start as active now')
  })
})

describe('a check says no, or gives no answer', () => {
  it('the price of a variation that is new on an Etsy listing counts; of one that Etsy holds, or of a listing that could not be read, it does not', () => {
    const plan = (added: number, held: number, live: object | null = { offerings: { OLD: {} } }) => ({ publication: { kind: 'etsy', listingId: 1, live, inventory: { products: [{ sku: 'OLD', offerings: [{ price: held }] }, { sku: 'NEW', offerings: [{ price: added }] }] } } })
    expect(priceMark(plan(10, 5))).toBe(priceMark(plan(10, 9)))
    expect(priceMark(plan(10, 5))).not.toBe(priceMark(plan(12, 5)))
    expect(priceMark(plan(10, 5, null))).toBeNull()
    expect(priceMark(undefined)).toBeNull(); expect(priceMark({ publication: { kind: 'amazon' } })).toBeNull()
  })
  it('a problem on a ticked field, a problem of the whole place, an earlier publish that waits', () => {
    expect(only(against({ issues: [{ severity: 'error', productId: 'p1', sku: 'COAT-S', field: 'title', message: 'The title is longer than 80 characters.' }] }))).toEqual({ kind: 'red', text: 'eBay · IT: COAT-S: The title is longer than 80 characters.' })
    expect(against({ issues: [{ severity: 'error', message: 'Reconnect Shop in Settings → Channels before publishing.' }] })).toContainEqual({ kind: 'red', text: 'eBay · IT: Reconnect Shop in Settings → Channels before publishing.' })
    expect(against({ id: null, issues: [{ severity: 'error', message: 'A previous publication still needs a result (x).' }] })[0]).toMatchObject({ kind: 'red' })
    expect(against({ id: null })[0]).toMatchObject({ kind: 'red', text: 'eBay · IT: this cannot be sent now.' })
  })
  it('the same problem as when it was planned stops a ticked field all the same', () => {
    const issues = [{ severity: 'error' as const, productId: 'p1', sku: 'COAT-S', field: 'title', message: 'Too long.' }]
    expect(against({ issues }, { issues })).toEqual([{ kind: 'red', text: 'eBay · IT: COAT-S: Too long.' }])
  })
  it('sending is off on this server', () => {
    expect(against({ mode: 'gated' })).toContainEqual({ kind: 'red', text: 'eBay · IT: sending to this channel is switched off on this server.' })
  })
  it('a channel that could not be read is not a change: it may be asked again', () => {
    const found = against({ changes: review().changes!.map(change => ({ ...change, channel: { state: 'unknown' as const, reason: 'timeout' }, status: 'CANNOT_COMPARE' as const, selectable: false, reason: 'The channel could not be compared: timeout' })) })
    expect(found.map(difference => difference.kind)).toEqual(['unread', 'unread'])
  })
})

describe('the ticked status changes', () => {
  const was: SeenAction = { key: 'k', label: 'Amazon · IT, End', action: 'end', reach: 'listing', sends: ['p1', 'p2'], warnings: ['COAT-S: 4 units at Amazon.'] }
  it('the same listings may go; other listings, none, or a new warning may not', () => {
    expect(actionDifferences([was], [{ ...was, label: 'x' }])).toEqual([])
    expect(actionDifferences([was], [{ ...was, sends: ['p1', 'p2', 'p3'] }])[0].text).toContain('2 then, 3 now')
    expect(actionDifferences([was], [{ ...was, reach: 'family' }])).toHaveLength(1)
    expect(actionDifferences([was], [])[0].text).toContain('would do nothing now')
    expect(actionDifferences([was], [{ ...was, warnings: [...was.warnings, 'COAT-M: new.'] }])[0].text).toContain('COAT-M: new.')
  })
})
