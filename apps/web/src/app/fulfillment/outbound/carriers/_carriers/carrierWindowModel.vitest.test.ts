/**
 * Outbound › Carriers (board O31Carriers) — carrierWindowModel: the window's address, the tabs per carrier, the card and
 * Connect words from real readings (or "not known" from an older API), the preferences without prefer toggles (#3170),
 * the sender table and the notices.
 */
import { describe, expect, it } from 'vitest'
import {
  BUILT_TABS, CARRIER_CODES, cardView, carrierTabs, connectNotice, connectView, disconnectNotice, keysWords, modeWords, parseCarrierParams,
  preferenceRows, refreshNotice, rotateNotice, senderRows, statusWords, testNotice, viaView, webhookView, whenWords, withCarrierParams,
  type CarrierRow, type CarriersAnswer,
} from './carrierWindowModel'

const NOW = new Date(2026, 11, 10, 12, 0).getTime()
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()

const row = (code: string, over: Partial<CarrierRow> = {}): CarrierRow => ({
  id: `c-${code}`, code, name: code, isActive: true, hasCredentials: true, lastUsedAt: null, lastVerifiedAt: null, lastErrorAt: null,
  lastError: null, preferences: null, ...over,
})
const answer = (items: CarrierRow[], extras: Partial<CarriersAnswer> = {}): CarriersAnswer => ({ items, ...extras })
const FULL = answer([row('SENDCLOUD', { lastVerifiedAt: at(10, 7), lastUsedAt: at(10, 8, 58) })], {
  modes: { SENDCLOUD: 'live', AMAZON_BUY_SHIPPING: 'off' },
  keys: { SENDCLOUD: { publicKeyEnd: '3F9A', integrationId: 418820 } },
  webhook: { secret: 'nexus', secretEnd: 'a91c', lastUpdateAt: at(10, 10, 31), lastUpdate: 'Parcel status changed' },
})

describe('the address', () => {
  it('reads ?carrier=&tab= (any case) and falls back to Connect for a tab the carrier does not have', () => {
    expect(parseCarrierParams('')).toEqual({ carrier: null, tab: 'connect' })
    expect(parseCarrierParams('?carrier=sendcloud&tab=sender')).toEqual({ carrier: 'SENDCLOUD', tab: 'sender' })
    expect(parseCarrierParams('carrier=MANUAL&tab=webhook')).toEqual({ carrier: 'MANUAL', tab: 'connect' })
    expect(parseCarrierParams('carrier=DHL&tab=prefs')).toEqual({ carrier: null, tab: 'connect' })
    // A tab drawn but not built in this PR opens Connect, never an empty tab.
    expect(parseCarrierParams('carrier=SENDCLOUD&tab=pickups')).toEqual({ carrier: 'SENDCLOUD', tab: 'connect' })
  })

  it('writes the state back, keeps the other keys and leaves the default tab out', () => {
    expect(withCarrierParams('', { carrier: 'SENDCLOUD', tab: 'connect' })).toBe('?carrier=SENDCLOUD')
    expect(withCarrierParams('order=o1', { carrier: 'AMAZON_BUY_SHIPPING', tab: 'prefs' })).toBe('?order=o1&carrier=AMAZON_BUY_SHIPPING&tab=prefs')
    expect(withCarrierParams('carrier=SENDCLOUD&tab=webhook', { carrier: null, tab: 'connect' })).toBe('')
    const round = parseCarrierParams(withCarrierParams('', { carrier: 'SENDCLOUD', tab: 'webhook' }))
    expect(round).toEqual({ carrier: 'SENDCLOUD', tab: 'webhook' })
  })
})

describe('the tabs', () => {
  it('follow the board per carrier, only the built ones', () => {
    expect(carrierTabs('SENDCLOUD').map((t) => t.label)).toEqual(['Connect', 'Sender', 'Preferences', 'Webhook'])
    expect(carrierTabs('AMAZON_BUY_SHIPPING').map((t) => t.label)).toEqual(['Connect', 'Preferences'])
    expect(carrierTabs('MANUAL').map((t) => t.label)).toEqual(['Connect'])
    expect([...BUILT_TABS].sort()).toEqual(['connect', 'prefs', 'sender', 'webhook'])
  })
})

describe('times', () => {
  it('says today, yesterday, a weekday and date, and the year only when it is another', () => {
    expect(whenWords(at(10, 7), NOW)).toBe('Today 07:00')
    expect(whenWords(at(9, 18, 12), NOW)).toBe('Yesterday 18:12')
    expect(whenWords(at(7, 9, 12), NOW)).toBe('Mon 7 Dec 09:12')
    expect(whenWords(new Date(2025, 11, 7, 9, 12).toISOString(), NOW)).toBe('Sun 7 Dec 2025 09:12')
    expect(whenWords('not a date', NOW)).toBe('—')
  })
})

describe('the cards', () => {
  it('Sendcloud connected and live, checked and used', () => {
    const c = cardView(FULL, 'SENDCLOUD', NOW)
    expect(c).toMatchObject({ on: true, button: 'Settings', verified: 'Checked Today 07:00', used: 'Last label Today 08:58' })
    expect(c.status).toEqual({ label: 'Connected', tone: 'success' })
    expect(c.mode?.label).toBe('Live')
  })

  it('a carrier without a row is not connected and offers Connect; Manual is always on with no mode', () => {
    expect(cardView(FULL, 'AMAZON_BUY_SHIPPING', NOW)).toMatchObject({ on: false, button: 'Connect', mode: null, verified: null })
    expect(cardView(FULL, 'MANUAL', NOW)).toMatchObject({ on: true, button: 'Settings', mode: null, status: { label: 'Always on' } })
    expect(cardView(answer([row('SENDCLOUD', { isActive: false })]), 'SENDCLOUD', NOW).status.label).toBe('Not connected')
  })

  it('a failed last check says so, with the error', () => {
    expect(statusWords(answer([row('SENDCLOUD', { lastError: '401 Unauthorized' })]), 'SENDCLOUD'))
      .toEqual({ label: 'Check failed', tone: 'danger', title: '401 Unauthorized' })
  })

  it('the mode is the server\'s switch; an older API that does not say shows none', () => {
    expect(modeWords(answer([], { modes: { SENDCLOUD: 'dry-run', AMAZON_BUY_SHIPPING: 'live' } }), 'SENDCLOUD')?.label).toBe('Dry run')
    expect(modeWords(answer([], { modes: { SENDCLOUD: 'test', AMAZON_BUY_SHIPPING: 'live' } }), 'SENDCLOUD')?.label).toBe('Test')
    expect(modeWords(answer([], { modes: { SENDCLOUD: 'live', AMAZON_BUY_SHIPPING: 'live' } }), 'AMAZON_BUY_SHIPPING')?.label).toBe('Live')
    expect(modeWords(answer([], { modes: { SENDCLOUD: 'live', AMAZON_BUY_SHIPPING: 'off' } }), 'AMAZON_BUY_SHIPPING')?.label).toBe('Off')
    expect(modeWords(answer([]), 'SENDCLOUD')).toBeNull()
    expect(modeWords(FULL, 'MANUAL')).toBeNull()
  })

  it('shows 8 of the 11 Sendcloud carriers until Show all 11, tagged by the connection', () => {
    const first = viaView(true, false)
    expect(first).toMatchObject({ count: '8 of 11', more: 'Show all 11' })
    expect(first.items).toHaveLength(8)
    expect(first.items[0]).toMatchObject({ name: 'BRT (Bartolini)', word: 'Via Sendcloud', tone: 'success' })
    const all = viaView(false, true)
    expect(all).toMatchObject({ count: '11', more: null })
    expect(all.items.at(-1)).toMatchObject({ name: 'DSV', word: 'Needs Sendcloud', tone: 'neutral' })
  })
})

describe('the Connect tab', () => {
  it('names the keys by their end only', () => {
    expect(keysWords(FULL, 'SENDCLOUD')).toBe('Public key ••••3F9A · Integration 418820')
    expect(keysWords(answer([row('SENDCLOUD')]), 'SENDCLOUD')).toBe('Keys stored')
    expect(keysWords(answer([]), 'SENDCLOUD')).toBe('No keys yet')
    expect(keysWords(FULL, 'AMAZON_BUY_SHIPPING')).toBe('Uses the Amazon seller connection')
    expect(keysWords(FULL, 'MANUAL')).toBe('Nothing to connect')
  })

  it('lists the facts, the failed check and the notes as drawn', () => {
    expect(connectView(FULL, 'SENDCLOUD', NOW)).toMatchObject({ checked: 'Today 07:00', lastLabel: 'Today 08:58', problem: null, note: null })
    const failing = answer([row('SENDCLOUD', { lastError: 'Keys refused', lastErrorAt: at(10, 9) })])
    expect(connectView(failing, 'SENDCLOUD', NOW).problem).toBe('Today 09:00 · Keys refused')
    expect(connectView(FULL, 'MANUAL', NOW).note).toMatch(/^Manual labels need no keys/)
    expect(connectView(FULL, 'AMAZON_BUY_SHIPPING', NOW).note).toMatch(/It is off here: no Buy Shipping label is bought\.$/)
    expect(connectView(answer([]), 'AMAZON_BUY_SHIPPING', NOW).note).toMatch(/\(NEXUS_ENABLE_AMAZON_BUY_SHIPPING\)\.$/)
  })
})

describe('preferences (#3170: no prefer cheapest / fastest)', () => {
  it('Sendcloud: rate list, service by destination, then the signature stored only', () => {
    const rows = preferenceRows('SENDCLOUD', null)
    expect(rows.map((r) => [r.title, r.on, r.storedOnly])).toEqual([
      ['Show in the rate list', true, false],
      ['Pick a service by destination', true, false],
      ['Ask for a signature', false, true],
    ])
    expect(JSON.stringify(rows)).not.toMatch(/cheapest|fastest/i)
  })

  it('Amazon has no service pick; Manual has none; stored values win over the defaults', () => {
    expect(preferenceRows('AMAZON_BUY_SHIPPING', { includeInRateShop: false, requireSignature: true }).map((r) => [r.key, r.on]))
      .toEqual([['includeInRateShop', false], ['requireSignature', true]])
    expect(preferenceRows('MANUAL', null)).toEqual([])
  })
})

describe('the sender table', () => {
  const warehouses = [
    { id: 'w1', code: 'IT-MAIN', name: 'Riccione main warehouse', sendcloudSenderId: 9001, defaultCarrierAccountId: null },
    { id: 'w2', code: 'IT-NORD', name: 'IT-NORD', sendcloudSenderId: 777, defaultCarrierAccountId: 'gone' },
  ]
  const senders = [{ id: 9001, contactName: 'Riccione warehouse', companyName: null, city: 'Riccione' }]
  const accounts = [
    { id: 'a1', accountLabel: 'North warehouse', mode: 'production', isActive: true, hasCredentials: true },
    { id: 'a2', accountLabel: 'Sandbox test', mode: 'sandbox', isActive: true, hasCredentials: false },
  ]

  it('one row per warehouse with its stored sender and account, the defaults first', () => {
    const [main, north] = senderRows(warehouses, senders, accounts)
    expect(main).toMatchObject({ warehouse: 'IT-MAIN · Riccione main warehouse', sender: '9001', account: '' })
    expect(main!.senderOptions.map((o) => o.label)).toEqual(['No sender: uses the Sendcloud default', 'Riccione warehouse · sender 9001'])
    expect(main!.accountOptions).toEqual([
      { value: '', label: 'Main account' },
      { value: 'a1', label: 'North warehouse', disabled: false },
      { value: 'a2', label: 'Sandbox test (test) · not usable: no keys or switched off', disabled: true },
    ])
    // A name equal to its code is said once; a stored sender or account no longer listed still shows what is stored.
    expect(north!.warehouse).toBe('IT-NORD')
    expect(north!.senderOptions.at(-1)).toEqual({ value: '777', label: 'Sender 777 (not in Sendcloud\'s list)' })
    expect(north!.accountOptions.at(-1)).toEqual({ value: 'gone', label: 'An account that no longer exists' })
  })
})

describe('the webhook', () => {
  it('shows the secret\'s end, where else it comes from, and the last update', () => {
    expect(webhookView(FULL, NOW)).toEqual({ secret: '••••a91c', secretMono: true, last: 'Today 10:31 · Parcel status changed' })
    const server = answer([], { webhook: { secret: 'server', secretEnd: null, lastUpdateAt: null, lastUpdate: null } })
    expect(webhookView(server, NOW)).toEqual({ secret: 'The server\'s (NEXUS_SENDCLOUD_WEBHOOK_SECRET)', secretMono: false, last: 'None received yet' })
    const none = answer([], { webhook: { secret: 'none', secretEnd: null, lastUpdateAt: null, lastUpdate: null } })
    expect(webhookView(none, NOW).secret).toBe('None: Sendcloud\'s updates are refused')
    expect(webhookView(answer([]), NOW)).toEqual({ secret: '—', secretMono: false, last: '—' })
  })
})

describe('notices', () => {
  it('test: works live, works in a dry run, fails with the reason', () => {
    expect(testNotice('Sendcloud', true, { ok: true, dryRun: false, env: 'production' }).description).toMatch(/real labels \(live\)\.$/)
    expect(testNotice('Sendcloud', true, { ok: true, dryRun: true }).description).toMatch(/dry run/)
    expect(testNotice('Sendcloud', true, { ok: false, reason: 'HTTP 401' })).toMatchObject({ tone: 'danger', description: 'HTTP 401' })
    expect(testNotice('Sendcloud', false, null).tone).toBe('danger')
  })

  it('connect, disconnect, new secret and numbers rebuilt', () => {
    expect(connectNotice('SENDCLOUD', true, null).title).toBe('Sendcloud connected')
    expect(connectNotice('SENDCLOUD', false, { error: 'Sendcloud rejected the credentials: 401' })).toMatchObject({ tone: 'danger', description: 'Sendcloud rejected the credentials: 401' })
    expect(disconnectNotice(true, null)).toMatchObject({ tone: 'warning', title: 'Sendcloud disconnected' })
    expect(rotateNotice(200, { secret: 's3cret' })).toMatchObject({ tone: 'success', secret: 's3cret' })
    expect(rotateNotice(200, {}).tone).toBe('danger')
    expect(rotateNotice(400, { error: 'Sendcloud is not connected.' })).toMatchObject({ title: 'No new secret was made', description: 'Sendcloud is not connected.' })
  })

  it('never says the old secret still works when the outcome is unknown (gateway answers, a bare 500)', () => {
    for (const [status, body] of [[502, null], [503, null], [504, null], [500, null]] as const) {
      const n = rotateNotice(status, body)
      expect(n).toMatchObject({ tone: 'danger', title: 'Outcome unknown' })
      expect(n.description).toContain("compare the secret's end after the reload")
      expect(n.description).not.toContain('still works')
      expect(n.secret).toBeUndefined()
    }
    // A 500 that carries Nexus's own error is a known failure.
    expect(rotateNotice(500, { error: 'Could not store the secret.' }).title).toBe('No new secret was made')
    expect(refreshNotice(true, { carriersScanned: 1 }).description).toContain('(1 carrier)')
    expect(refreshNotice(false, { error: 'boom' })).toMatchObject({ tone: 'danger', description: 'boom' })
  })

  it('every carrier has a card', () => {
    expect(CARRIER_CODES.map((c) => cardView(FULL, c, NOW).name)).toEqual(['Sendcloud', 'Amazon Buy Shipping', 'Manual labels'])
  })
})
