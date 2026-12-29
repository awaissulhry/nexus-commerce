/**
 * Messages — the rules without a database: which way an answer goes and why not (the switches: message-ways.vitest.test.ts), the one
 * health line of a channel, body sizes out of a garment table, which right each route needs, and which database the made-up chats may touch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

import { permissionForRoute } from '../../lib/auth/permissions-manifest.js'
import { foreignDatabase } from '../../scripts/seed-messages-guard.js'
import type { MessageWay } from '@nexus/shared/messages'
import { composerOf, openOnChannel, routeOf, routeRefusal, type RouteInput, type RouteOrder, type RouteThread } from './message-route.js'
import type { Switches } from './message-ways.js'
import { bodyFromGarment, keptWords, readBodySizes } from './size-stock.js'
import { bandHealth, type HealthSource } from './source-health.js'

const NOW = new Date('2027-01-07T12:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)
const thread = (over: Partial<RouteThread> = {}): RouteThread => ({ channel: 'AMAZON', marketplace: 'IT', replyTo: null, externalThreadId: null, externalListingId: null, purgedAt: null, lastInAt: null, language: null, ...over })
const order = (over: Partial<RouteOrder> = {}): RouteOrder => ({ id: 'o', channelOrderId: '405-0000000-0000001', marketplace: 'IT', status: 'PROCESSING', fulfillmentMethod: 'FBM', customerEmail: 'none', shippingAddress: { CountryCode: 'IT' }, ...over })
const input = (over: Partial<RouteInput> = {}): RouteInput => ({ thread: thread(), order: order(), source: null, connection: null, now: NOW, ...over })

afterEach(() => { vi.unstubAllEnvs() })

describe('the way out', () => {
  it('Amazon answers by mail once the buyer wrote, else asks through Amazon; the others have one way', () => {
    expect(routeOf(thread())).toBe('AMAZON')
    expect(routeOf(thread({ replyTo: 'm@marketplace.example.test' }))).toBe('AMAZON')
    expect(routeOf(thread({ replyTo: 'm@marketplace.example.test', lastInAt: NOW }))).toBe('AMAZON_MAIL')
    expect(['EBAY', 'ETSY', 'SHOPIFY', 'INSTAGRAM', 'MESSENGER', 'WOOCOMMERCE'].map((channel) => routeOf(thread({ channel })))).toEqual(['EBAY', 'ETSY', 'EMAIL', 'INSTAGRAM', 'MESSENGER', 'EMAIL'])
  })

  it.each([
    ['no order', 'AMAZON', input({ order: null }), 'CHANNEL_FORBIDS'],
    ['Amazon ships it', 'AMAZON', input({ order: order({ fulfillmentMethod: 'FBA' }) }), 'CHANNEL_FORBIDS'],
    ['Amazon ships a shop order for us (MCF)', 'AMAZON', input({ order: order({ activeMcf: 1 }) }), 'CHANNEL_FORBIDS'],
    ['the parcel has left', 'AMAZON', input({ order: order({ status: 'SHIPPED' }) }), 'CHANNEL_FORBIDS'],
    ['we ship, not left yet', 'AMAZON', input(), null],
    ['Amazon does not know our sending address', 'AMAZON_MAIL', input({ source: { kind: 'AMAZON_MAIL', address: 'a@in.example.test', sendingAddress: null } }), 'NOT_CONNECTED'],
    ['the buyer is erased', 'AMAZON_MAIL', input({ thread: thread({ purgedAt: NOW }) }), 'PURGED'],
    ['the name is erased, Amazon’s masked address is still there', 'AMAZON_MAIL', input({ thread: thread({ purgedAt: NOW, replyTo: 'p@marketplace.example.test' }), source: { sendingAddress: 'us@example.test', address: null, kind: 'AMAZON_MAIL' } }), null],
    ['the eBay sign-in ended', 'EBAY', input({ thread: thread({ channel: 'EBAY', externalThreadId: 'c' }), connection: { grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'], authStatus: 'needs_reauth' } }), 'NOT_CONNECTED'],
    ['eBay gave no message right', 'EBAY', input({ thread: thread({ channel: 'EBAY', externalThreadId: 'c' }), connection: { grantedScopes: [], authStatus: 'connected' } }), 'NOT_CONNECTED'],
    ['no eBay item and no conversation', 'EBAY', input({ thread: thread({ channel: 'EBAY', replyTo: 'test_rider' }), connection: { grantedScopes: ['https://api.ebay.com/oauth/api_scope/commerce.message'], authStatus: 'connected' } }), 'NO_ADDRESS'],
    ['no address in the shop order', 'EMAIL', input({ thread: thread({ channel: 'SHOPIFY' }) }), 'NO_ADDRESS'],
    ['the buyer opted out', 'EMAIL', input({ thread: thread({ channel: 'SHOPIFY', replyTo: 'a@example.test' }), optedOut: true }), 'OPTED_OUT'],
    ['Etsy: copy only, never refused', 'ETSY', input({ thread: thread({ channel: 'ETSY', purgedAt: NOW }) }), null],
  ] as const)('%s', (_name, route, given, code) => expect(routeRefusal(route, given)?.code ?? null).toBe(code))

  it('the write box: open when the channel’s switch is on, else it says where to switch it on; Etsy is copied', () => {
    const on = (way: MessageWay): Switches => ({ words: { [way]: { on: true, at: NOW.toISOString(), by: 'u' } }, mails: true })
    const none: Switches = { words: {}, mails: true }
    const box = (given: RouteInput, switches: Switches) => composerOf({ ...given, market: 'IT', switches })
    expect(box(input(), on('AMAZON'))).toMatchObject({ live: true, held: null, language: 'it', route: 'AMAZON' })
    expect(box(input(), none)).toMatchObject({ live: false, heldCode: 'SENDING_OFF', held: 'Answers from Nexus are off for Amazon. You can switch them on in Messages › Settings.' })
    expect(box(input(), on('EBAY'))).toMatchObject({ live: false, heldCode: 'SENDING_OFF' })
    const shop = input({ thread: thread({ channel: 'SHOPIFY', replyTo: 'a@example.test' }) })
    expect(box(shop, on('EMAIL'))).toMatchObject({ live: true })
    expect(box(shop, { ...on('EMAIL'), mails: false })).toMatchObject({ live: false, heldCode: 'SENDING_OFF', held: expect.stringContaining('Set up the mail') })
    // What the channel itself forbids stands before the switch.
    expect(box(input({ order: order({ fulfillmentMethod: 'FBA' }) }), on('AMAZON'))).toMatchObject({ live: false, heldCode: 'CHANNEL_FORBIDS' })
    expect(box(input({ thread: thread({ channel: 'ETSY' }) }), none)).toMatchObject({ copyOnly: true, held: null, live: false })
  })

  it('the link to the channel: the right Amazon country; an Etsy chat number only when it is one', () => {
    const at = (market: string | null) => openOnChannel(thread(), { number: '405-1', market })!.url
    expect([at('IT'), at('UK'), at('DE')]).toEqual(['it', 'co.uk', 'de'].map((site) => `https://sellercentral.amazon.${site}/messaging/inbox?orderId=405-1`))
    const etsy = (externalThreadId: string | null) => openOnChannel(thread({ channel: 'ETSY', externalThreadId }), null)!.url
    expect([etsy('1234567890'), etsy('../../evil'), etsy('12@evil.example'), etsy(null)]).toEqual(['https://www.etsy.com/messages/1234567890', ...Array(3).fill('https://www.etsy.com/messages')])
    expect(openOnChannel(thread({ channel: 'EBAY' }), null)).toBeNull()
  })
})

describe('is the channel alive (one account: source-health.vitest.test.ts)', () => {
  const source = (over: Partial<HealthSource> = {}): HealthSource => ({ id: 's', kind: 'AMAZON_MAIL', label: 'Amazon IT', isOn: true, lastInAt: hoursAgo(1), lastReadAt: null, lastReadError: null, lastFailureAt: null, silentAfterHours: 48, connectionStatus: null, ...over })
  it('one line per channel: the worst account speaks; some alive and some not = "1 of 2 live"', () => {
    const band = bandHealth([source({ id: 'a' }), source({ id: 'b', lastInAt: null }), source({ id: 'c', kind: 'EBAY_API', lastReadAt: NOW }), source({ id: 'd', kind: 'EBAY_API', lastReadAt: hoursAgo(1), lastReadError: 'x' })], NOW)
    expect(band.map(({ id, tone, words }) => [id, tone, words])).toEqual([['AMAZON', 'warning', '1 of 2 live'], ['EBAY', 'danger', 'The last read broke']])
  })
})

describe('body sizes', () => {
  it('garment minus room = body; a measure without room is never shown', () => {
    expect(bodyFromGarment({ measures: ['chest', 'waist', 'sleeve'], sizes: [{ name: 'M', chest: 106, waist: 94, sleeve: 62.5 }, { name: 'L', chest: 112.5 }], room: { chest: [6, 16] } })).toEqual({ measures: ['chest'], sizes: [{ name: 'M', chest: [90, 100] }, { name: 'L', chest: [97, 107] }] })
    expect(bodyFromGarment({ measures: ['chest'], sizes: [{ name: 'M', chest: 106 }] })).toBeNull()
    expect(bodyFromGarment({ measures: ['sleeve'], sizes: [{ name: 'M', sleeve: 62 }], room: { sleeve: [1, 2] } })).toBeNull()
    expect(bodyFromGarment(null)).toBeNull()
  })

  it('a table a person typed is checked in words', () => {
    const good = { measures: ['chest', 'height'], sizes: [{ name: 'M', chest: [94, 98], height: [170, 178] }, { name: 'L', chest: [98, 102] }] }
    expect(readBodySizes(good)).toEqual(good)
    for (const [bad, words] of [
      [{}, /1 to 6 measures/], [{ measures: ['chest'], sizes: [] }, /1 to 40 sizes/], [{ measures: ['chest'], sizes: [{ name: 'M' }, { name: ' m' }] }, /twice/],
      [{ measures: ['chest'], sizes: [{ name: 'M', chest: [98, 94] }] }, /from the small one to the big one/], [{ measures: ['chest'], sizes: [{ name: 'M', chest: '94' }] }, /two numbers/],
    ] as const) expect(() => readBodySizes(bad), JSON.stringify(bad)).toThrow(words)
  })
})

describe('which right a route needs', () => {
  it.each([
    ['GET', '/api/messages/threads', 'messages.view'], ['GET', '/api/messages/threads/:id', 'messages.view'], ['GET', '/api/messages/events', 'messages.view'],
    ['POST', '/api/messages/check', 'messages.view'], ['POST', '/api/messages/for-order/:orderId', 'messages.view'],
    ['POST', '/api/messages/threads/:id/send', 'messages.send'], ['POST', '/api/messages/threads/:id/notes', 'messages.send'], ['POST', '/api/messages/threads/state', 'messages.send'],
    ['DELETE', '/api/messages/threads', 'messages.manage'], ['POST', '/api/messages/threads/delete-for-good', 'messages.manage'],
    ['PUT', '/api/messages/settings', 'messages.manage'], ['POST', '/api/messages/automation/mode', 'messages.manage'], ['PUT', '/api/messages/automation/rules/:id', 'messages.manage'], ['PATCH', '/api/messages/sources/:id', 'messages.manage'],
    // Seeing whether answers go out is for all; the windows before a yes, and the press, only for who may manage.
    ['GET', '/api/messages/ways', 'messages.view'], ['GET', '/api/messages/ways/:way', 'messages.manage'], ['POST', '/api/messages/ways/:way', 'messages.manage'], ['GET', '/api/messages/automation/send-ask', 'messages.manage'], ['POST', '/api/messages/automation/pause', 'messages.send'],
  ])('%s %s: %s', (method, path, right) => expect(permissionForRoute(method, path)).toBe(right))
})

describe('the made-up chats go only into a local database that is no real one', () => {
  it.each([
    ['postgresql://u:p@127.0.0.1:5432/nexus_look_test', true], ['postgresql://u@localhost/nexus_development', true], ['postgresql://u@[::1]:5432/look', true],
    ['postgresql://u@db.example.com/nexus_test', false], ['postgresql://u@127.0.0.1/nexus', false], ['postgresql://u@127.0.0.1/contest', false], ['postgresql://u@127.0.0.1/prod_test', false],
    ['postgresql://u@127.0.0.1.example.com/nexus_test', false], ['not a url', false], [undefined, false],
  ])('%s: %s', (url, allowed) => expect(foreignDatabase(url) === null).toBe(allowed))
})

describe('the pieces kept for an order', () => {
  it('a size that is a number stands apart from how many: "1 52" read as one number', () => {
    expect([keptWords([]), keptWords([{ size: '52', units: 1 }]), keptWords([{ size: 'M', units: 2 }]), keptWords([{ size: '52', units: 1 }, { size: '54', units: 1 }])])
      .toEqual([null, '1 × 52 is kept for this order.', '2 × M are kept for this order.', '1 × 52 and 1 × 54 are kept for this order.'])
  })
})
