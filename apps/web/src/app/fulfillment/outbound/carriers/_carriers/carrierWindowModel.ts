/**
 * Outbound › Carriers (`/fulfillment/outbound/carriers`, plan U15; board O31Carriers) — the page's words and the
 * carrier window's address, as pure functions (no React, no Next): the tests import it in Node.
 *
 *   address     `?carrier=<code>&tab=<tab>` opens a carrier's window on a tab (parseCarrierParams / withCarrierParams);
 *               other keys of the address are kept
 *   tabs        per carrier as the board draws them (Sendcloud 8, Amazon Buy Shipping 3, Manual 2); this build draws
 *               Connect, Sender, Preferences and Webhook (BUILT_TABS) — Accounts and Services come with
 *               ov2/carriers-accounts-services, Pickups and Metrics with ov2/carriers-pickups-metrics
 *   list        a connection card per carrier (status, mode, last check, last label, its button) and the carriers that
 *               print through Sendcloud (8 of 11, "Show all 11")
 *   window      the Connect tab's facts, the preferences' rows, the sender table's rows and options, the webhook's facts
 *   notices     what a press answered (test, connect, disconnect, new secret, numbers rebuilt)
 *
 * Every word is a real reading of GET /fulfillment/carriers (rows + modes, keys, webhook) or says it is not known.
 */

import { keepsKey } from '@/lib/command-key'

export const CARRIER_CODES = ['SENDCLOUD', 'AMAZON_BUY_SHIPPING', 'MANUAL'] as const
export type CarrierCode = (typeof CARRIER_CODES)[number]

export const CARRIER_TABS = ['connect', 'accounts', 'services', 'sender', 'prefs', 'pickups', 'metrics', 'webhook'] as const
export type CarrierTab = (typeof CARRIER_TABS)[number]

const TAB_LABEL: Record<CarrierTab, string> = {
  connect: 'Connect', accounts: 'Accounts', services: 'Services', sender: 'Sender', prefs: 'Preferences',
  pickups: 'Pickups', metrics: 'Metrics', webhook: 'Webhook',
}

/** The tabs each carrier has on the board, in order. */
const BOARD_TABS: Record<CarrierCode, readonly CarrierTab[]> = {
  SENDCLOUD: ['connect', 'accounts', 'services', 'sender', 'prefs', 'pickups', 'metrics', 'webhook'],
  AMAZON_BUY_SHIPPING: ['connect', 'prefs', 'metrics'],
  MANUAL: ['connect', 'metrics'],
}

/** The tabs this build draws; the others join with the next two Carriers PRs (left out until then, never empty). */
export const BUILT_TABS: ReadonlySet<CarrierTab> = new Set<CarrierTab>(['connect', 'sender', 'prefs', 'webhook'])

export function carrierTabs(code: CarrierCode): { id: CarrierTab; label: string }[] {
  return BOARD_TABS[code].filter((t) => BUILT_TABS.has(t)).map((id) => ({ id, label: TAB_LABEL[id] }))
}

export const isCarrierCode = (value: unknown): value is CarrierCode => (CARRIER_CODES as readonly unknown[]).includes(value)

// ── The address ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CarrierParams {
  carrier: CarrierCode | null
  tab: CarrierTab
}

const toParams = (query: string | URLSearchParams) =>
  new URLSearchParams(typeof query === 'string' ? (query.startsWith('?') ? query.slice(1) : query) : query)

/** `?carrier=sendcloud&tab=sender` → { carrier: 'SENDCLOUD', tab: 'sender' }; a tab the carrier does not have → Connect. */
export function parseCarrierParams(query: string | URLSearchParams): CarrierParams {
  const p = toParams(query)
  const code = (p.get('carrier') ?? '').trim().toUpperCase()
  const carrier = isCarrierCode(code) ? code : null
  const tab = p.get('tab') ?? ''
  const has = carrier ? carrierTabs(carrier).some((t) => t.id === tab) : false
  return { carrier, tab: has ? (tab as CarrierTab) : 'connect' }
}

/** The query string for a state, keeping the address's other keys; '' when nothing is left. Connect is the default tab. */
export function withCarrierParams(query: string | URLSearchParams, state: CarrierParams): string {
  const p = toParams(query)
  p.delete('carrier')
  p.delete('tab')
  if (state.carrier) {
    p.set('carrier', state.carrier)
    if (state.tab !== 'connect') p.set('tab', state.tab)
  }
  const out = p.toString()
  return out ? `?${out}` : ''
}

// ── What GET /fulfillment/carriers answers ──────────────────────────────────────────────────────────────────────────

export interface CarrierPreferences {
  includeInRateShop?: boolean
  autoTierEnabled?: boolean
  requireSignature?: boolean
}

export interface CarrierRow {
  id: string
  code: string
  name: string
  isActive: boolean
  hasCredentials: boolean
  lastUsedAt: string | null
  lastVerifiedAt: string | null
  lastErrorAt: string | null
  lastError: string | null
  preferences: CarrierPreferences | null
}

/** The facts beside the rows (services/fulfillment/carrier-list.service.ts). An older API leaves them out: not known. */
export interface CarriersAnswer {
  items: CarrierRow[]
  modes?: { SENDCLOUD: 'live' | 'test' | 'dry-run'; AMAZON_BUY_SHIPPING: 'live' | 'off' }
  keys?: { SENDCLOUD: { publicKeyEnd: string | null; integrationId: number | null } | null }
  webhook?: { secret: 'nexus' | 'server' | 'none'; secretEnd: string | null; lastUpdateAt: string | null; lastUpdate: string | null }
}

export type TagTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const rowOf = (answer: CarriersAnswer | null, code: CarrierCode) => answer?.items.find((r) => r.code === code) ?? null

/** Manual labels need no connection; the others are on when their row is active. */
export const isOn = (answer: CarriersAnswer | null, code: CarrierCode) => code === 'MANUAL' || !!rowOf(answer, code)?.isActive

// ── Times ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
const two = (n: number) => String(n).padStart(2, '0')
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Today 07:00" · "Yesterday 18:12" · "Mon 7 Dec 09:12" (+ the year when it is not this year), in the screen's time. */
export function whenWords(iso: string, now: number): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return '—'
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`
  const today = new Date(now)
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const startOfThat = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
  if (startOfThat === startOfToday) return `Today ${time}`
  if (startOfThat === startOfToday - DAY_MS) return `Yesterday ${time}`
  const year = at.getFullYear() === today.getFullYear() ? '' : ` ${at.getFullYear()}`
  return `${WEEKDAY[at.getDay()]} ${at.getDate()} ${MONTH[at.getMonth()]}${year} ${time}`
}

// ── The list ────────────────────────────────────────────────────────────────────────────────────────────────────────

const CATALOG: Record<CarrierCode, { name: string; d: string }> = {
  SENDCLOUD: { name: 'Sendcloud', d: 'One connection for BRT, GLS, Poste, DHL, UPS, DPD and more. Labels, rates, tracking, pickups.' },
  AMAZON_BUY_SHIPPING: { name: 'Amazon Buy Shipping', d: 'Amazon-bought labels for Amazon orders. Keeps the delivery promise and A-to-z protection.' },
  MANUAL: { name: 'Manual labels', d: 'Labels printed outside Nexus. A person types the carrier and tracking number.' },
}

export const carrierName = (code: CarrierCode) => CATALOG[code].name

export interface ModeWords { label: string; tone: TagTone; title: string }

/** Whether this server buys real labels with the carrier; null for Manual, and when the API does not say. */
export function modeWords(answer: CarriersAnswer | null, code: CarrierCode): ModeWords | null {
  const modes = answer?.modes
  if (!modes || code === 'MANUAL') return null
  if (code === 'AMAZON_BUY_SHIPPING') {
    return modes.AMAZON_BUY_SHIPPING === 'live'
      ? { label: 'Live', tone: 'neutral', title: 'This server buys real Amazon Buy Shipping labels.' }
      : { label: 'Off', tone: 'warning', title: 'This server buys no Amazon Buy Shipping label (NEXUS_ENABLE_AMAZON_BUY_SHIPPING is not set).' }
  }
  if (modes.SENDCLOUD === 'live') return { label: 'Live', tone: 'neutral', title: 'This server prints real Sendcloud labels.' }
  if (modes.SENDCLOUD === 'test') return { label: 'Test', tone: 'warning', title: 'This server calls a Sendcloud test environment: no real label.' }
  return { label: 'Dry run', tone: 'warning', title: 'This server does not call Sendcloud: no label is bought (NEXUS_ENABLE_SENDCLOUD_REAL is off).' }
}

export interface StatusWords { label: string; tone: TagTone; title?: string }

export function statusWords(answer: CarriersAnswer | null, code: CarrierCode): StatusWords {
  if (code === 'MANUAL') return { label: 'Always on', tone: 'success' }
  const row = rowOf(answer, code)
  if (!row?.isActive) return { label: 'Not connected', tone: 'neutral' }
  if (row.lastError) return { label: 'Check failed', tone: 'danger', title: row.lastError }
  return { label: 'Connected', tone: 'success' }
}

export interface CardView {
  code: CarrierCode
  name: string
  d: string
  on: boolean
  status: StatusWords
  mode: ModeWords | null
  /** "Checked Today 07:00" · "Last label Today 08:58"; null when there is none. */
  verified: string | null
  used: string | null
  /** "Settings" or "Connect". */
  button: string
}

export function cardView(answer: CarriersAnswer | null, code: CarrierCode, now: number): CardView {
  const on = isOn(answer, code)
  const row = rowOf(answer, code)
  return {
    code,
    ...CATALOG[code],
    on,
    status: statusWords(answer, code),
    mode: on ? modeWords(answer, code) : null,
    verified: on && row?.lastVerifiedAt ? `Checked ${whenWords(row.lastVerifiedAt, now)}` : null,
    used: on && row?.lastUsedAt ? `Last label ${whenWords(row.lastUsedAt, now)}` : null,
    button: on ? 'Settings' : 'Connect',
  }
}

/** The carriers Sendcloud prints for (its connection, not keys of their own). */
export const VIA_SENDCLOUD: readonly { code: string; name: string; d: string }[] = [
  { code: 'BRT', name: 'BRT (Bartolini)', d: 'Italy · labels, rates, pickup, cash on delivery' },
  { code: 'GLS', name: 'GLS Italy', d: 'Italy · Business Parcel' },
  { code: 'POSTE', name: 'Poste Italiane', d: 'Italy · Posta1, Crono' },
  { code: 'SDA', name: 'SDA', d: 'Italy · B2B' },
  { code: 'DHL', name: 'DHL Express', d: 'EU + world · customs' },
  { code: 'UPS', name: 'UPS', d: 'EU + world' },
  { code: 'DPD', name: 'DPD', d: 'EU · pickup' },
  { code: 'TNT', name: 'TNT (FedEx)', d: 'EU + world express' },
  { code: 'FEDEX', name: 'FedEx', d: 'World · priority and economy' },
  { code: 'CHRONOPOST', name: 'Chronopost', d: 'France + EU' },
  { code: 'DSV', name: 'DSV', d: 'EU + world · heavy goods' },
]
const VIA_FIRST = 8

export function viaView(sendcloudOn: boolean, all: boolean) {
  const list = all ? VIA_SENDCLOUD : VIA_SENDCLOUD.slice(0, VIA_FIRST)
  return {
    count: all ? String(VIA_SENDCLOUD.length) : `${VIA_FIRST} of ${VIA_SENDCLOUD.length}`,
    more: all ? null : `Show all ${VIA_SENDCLOUD.length}`,
    items: list.map((v) => ({
      ...v,
      word: sendcloudOn ? 'Via Sendcloud' : 'Needs Sendcloud',
      tone: (sendcloudOn ? 'success' : 'neutral') as TagTone,
    })),
  }
}

// ── The window: Connect ─────────────────────────────────────────────────────────────────────────────────────────────

/** The header's line under the name and the Connect tab's "Keys". */
export function keysWords(answer: CarriersAnswer | null, code: CarrierCode): string {
  if (code === 'AMAZON_BUY_SHIPPING') return 'Uses the Amazon seller connection'
  if (code === 'MANUAL') return 'Nothing to connect'
  const row = rowOf(answer, code)
  if (!row?.isActive || !row.hasCredentials) return 'No keys yet'
  const keys = answer?.keys?.SENDCLOUD
  if (!keys?.publicKeyEnd) return 'Keys stored'
  return `Public key ••••${keys.publicKeyEnd}${keys.integrationId ? ` · Integration ${keys.integrationId}` : ''}`
}

export interface ConnectView {
  status: StatusWords
  mode: ModeWords | null
  keys: string
  checked: string
  lastLabel: string
  /** The last failed check, said in full (the board has no place for it: under the facts). */
  problem: string | null
  /** The sentence under the card (Amazon's switch, Manual's tracking). */
  note: string | null
}

export function connectView(answer: CarriersAnswer | null, code: CarrierCode, now: number): ConnectView {
  const row = rowOf(answer, code)
  const on = isOn(answer, code)
  const mode = modeWords(answer, code)
  const note = code === 'MANUAL'
    ? 'Manual labels need no keys. The tracking number is typed on the parcel, and Nexus sends it to the channel.'
    : code === 'AMAZON_BUY_SHIPPING'
      ? `Live or sandbox for Amazon Buy Shipping is a server setting (NEXUS_ENABLE_AMAZON_BUY_SHIPPING).${
        mode ? (mode.label === 'Live' ? ' It is live here.' : ' It is off here: no Buy Shipping label is bought.') : ''}`
      : null
  return {
    status: statusWords(answer, code),
    mode,
    keys: keysWords(answer, code),
    checked: on && row?.lastVerifiedAt ? whenWords(row.lastVerifiedAt, now) : '—',
    lastLabel: on && row?.lastUsedAt ? whenWords(row.lastUsedAt, now) : '—',
    problem: on && row?.lastError ? `${row.lastErrorAt ? `${whenWords(row.lastErrorAt, now)} · ` : ''}${row.lastError}` : null,
    note,
  }
}

export const TEST_MODE_HELD = 'Coming later: test or live labels is a server setting today (NEXUS_SENDCLOUD_ENV), not a switch.'
export const AMAZON_TEST_HELD = 'Amazon Buy Shipping has no test call: it uses the Amazon seller connection, which Settings › Connections checks.'

export interface Notice { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; description: string; secret?: string }

/** The answer of POST /carriers/SENDCLOUD/test ({ ok, username?, error?, reason?, dryRun, env }). */
export function testNotice(name: string, httpOk: boolean, body: { ok?: boolean; error?: string; reason?: string; dryRun?: boolean; env?: string } | null): Notice {
  if (!httpOk || !body?.ok) {
    return { tone: 'danger', title: `${name}: the connection failed`, description: body?.error ?? body?.reason ?? 'Nexus could not check the keys. Nothing was changed.' }
  }
  const how = body.dryRun
    ? 'this server does not call Sendcloud (dry run): no real label is bought.'
    : body.env === 'production' ? 'this server prints real labels (live).' : 'this server calls a Sendcloud test environment (no real label).'
  return { tone: 'success', title: `${name}: connection works`, description: `Checked just now. The keys answer; ${how}` }
}

export function connectNotice(code: CarrierCode, httpOk: boolean, body: { error?: string } | null): Notice {
  if (!httpOk) return { tone: 'danger', title: `${carrierName(code)} was not connected`, description: body?.error ?? 'Nexus did not answer. Nothing was changed.' }
  return code === 'SENDCLOUD'
    ? { tone: 'success', title: 'Sendcloud connected', description: 'Keys checked and stored encrypted. Services sync with the nightly job, or with Sync services.' }
    : { tone: 'success', title: `${carrierName(code)} connected`, description: 'Its labels can be bought on parcels now.' }
}

export function disconnectNotice(httpOk: boolean, body: { error?: string } | null): Notice {
  if (!httpOk) return { tone: 'danger', title: 'Sendcloud was not disconnected', description: body?.error ?? 'Nexus did not answer. Nothing was changed.' }
  return {
    tone: 'warning',
    title: 'Sendcloud disconnected',
    description: 'Its keys are removed. Services, sender addresses, pickups and preferences are kept for a reconnect. New labels need another carrier.',
  }
}

/**
 * The answer of POST /SENDCLOUD/webhook-secret/rotate. A gateway answer (502/503/504) or a bare 500 can come after the
 * new secret was stored: then nobody knows which secret Sendcloud must send, so say so and send the operator to the
 * secret's end after the reload, never "the old secret still works".
 */
export function rotateNotice(status: number, body: { secret?: string; error?: string } | null): Notice {
  if (keepsKey(status, body)) {
    return { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${status}. A new secret may have been made: compare the secret's end after the reload with the one you pasted in Sendcloud.` }
  }
  const httpOk = status >= 200 && status < 300
  if (!httpOk || !body?.secret) return { tone: 'danger', title: 'No new secret was made', description: body?.error ?? 'Nexus did not answer. The old secret still works.' }
  return {
    tone: 'success',
    title: 'New webhook secret made',
    description: 'Paste it in Sendcloud › Integrations › Webhook now. Until then Sendcloud\'s status updates are refused. It is shown only this once:',
    secret: body.secret,
  }
}

/** The answer of POST /carriers/metrics/refresh ({ ok, carriersScanned, rowsUpserted }). */
export function refreshNotice(httpOk: boolean, body: { carriersScanned?: number; error?: string } | null): Notice {
  if (!httpOk) return { tone: 'danger', title: 'Carrier numbers were not rebuilt', description: body?.error ?? 'Nexus did not answer. The kept numbers stay as they were.' }
  return {
    tone: 'success',
    title: 'Carrier numbers rebuilt',
    description: `Every carrier's kept numbers were worked out again now${body?.carriersScanned != null ? ` (${body.carriersScanned} ${body.carriersScanned === 1 ? 'carrier' : 'carriers'})` : ''}. They are kept for 25 hours; the split by market needs Refresh in a carrier.`,
  }
}

export const DISCONNECT_WORDS = {
  title: 'Disconnect Sendcloud?',
  subtitle: 'Its keys are removed from Nexus.',
  lines: [
    'Labels already bought stay valid and keep their tracking.',
    'New labels for non-Amazon orders need another carrier.',
    'Services, sender addresses, pickups and preferences are kept for a reconnect.',
  ],
  keep: 'Keep it connected',
  confirm: 'Disconnect',
} as const

export const ROTATE_WORDS = {
  title: 'Make a new webhook secret?',
  subtitle: 'The old secret stops working at once.',
  body: 'Paste the new secret in Sendcloud right after. Until then Sendcloud\'s status updates are refused, and tracking waits for the next poll.',
  cancel: 'Cancel',
  confirm: 'Make a new secret',
} as const

// ── The window: Preferences ─────────────────────────────────────────────────────────────────────────────────────────

export type PreferenceKey = keyof CarrierPreferences

export interface PreferenceRow {
  key: PreferenceKey
  title: string
  text: string
  on: boolean
  /** "Saved, not used yet": the value is stored, nothing reads it yet. */
  storedOnly: boolean
}

/**
 * The rows the server reads (Show in the rate list: the rate shop; Pick a service by destination: Sendcloud's service
 * pick), then the signature, which is stored only. No "prefer cheapest / fastest": #3170 removed them (nothing read them,
 * Nexus always picks the cheapest service).
 */
export function preferenceRows(code: CarrierCode, prefs: CarrierPreferences | null): PreferenceRow[] {
  if (code === 'MANUAL') return []
  const rows: PreferenceRow[] = [{
    key: 'includeInRateShop', title: 'Show in the rate list', text: 'Its prices appear when a person compares rates on a parcel.',
    on: prefs?.includeInRateShop ?? true, storedOnly: false,
  }]
  if (code === 'SENDCLOUD') {
    rows.push({
      key: 'autoTierEnabled', title: 'Pick a service by destination',
      text: 'When no mapping fits, Italy and EU get a standard service and the rest of the world an express one.',
      on: prefs?.autoTierEnabled ?? true, storedOnly: false,
    })
  }
  rows.push({
    key: 'requireSignature', title: 'Ask for a signature', text: 'Stored with the carrier; labels do not ask for it yet.',
    on: prefs?.requireSignature ?? false, storedOnly: true,
  })
  return rows
}

export const prefsHeld = (code: CarrierCode) => `Connect ${carrierName(code)} first: its preferences are kept with its connection.`

// ── The window: Sender ──────────────────────────────────────────────────────────────────────────────────────────────

export interface Warehouse {
  id: string
  code: string
  name: string
  isDefault?: boolean
  sendcloudSenderId: number | null
  defaultCarrierAccountId: string | null
}

export interface SenderAddress { id: number; contactName: string; companyName: string | null; city: string; isDefault?: boolean }

export interface CarrierAccount { id: string; accountLabel: string; mode: string; isActive: boolean; hasCredentials: boolean }

export interface Option { value: string; label: string; disabled?: boolean }

export interface SenderRow {
  id: string
  warehouse: string
  sender: string
  senderOptions: Option[]
  account: string
  accountOptions: Option[]
}

/** One row per warehouse: its sender address in Sendcloud and the account that buys its labels ('' = the defaults). */
export function senderRows(warehouses: readonly Warehouse[], senders: readonly SenderAddress[], accounts: readonly CarrierAccount[]): SenderRow[] {
  const senderOptions: Option[] = [
    { value: '', label: 'No sender: uses the Sendcloud default' },
    ...senders.map((s) => ({ value: String(s.id), label: `${s.contactName || s.companyName || s.city} · sender ${s.id}` })),
  ]
  const accountOptions: Option[] = [
    { value: '', label: 'Main account' },
    ...accounts.map((a) => {
      const usable = a.hasCredentials && a.isActive
      const test = a.mode === 'sandbox' ? ' (test)' : ''
      return { value: a.id, label: `${a.accountLabel}${test}${usable ? '' : ' · not usable: no keys or switched off'}`, disabled: !usable }
    }),
  ]
  return warehouses.map((w) => {
    const sender = w.sendcloudSenderId != null ? String(w.sendcloudSenderId) : ''
    // A sender or account that is no longer in Sendcloud's list still shows what is stored, not a different choice.
    const senderList = sender && !senderOptions.some((o) => o.value === sender)
      ? [...senderOptions, { value: sender, label: `Sender ${sender} (not in Sendcloud's list)` }]
      : senderOptions
    const account = w.defaultCarrierAccountId ?? ''
    const accountList = account && !accountOptions.some((o) => o.value === account)
      ? [...accountOptions, { value: account, label: 'An account that no longer exists' }]
      : accountOptions
    return {
      id: w.id,
      warehouse: w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code,
      sender,
      senderOptions: senderList,
      account,
      accountOptions: accountList,
    }
  })
}

// ── The window: Webhook ─────────────────────────────────────────────────────────────────────────────────────────────

export const WEBHOOK_PATH = '/api/webhooks/sendcloud'

export function webhookView(answer: CarriersAnswer | null, now: number): { secret: string; secretMono: boolean; last: string } {
  const w = answer?.webhook
  if (!w) return { secret: '—', secretMono: false, last: '—' }
  const secret = w.secret === 'nexus' && w.secretEnd ? `••••${w.secretEnd}`
    : w.secret === 'server' ? 'The server\'s (NEXUS_SENDCLOUD_WEBHOOK_SECRET)'
      : w.secret === 'none' ? 'None: Sendcloud\'s updates are refused' : 'Set in Nexus'
  const last = w.lastUpdateAt ? `${whenWords(w.lastUpdateAt, now)}${w.lastUpdate ? ` · ${w.lastUpdate}` : ''}` : 'None received yet'
  return { secret, secretMono: w.secret === 'nexus' && !!w.secretEnd, last }
}
