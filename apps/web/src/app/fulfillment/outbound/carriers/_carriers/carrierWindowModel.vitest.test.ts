/**
 * Outbound › Carriers (board O31Carriers) — carrierWindowModel: the window's address, the tabs per carrier, the card and
 * Connect words from real readings (or "not known" from an older API), the preferences without prefer toggles (#3170),
 * the sender table and the notices.
 */
import { describe, expect, it } from 'vitest'
import {
  BUILT_TABS, CARRIER_CODES, EMPTY_ACCOUNT, accountShown, loadMappingServices, mappingSaved, mappingServicesCountry, mappingServicesNote,
  marketCountry, reusedNotice, servicesForForm, servicesPath, EMPTY_MAPPING, NOT_CONNECTED_HELD, accountRows, accountTestNotice, addAccountNotice, cardView,
  carrierTabs, connectNotice, connectView, disconnectNotice, keysWords, mappingHint, mappingNotice, mappingRows, modeWords,
  newAccountBody, newAccountHeld, newMappingBody, newMappingHeld, ordersFromWords, parseCarrierParams, preferenceRows, refreshNotice,
  rotateNotice, senderRows, serviceOptions, serviceRows, statusWords, syncNotice, testNotice, viaView, webhookView, WEBHOOK_STEPS, onTimeView, accountMapRows,
  untimedWords,
  withCarrierParams, type CarrierAccount, type CarrierRow, type CarriersAnswer, type Mapping, type Service, type Warehouse,
} from './carrierWindowModel'
import { moneyWords } from '../../../_lib/money'
import { whenWords } from '../../../_lib/whenWords'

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
    // A tab the carrier does not have opens Connect, never an empty tab (Pickups is Sendcloud's only).
    expect(parseCarrierParams('carrier=SENDCLOUD&tab=pickups')).toEqual({ carrier: 'SENDCLOUD', tab: 'pickups' })
    expect(parseCarrierParams('carrier=MANUAL&tab=pickups')).toEqual({ carrier: 'MANUAL', tab: 'connect' })
    expect(parseCarrierParams('carrier=MANUAL&tab=metrics')).toEqual({ carrier: 'MANUAL', tab: 'metrics' })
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
    expect(carrierTabs('SENDCLOUD').map((t) => t.label)).toEqual(['Connect', 'Accounts', 'Services', 'Sender', 'Preferences', 'Pickups', 'Metrics', 'Webhook'])
    expect(carrierTabs('AMAZON_BUY_SHIPPING').map((t) => t.label)).toEqual(['Connect', 'Preferences', 'Metrics'])
    expect(carrierTabs('MANUAL').map((t) => t.label)).toEqual(['Connect', 'Metrics'])
    expect([...BUILT_TABS].sort()).toEqual(['accounts', 'connect', 'metrics', 'pickups', 'prefs', 'sender', 'services', 'webhook'])
    expect(parseCarrierParams('carrier=SENDCLOUD&tab=accounts')).toEqual({ carrier: 'SENDCLOUD', tab: 'accounts' })
    expect(parseCarrierParams('carrier=AMAZON_BUY_SHIPPING&tab=services')).toEqual({ carrier: 'AMAZON_BUY_SHIPPING', tab: 'connect' })
  })
})

describe('times', () => {
  it('says today, yesterday, a weekday and date, and the year only when it is another', () => {
    expect(whenWords(at(10, 7), { now: NOW })).toBe('Today 07:00')
    expect(whenWords(at(9, 18, 12), { now: NOW })).toBe('Yesterday 18:12')
    expect(whenWords(at(7, 9, 12), { now: NOW })).toBe('Mon 7 Dec 09:12')
    expect(whenWords(new Date(2025, 11, 7, 9, 12).toISOString(), { now: NOW })).toBe('Sun 7 Dec 2025 09:12')
    expect(whenWords('not a date', { now: NOW })).toBe('—')
  })
})

describe('the cards', () => {
  it('Sendcloud connected and live, checked and used', () => {
    const c = cardView(FULL, 'SENDCLOUD', NOW)
    expect(c).toMatchObject({ on: true, button: 'Settings', verified: 'Checked Today 07:00', used: 'Last label Today 08:58' })
    expect(c.status).toEqual({ label: 'Connected', tone: 'success' })
    expect(c.mode?.label).toBe('Live')
  })

  it('Sendcloud without a row is not connected; Buy Shipping is used through Amazon (R-V12); Manual is always on with no mode', () => {
    expect(cardView(FULL, 'AMAZON_BUY_SHIPPING', NOW)).toMatchObject({ on: true, button: 'Settings', mode: { label: 'Off' }, verified: null, status: { label: 'Used through Amazon' } })
    expect(cardView(answer([]), 'AMAZON_BUY_SHIPPING', NOW).status.label).not.toBe('Not connected')
    // Missing, inactive (EOD's Mark picked up may write one) or active: always "Used through Amazon", never broken.
    for (const items of [[], [row('AMAZON_BUY_SHIPPING', { isActive: false, lastError: 'old' })], [row('AMAZON_BUY_SHIPPING', { isActive: true, lastError: 'old' })]]) {
      expect(cardView(answer(items), 'AMAZON_BUY_SHIPPING', NOW)).toMatchObject({ on: true, button: 'Settings', status: { label: 'Used through Amazon' } })
      expect(connectView(answer(items), 'AMAZON_BUY_SHIPPING', NOW).problem).toBeNull()
    }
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

  it('board O31: all 11 Sendcloud carriers as chips with what each does; the full words in the title', () => {
    const on = viaView(true)
    expect(on).toMatchObject({ count: '11', note: 'All 11 print through Sendcloud' })
    expect(on.items).toHaveLength(11)
    expect(on.items[0]).toMatchObject({ short: 'BRT', caps: ['label', 'rates', 'pickup', 'cod'], title: 'BRT (Bartolini) · Via Sendcloud · Italy · labels, rates, pickup, cash on delivery', tone: 'neutral' })
    expect(on.items.find((v) => v.code === 'DPD')!.caps).toEqual(['label', 'pickup'])
    const off = viaView(false)
    expect(off.note).toBe('Connect Sendcloud to print these 11')
    expect(off.items.at(-1)).toMatchObject({ short: 'DSV', title: 'DSV · Needs Sendcloud · EU + world · heavy goods', tone: 'muted' })
  })

  it('the connection card\'s on-time bar: on time of the shipments with a ship-by', () => {
    expect(onTimeView({ onTimeCount: 231, lateCount: 17 })).toEqual({ pct: '93.1 %', value: (231 / 248) * 100, line: '231 of 248 shipments · 17 late' })
    expect(onTimeView({ onTimeCount: 0, lateCount: 0 })).toBeNull()
    expect(onTimeView({ onTimeCount: 1, lateCount: 0 })!.line).toBe('1 of 1 shipment · 0 late')
    expect(onTimeView({ onTimeCount: 231, lateCount: 17 }, { onTime: true })!.line).toBe('231 of 248 shipments on time · 17 late')
    expect(onTimeView(null)).toBeNull()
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
    expect(connectView(FULL, 'SENDCLOUD', NOW)).toMatchObject({ checked: 'Today 07:00', lastLabel: 'Today 08:58', problem: null, note: expect.stringContaining('It is set to “Live”.') })
    const failing = answer([row('SENDCLOUD', { lastError: 'Keys refused', lastErrorAt: at(10, 9) })])
    expect(connectView(failing, 'SENDCLOUD', NOW).problem).toBe('Today 09:00 · Keys refused')
    expect(connectView(FULL, 'MANUAL', NOW).note).toMatch(/^Manual labels need no keys/)
    expect(connectView(FULL, 'AMAZON_BUY_SHIPPING', NOW).note).toMatch(/It is off here: no Buy Shipping label is bought\.$/)
    expect(connectView(answer([]), 'AMAZON_BUY_SHIPPING', NOW).note).toBe('Whether Amazon Buy Shipping buys real labels is a server setting.')
  })

  it('Manual labels read their last label from the per-code answer (they have no row); a row wins', () => {
    const last = answer([], { lastLabelAt: { MANUAL: at(10, 8) } })
    expect(cardView(last, 'MANUAL', NOW).used).toBe('Last label Today 08:00')
    expect(connectView(last, 'MANUAL', NOW).lastLabel).toBe('Today 08:00')
    expect(cardView(FULL, 'MANUAL', NOW).used).toBeNull()
  })

  it('no word names a server variable (R-V4)', () => {
    const words = [
      modeWords(answer([], { modes: { SENDCLOUD: 'dry-run', AMAZON_BUY_SHIPPING: 'off' } }), 'SENDCLOUD')?.title,
      modeWords(answer([], { modes: { SENDCLOUD: 'dry-run', AMAZON_BUY_SHIPPING: 'off' } }), 'AMAZON_BUY_SHIPPING')?.title,
      connectView(FULL, 'AMAZON_BUY_SHIPPING', NOW).note,
      connectView(FULL, 'SENDCLOUD', NOW).note,
    ]
    for (const w of words) expect(w).not.toMatch(/NEXUS_|[A-Z]{3,}_[A-Z]{3,}/)
  })

  it('names the shipments the on-time share leaves out', () => {
    expect(untimedWords({ shipmentCount: 88, onTimeCount: 77, lateCount: 9 })).toBe('2 without a ship-by not counted')
    expect(untimedWords({ shipmentCount: 86, onTimeCount: 77, lateCount: 9 })).toBeNull()
  })
})

describe('preferences (#3170: no prefer cheapest / fastest)', () => {
  it('Sendcloud: rate list and service by destination; no switch that nothing reads', () => {
    const rows = preferenceRows('SENDCLOUD', { requireSignature: true })
    expect(rows.map((r) => [r.title, r.on])).toEqual([['Show in the rate list', true], ['Pick a service by destination', true]])
    expect(JSON.stringify(rows)).not.toMatch(/cheapest|fastest/i)
  })

  it('Amazon asks for a signature with its own switch; one set before labels read it stays off and says so', () => {
    const rows = preferenceRows('AMAZON_BUY_SHIPPING', { includeInRateShop: false, requireSignature: true })
    expect(rows.map((r) => [r.key, r.on])).toEqual([['includeInRateShop', false], ['signatureOnLabels', false]])
    expect(rows[1].text).toContain('It can cost more: the price you see before you buy includes it.')
    expect(rows[1].text).toContain('Switch it on again to use it.')
    const on = preferenceRows('AMAZON_BUY_SHIPPING', { requireSignature: true, signatureOnLabels: true })[1]
    expect([on.on, on.text.includes('again')]).toEqual([true, false])
    expect(preferenceRows('MANUAL', null)).toEqual([])
  })

  it('live or test: said plainly, no button for it', () => {
    expect(connectView(FULL, 'SENDCLOUD', NOW).note).toContain('it cannot be switched here')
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
  it('shows the address, the secret\'s end or where else it comes from, and the last message', () => {
    expect(webhookView(FULL, NOW)).toEqual({ address: '/api/webhooks/sendcloud', secret: '••••a91c', secretMono: true, last: 'Today 10:31 · Parcel status changed', steps: null })
    const of = (secret: 'server' | 'key' | 'none') => webhookView(answer([], { webhook: { address: 'https://api.example.test/api/webhooks/sendcloud', secret, secretEnd: null, lastUpdateAt: null, lastUpdate: null } }), NOW)
    expect(of('server')).toEqual({ address: 'https://api.example.test/api/webhooks/sendcloud', secret: 'Set on the server', secretMono: false, last: 'None came yet', steps: WEBHOOK_STEPS })
    expect(of('key').secret).toBe('The secret key of your Sendcloud keys')
    expect(of('none').secret).toBe('None: Sendcloud\'s messages are refused')
    expect(webhookView(answer([]), NOW)).toEqual({ address: '/api/webhooks/sendcloud', secret: '—', secretMono: false, last: '—', steps: null })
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

describe('the accounts', () => {
  const warehouses: Warehouse[] = [
    { id: 'w1', code: 'IT-MAIN', name: 'Riccione main warehouse', isDefault: true, sendcloudSenderId: null, defaultCarrierAccountId: null },
    { id: 'w2', code: 'IT-NORD', name: 'North warehouse', sendcloudSenderId: null, defaultCarrierAccountId: 'a1' },
    { id: 'w3', code: 'IT-RET', name: 'IT-RET', sendcloudSenderId: null, defaultCarrierAccountId: null },
  ]
  const accounts: CarrierAccount[] = [
    { id: 'a1', accountLabel: 'North warehouse', mode: 'production', isActive: true, hasCredentials: true, lastVerifiedAt: at(7, 9, 12) },
    { id: 'a2', accountLabel: 'Sandbox test', mode: 'sandbox', isActive: true, hasCredentials: false },
    { id: 'a3', accountLabel: 'Old', mode: 'sandbox', isActive: false, hasCredentials: true, lastVerifiedAt: at(4, 16), lastError: 'HTTP 401', lastErrorAt: at(9, 8) },
  ]

  it('the main account first (the connection: the server\'s mode, its last check), then each account with the warehouses that use it', () => {
    const [main, north, sandbox, old] = accountRows(FULL, accounts, warehouses, NOW)
    expect(main).toMatchObject({ id: 'main', main: true, name: 'Main account', usedBy: 'IT-MAIN · Riccione main warehouse (default), IT-RET', lastTest: 'Today 07:00', testHeld: null })
    expect(main!.mode).toMatchObject({ label: 'Live', tone: 'success' })
    expect(north).toMatchObject({ main: false, name: 'North warehouse', usedBy: 'IT-NORD · North warehouse', lastTest: 'Mon 7 Dec 09:12', testHeld: null })
    expect(north!.mode).toMatchObject({ label: 'Live', tone: 'success' })
    // The account's mode is only its label: its title says the server decides.
    expect(sandbox!.mode).toMatchObject({ label: 'Test', tone: 'warning' })
    expect(sandbox!.mode!.title).toMatch(/server setting/)
    expect(sandbox).toMatchObject({ usedBy: 'No warehouse', lastTest: 'Not yet', testHeld: 'No keys saved on this account' })
    // A failure after the last good check is said, with the error in full on the cell.
    expect(old).toMatchObject({ lastTest: 'Failed Yesterday 08:00', lastTestTitle: 'HTTP 401', testHeld: 'This account is switched off.' })
  })

  it('the main account in a test or dry run says so; not connected, every Test is held with the reason', () => {
    const dry = answer(FULL.items, { modes: { SENDCLOUD: 'dry-run', AMAZON_BUY_SHIPPING: 'off' } })
    expect(accountRows(dry, [], warehouses, NOW)[0]!.mode?.label).toBe('Dry run')
    const off = answer([row('SENDCLOUD', { isActive: false })], { modes: { SENDCLOUD: 'live', AMAZON_BUY_SHIPPING: 'off' } })
    const rows = accountRows(off, accounts, warehouses, NOW)
    expect(rows[0]).toMatchObject({ mode: null, lastTest: '—', testHeld: NOT_CONNECTED_HELD })
    expect(rows.every((r) => r.testHeld === NOT_CONNECTED_HELD)).toBe(true)
  })

  it('Save account waits for a new name and both keys; the body sends the mode label, trimmed', () => {
    expect(newAccountHeld(EMPTY_ACCOUNT, accounts)).toBe('Type a name first.')
    expect(newAccountHeld({ ...EMPTY_ACCOUNT, accountLabel: ' north warehouse ' }, accounts)).toBe('An account with this name already exists.')
    expect(newAccountHeld({ ...EMPTY_ACCOUNT, accountLabel: 'Main account' }, accounts)).toBe('An account with this name already exists.')
    expect(newAccountHeld({ ...EMPTY_ACCOUNT, accountLabel: 'Returns', publicKey: 'pk' }, accounts)).toBe('Paste the public key and the secret key first.')
    const form = { accountLabel: ' Returns ', mode: 'production', publicKey: ' pk ', privateKey: ' sk ' }
    expect(newAccountHeld(form, accounts)).toBeNull()
    expect(newAccountBody(form)).toEqual({ accountLabel: 'Returns', publicKey: 'pk', privateKey: 'sk', mode: 'production' })
    expect(newAccountBody({ ...form, mode: 'anything' }).mode).toBe('sandbox')
  })

  it('the notices never carry a key', () => {
    const added = addAccountNotice(true, null)
    expect(added).toEqual({ tone: 'success', title: 'Account added', description: 'Pick it for a warehouse on the Sender tab; that warehouse\'s labels then use it.' })
    expect(addAccountNotice(false, { error: 'An account with that label already exists for this carrier' }))
      .toMatchObject({ tone: 'danger', title: 'The account was not added', description: 'An account with that label already exists for this carrier' })
    expect(accountTestNotice('North warehouse', true, { ok: true, dryRun: false, env: 'production' }))
      .toEqual({ tone: 'success', title: 'North warehouse: connection works', description: 'Checked just now. The keys answer. Real or test labels is a server setting: live on this server.' })
    expect(accountTestNotice('Main account', true, { ok: true, dryRun: true }).description).toMatch(/dry run/)
    expect(accountTestNotice('Old', false, { ok: false, error: 'Account is inactive' })).toMatchObject({ tone: 'danger', description: 'Account is inactive' })
  })
})

describe('the services', () => {
  const services: Service[] = [
    { externalId: '1001', name: 'BRT 0–2kg Standard', carrier: 'BRT', basePriceEur: 4.5 },
    { externalId: '1002', name: 'GLS 0–3kg Business Parcel', carrier: 'GLS', basePriceEur: 1234.5 },
  ]
  const warehouses: Warehouse[] = [{ id: 'w1', code: 'IT-MAIN', name: 'Riccione main warehouse', sendcloudSenderId: null, defaultCarrierAccountId: null }]
  const mappings: Mapping[] = [
    { id: 'm1', channel: 'AMAZON', marketplace: 'IT', warehouseId: 'w1', service: { name: 'GLS 0–3kg Business Parcel' } },
    { id: 'm2', channel: 'EBAY', marketplace: 'GLOBAL', warehouseId: null, service: { name: 'BRT 0–2kg Standard' } },
    { id: 'm3', channel: 'SHOPIFY', marketplace: 'DE', warehouseId: 'gone', service: null },
  ]

  it('one row per service with its price in EUR', () => {
    expect(serviceRows(services)).toEqual([
      { id: '1001', carrier: 'BRT', name: 'BRT 0–2kg Standard', price: 4.5 },
      { id: '1002', carrier: 'GLS', name: 'GLS 0–3kg Business Parcel', price: 1234.5 },
    ])
    expect(moneyWords(4.5)).toBe('€4.50')
    expect(moneyWords(1234.5)).toBe('€1,234.50')
    expect(moneyWords(null)).toBe('—')
    expect(serviceOptions(services).map((o) => o.label)).toEqual(['Pick a service', 'BRT · BRT 0–2kg Standard · €4.50', 'GLS · GLS 0–3kg Business Parcel · €1,234.50'])
  })

  it('Sync services says what the job counted, never more', () => {
    expect(syncNotice(true, { carriersScanned: 1, servicesSynced: 3, servicesDeactivated: 0 }))
      .toMatchObject({ tone: 'success', title: 'Services synced from Sendcloud', description: expect.stringMatching(/^3 services kept in Nexus for parcels to Italy, Germany, France and the UK\. Rules/) })
    expect(syncNotice(true, { carriersScanned: 1, servicesSynced: 1, servicesDeactivated: 2 }).description)
      .toMatch(/^1 service kept .* 2 services Sendcloud no longer offers were switched off; mappings that use them keep working\./)
    expect(syncNotice(true, { carriersScanned: 0, servicesSynced: 0, servicesDeactivated: 0 })).toMatchObject({ tone: 'warning', title: 'Nothing was synced' })
    expect(syncNotice(true, { carriersScanned: 1, servicesSynced: 0, servicesDeactivated: 4 }))
      .toMatchObject({ tone: 'warning', title: 'No service came back from Sendcloud', description: expect.stringContaining('4 services') })
    expect(syncNotice(false, { error: 'boom' })).toMatchObject({ tone: 'danger', description: 'boom' })
    expect(JSON.stringify(syncNotice(true, { carriersScanned: 1, servicesSynced: 3 }))).not.toMatch(/synced (at|on) |\d\d:\d\d/)
  })

  it('a mapping reads as the orders it fits, the warehouse or Any, and its service', () => {
    expect(ordersFromWords('AMAZON', 'IT')).toBe('Amazon IT')
    expect(ordersFromWords('EBAY', 'GLOBAL')).toBe('eBay · any market')
    expect(ordersFromWords('SHOPIFY', null)).toBe('Shopify · any market')
    expect(mappingRows(mappings, warehouses)).toEqual([
      { id: 'm1', ordersFrom: 'Amazon IT', warehouse: 'IT-MAIN · Riccione main warehouse', service: 'GLS 0–3kg Business Parcel' },
      { id: 'm2', ordersFrom: 'eBay · any market', warehouse: 'Any', service: 'BRT 0–2kg Standard' },
      { id: 'm3', ordersFrom: 'Shopify DE', warehouse: 'A warehouse that no longer exists', service: '—' },
    ])
  })

  it('Add mapping: a service picked from the live list, a warning when it replaces one, the body as the API reads it', () => {
    expect(newMappingHeld(EMPTY_MAPPING, null)).toBe('The services could not be read from Sendcloud.')
    expect(newMappingHeld(EMPTY_MAPPING, services)).toBe('Pick a service first.')
    expect(newMappingHeld({ ...EMPTY_MAPPING, serviceId: 'nope' }, services)).toBe('Pick a service first.')
    const form = { channel: 'AMAZON', marketplace: 'IT', warehouseId: 'w1', serviceId: '1001' }
    expect(newMappingHeld(form, services)).toBeNull()
    expect(mappingHint(form, mappings)).toBe('This replaces the service saved for these orders (GLS 0–3kg Business Parcel).')
    // A warehouse with "Any market" fits every market of that warehouse (resolveServiceMap asks it after the exact row).
    expect(mappingHint({ ...form, marketplace: 'GLOBAL', warehouseId: 'wh-none-saved' }, mappings)).toBeNull()
    expect(mappingHint({ ...form, channel: 'ETSY' }, mappings)).toBeNull()
    expect(newMappingBody(form, services)).toEqual({ channel: 'AMAZON', marketplace: 'IT', warehouseId: 'w1', service: { externalId: '1001', name: 'BRT 0–2kg Standard', carrierSubName: 'BRT' } })
    expect(newMappingBody({ ...form, warehouseId: '' }, services).warehouseId).toBeNull()
    expect(mappingNotice(true, null, form, services, warehouses)).toEqual({
      tone: 'success', title: 'Mapping saved', description: 'Orders from Amazon IT shipped from IT-MAIN now get BRT 0–2kg Standard, unless a shipping rule names a service.',
    })
    expect(mappingNotice(false, { error: 'channel + service.externalId + service.name required' }, form, services, warehouses).tone).toBe('danger')
  })
})

describe('the mapping modal reads the services of the chosen market (lead FIX C 3)', () => {
  const BY_COUNTRY: Record<string, Service[]> = {
    IT: [{ externalId: 'it1', name: 'BRT Italia', carrier: 'BRT', basePriceEur: 4.5 }],
    DE: [{ externalId: 'de1', name: 'DHL Paket DE', carrier: 'DHL', basePriceEur: 9.9 }, { externalId: 'de2', name: 'DPD Classic DE', carrier: 'DPD', basePriceEur: 8.1 }],
    GB: [{ externalId: 'gb1', name: 'Royal Mail', carrier: 'RM', basePriceEur: 12 }],
  }
  /** A stand-in fetch: answers the country in the path, and records what was asked. */
  const standIn = () => {
    const asked: string[] = []
    const read = async (path: string) => {
      asked.push(path)
      return BY_COUNTRY[new URL(path, 'http://x').searchParams.get('toCountry') ?? ''] ?? []
    }
    return { asked, read }
  }

  it('a DE mapping lists DE services only', async () => {
    const f = standIn()
    const read = await loadMappingServices('DE', f.read)
    expect(f.asked).toEqual(['/api/fulfillment/carriers/SENDCLOUD/services?toCountry=DE'])
    expect(read).toMatchObject({ market: 'DE', country: 'DE' })
    const form = { channel: 'AMAZON', marketplace: 'DE', warehouseId: '', serviceId: '' }
    expect(serviceOptions(servicesForForm(form, read) ?? []).map((o) => o.value)).toEqual(['', 'de1', 'de2'])
    // An Italian service cannot be saved for DE.
    expect(newMappingHeld({ ...form, serviceId: 'it1' }, servicesForForm(form, read))).toBe('Pick a service first.')
  })

  it('UK reads GB; Any market reads Italy and says so; a list read for another market is never offered', async () => {
    expect(marketCountry('UK')).toBe('GB')
    expect(marketCountry('GLOBAL')).toBeNull()
    expect(mappingServicesCountry('GLOBAL')).toBe('IT')
    expect(servicesPath('GB')).toBe('/api/fulfillment/carriers/SENDCLOUD/services?toCountry=GB')
    const uk = await loadMappingServices('UK', standIn().read)
    expect(uk.services.map((v) => v.externalId)).toEqual(['gb1'])
    expect(mappingServicesNote('GLOBAL')).toMatch(/^Any market: these are Sendcloud's services to Italy\./)
    expect(mappingServicesNote('DE')).toBe('Services Sendcloud offers for parcels to DE, read live.')
    // The market changed after the read: the old list is not used (Save waits for the new one).
    expect(servicesForForm({ channel: 'EBAY', marketplace: 'FR', warehouseId: '', serviceId: 'gb1' }, uk)).toBeNull()
  })
})

describe('unknown outcomes (lead FIX C 1, 2)', () => {
  it('a re-read settles them: the mapping with the picked service, the account with the typed name', () => {
    const form = { channel: 'EBAY', marketplace: 'GLOBAL', warehouseId: '', serviceId: '1001' }
    const saved: Mapping = { id: 'm', channel: 'EBAY', marketplace: 'GLOBAL', warehouseId: null, service: { name: 'BRT', externalId: '1001' } }
    expect(mappingSaved(form, [saved])).toBe(true)
    expect(mappingSaved(form, [{ ...saved, service: { name: 'GLS', externalId: '1002' } }])).toBe(false)
    expect(mappingSaved(form, [])).toBe(false)
    const accounts: CarrierAccount[] = [{ id: 'a', accountLabel: 'Returns shelf', mode: 'sandbox', isActive: true, hasCredentials: true }]
    expect(accountShown({ ...EMPTY_ACCOUNT, accountLabel: ' returns shelf ' }, accounts)).toBe(true)
    expect(accountShown({ ...EMPTY_ACCOUNT, accountLabel: 'Other' }, accounts)).toBe(false)
  })

  it('a 422 "key reused" is never said as "not saved"', () => {
    const n = reusedNotice('Save mapping', 'the mappings')
    expect(n).toMatchObject({ tone: 'warning', title: 'Save mapping: this press was not sent again' })
    expect(JSON.stringify(n)).not.toMatch(/not saved|was not added/i)
  })
})

describe('the accounts map (board O31d: warehouse → account)', () => {
  it('one row per warehouse with its account (none = the main account), then the accounts no warehouse uses', () => {
    const rows = [
      { id: 'main', main: true, name: 'Main account', mode: null, usedBy: '', lastTest: 'Today 07:00', lastTestTitle: null, testHeld: null },
      { id: 'a2', main: false, name: 'North warehouse', mode: null, usedBy: '', lastTest: 'Mon', lastTestTitle: null, testHeld: null },
      { id: 'a3', main: false, name: 'Sandbox test', mode: null, usedBy: '', lastTest: 'Fri', lastTestTitle: null, testHeld: null },
    ]
    const wh = [
      { id: 'w1', code: 'IT-MAIN', name: 'Riccione main warehouse', isDefault: true, sendcloudSenderId: null, defaultCarrierAccountId: null },
      { id: 'w2', code: 'IT-NORD', name: 'North warehouse', sendcloudSenderId: null, defaultCarrierAccountId: 'a2' },
    ]
    expect(accountMapRows(rows, wh).map((r) => [r.key, r.warehouse, r.name])).toEqual([
      ['w:w1', { code: 'IT-MAIN', name: 'Riccione main warehouse (default)' }, 'Main account'],
      ['w:w2', { code: 'IT-NORD', name: 'North warehouse' }, 'North warehouse'],
      ['a:a3', null, 'Sandbox test'],
    ])
    // A warehouse named as its code: "Default warehouse", never "(default)" alone.
    expect(accountMapRows(rows, [{ id: 'w3', code: 'IT-MAIN', name: 'IT-MAIN', isDefault: true, sendcloudSenderId: null, defaultCarrierAccountId: null }])[0]!.warehouse)
      .toEqual({ code: 'IT-MAIN', name: 'Default warehouse' })
    expect(accountMapRows(rows, []).map((r) => r.key)).toEqual(['a:main', 'a:a2', 'a:a3'])
  })
})
