/**
 * Outbound › Carriers (`/fulfillment/outbound/carriers`, plan U15; board O31Carriers) — the page's words and the
 * carrier window's address, as pure functions (no React, no Next): the tests import it in Node.
 *
 *   address     `?carrier=<code>&tab=<tab>` opens a carrier's window on a tab (parseCarrierParams / withCarrierParams);
 *               other keys of the address are kept
 *   tabs        per carrier as the board draws them (Sendcloud 8, Amazon Buy Shipping 3, Manual 2); every tab is
 *               built (BUILT_TABS); Pickups and Metrics live in pickupForm.ts / pickupsMetricsModel.ts
 *   list        a connection card per carrier (status, mode, last check, last label, its button) and the carriers that
 *               print through Sendcloud (8 of 11, "Show all 11")
 *   window      the Connect tab's facts, the accounts' rows (mode, used by, last test, why Test is held), the services
 *               and the default service per channel and warehouse, the preferences' rows, the sender table's rows and
 *               options, the webhook's facts
 *   notices     what a press answered (test, connect, disconnect, account added or tested, services synced, mapping
 *               saved, new secret, numbers rebuilt)
 *
 * Every word is a real reading of GET /fulfillment/carriers (rows + modes, keys, webhook) or says it is not known.
 */

import { keepsKey } from '@/lib/command-key'
import { moneyWords } from '../../../_lib/money'
import { whenWords } from '../../../_lib/whenWords'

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

/** The tabs this build draws (a tab not built is left out, never empty): all of the board's. */
export const BUILT_TABS: ReadonlySet<CarrierTab> = new Set<CarrierTab>(['connect', 'accounts', 'services', 'sender', 'prefs', 'pickups', 'metrics', 'webhook'])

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
  /** Amazon Buy Shipping: every label asks for a signature. */
  signatureOnLabels?: boolean
  /** The older key of the same switch: no label ever read it. */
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
  webhook?: { address?: string | null; secret: 'nexus' | 'server' | 'key' | 'none'; secretEnd: string | null; lastUpdateAt: string | null; lastUpdate: string | null }
  /** The newest printed label per carrier code (ISO), also for a carrier with no row (Manual labels). An older API leaves it out. */
  lastLabelAt?: Partial<Record<string, string | null>>
}

export type TagTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const rowOf = (answer: CarriersAnswer | null, code: CarrierCode) => answer?.items.find((r) => r.code === code) ?? null

/** Manual labels need no connection, and Amazon Buy Shipping runs through the Amazon seller connection (R-V12: "Used
 *  through Amazon", never "Not connected"); Sendcloud is on when its row is active. */
export const isOn = (answer: CarriersAnswer | null, code: CarrierCode) => code === 'MANUAL' || code === 'AMAZON_BUY_SHIPPING' || !!rowOf(answer, code)?.isActive

/** The carrier's newest printed label: its row's, else the read's per-code answer (Manual labels have no row). */
const lastLabelOf = (answer: CarriersAnswer | null, code: CarrierCode): string | null =>
  rowOf(answer, code)?.lastUsedAt ?? answer?.lastLabelAt?.[code] ?? null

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
      : { label: 'Off', tone: 'warning', title: 'Amazon Buy Shipping is off on this server: no Buy Shipping label is bought.' }
  }
  if (modes.SENDCLOUD === 'live') return { label: 'Live', tone: 'neutral', title: 'This server prints real Sendcloud labels.' }
  if (modes.SENDCLOUD === 'test') return { label: 'Test', tone: 'warning', title: 'This server calls a Sendcloud test environment: no real label.' }
  return { label: 'Dry run', tone: 'warning', title: 'Real Sendcloud labels are off on this server: it does not call Sendcloud, so no label is bought.' }
}

export interface StatusWords { label: string; tone: TagTone; title?: string }

export function statusWords(answer: CarriersAnswer | null, code: CarrierCode): StatusWords {
  if (code === 'MANUAL') return { label: 'Always on', tone: 'success' }
  const row = rowOf(answer, code)
  // R-V12: whether its row is missing, inactive or active (EOD's "Mark picked up" may write an inactive one).
  if (code === 'AMAZON_BUY_SHIPPING') {
    return { label: 'Used through Amazon', tone: 'success', title: 'Labels are bought through the Amazon seller connection: nothing to connect here.' }
  }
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
    verified: on && row?.lastVerifiedAt ? `Checked ${whenWords(row.lastVerifiedAt, { now })}` : null,
    used: on && lastLabelOf(answer, code) ? `Last label ${whenWords(lastLabelOf(answer, code)!, { now })}` : null,
    button: on ? 'Settings' : 'Connect',
  }
}

/** What a carrier does through Sendcloud (board O31: a glyph per thing on its chip, the words in the legend). */
export type ViaCap = 'label' | 'rates' | 'pickup' | 'cod'
export const VIA_CAP_WORDS: Record<ViaCap, string> = { label: 'Labels', rates: 'Rates', pickup: 'Pickup', cod: 'Cash on delivery' }

/** The carriers Sendcloud prints for (its connection, not keys of their own). */
export const VIA_SENDCLOUD: readonly { code: string; name: string; short: string; d: string; caps: readonly ViaCap[] }[] = [
  { code: 'BRT', name: 'BRT (Bartolini)', short: 'BRT', d: 'Italy · labels, rates, pickup, cash on delivery', caps: ['label', 'rates', 'pickup', 'cod'] },
  { code: 'GLS', name: 'GLS Italy', short: 'GLS Italy', d: 'Italy · Business Parcel', caps: ['label'] },
  { code: 'POSTE', name: 'Poste Italiane', short: 'Poste Italiane', d: 'Italy · Posta1, Crono', caps: ['label'] },
  { code: 'SDA', name: 'SDA', short: 'SDA', d: 'Italy · B2B', caps: ['label'] },
  { code: 'DHL', name: 'DHL Express', short: 'DHL Express', d: 'EU + world · customs', caps: ['label'] },
  { code: 'UPS', name: 'UPS', short: 'UPS', d: 'EU + world', caps: ['label'] },
  { code: 'DPD', name: 'DPD', short: 'DPD', d: 'EU · pickup', caps: ['label', 'pickup'] },
  { code: 'TNT', name: 'TNT (FedEx)', short: 'TNT', d: 'EU + world express', caps: ['label'] },
  { code: 'FEDEX', name: 'FedEx', short: 'FedEx', d: 'World · priority and economy', caps: ['label'] },
  { code: 'CHRONOPOST', name: 'Chronopost', short: 'Chronopost', d: 'France + EU', caps: ['label'] },
  { code: 'DSV', name: 'DSV', short: 'DSV', d: 'EU + world · heavy goods', caps: ['label'] },
]

/** Board O31 "Through Sendcloud 11": every carrier as a chip; its full words ("BRT (Bartolini) · Via Sendcloud · …") in the title. */
export function viaView(sendcloudOn: boolean) {
  const word = sendcloudOn ? 'Via Sendcloud' : 'Needs Sendcloud'
  return {
    count: String(VIA_SENDCLOUD.length),
    note: sendcloudOn ? `All ${VIA_SENDCLOUD.length} print through Sendcloud` : `Connect Sendcloud to print these ${VIA_SENDCLOUD.length}`,
    items: VIA_SENDCLOUD.map((v) => ({
      code: v.code,
      short: v.short,
      caps: v.caps,
      title: `${v.name} · ${word} · ${v.d}`,
      tone: (sendcloudOn ? 'neutral' : 'muted') as 'neutral' | 'muted',
    })),
  }
}

/** The connection card's on-time bar (board O31): on time of the shipments with a ship-by, last 30 days. */
export interface OnTimeView { pct: string; value: number; line: string }
/** The shipments the on-time share leaves out (no ship-by), named so "Shipments 88" and "77 of 86" agree (audit V). */
export function untimedWords(m: { shipmentCount: number; onTimeCount: number; lateCount: number }): string | null {
  const n = m.shipmentCount - m.onTimeCount - m.lateCount
  return n > 0 ? `${n.toLocaleString('en-GB')} without a ship-by not counted` : null
}
/** `onTime`: the window's words ("231 of 248 shipments on time · 17 late", board O31c); the card's leave "on time" out. */
export function onTimeView(m: { onTimeCount: number; lateCount: number } | null | undefined, opts: { onTime?: boolean } = {}): OnTimeView | null {
  if (!m) return null
  const timed = m.onTimeCount + m.lateCount
  if (timed <= 0) return null
  const value = (m.onTimeCount / timed) * 100
  return {
    pct: `${value.toFixed(1)} %`,
    value,
    line: `${m.onTimeCount.toLocaleString('en-GB')} of ${timed.toLocaleString('en-GB')} ${timed === 1 ? 'shipment' : 'shipments'}${opts.onTime ? ' on time' : ''} · ${m.lateCount.toLocaleString('en-GB')} late`,
  }
}
export const ON_TIME_DAYS = 30
export const NO_ON_TIME = 'No shipment with a ship-by in the last 30 days'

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
      ? `Whether Amazon Buy Shipping buys real labels is a server setting.${
        mode ? (mode.label === 'Live' ? ' It is live here.' : ' It is off here: no Buy Shipping label is bought.') : ''}`
      : code === 'SENDCLOUD' && on ? `Live or test labels is a setting of this server, the same for everybody: it cannot be switched here.${mode ? ` It is set to “${mode.label}”.` : ''}` : null
  return {
    status: statusWords(answer, code),
    mode,
    keys: keysWords(answer, code),
    checked: on && row?.lastVerifiedAt ? whenWords(row.lastVerifiedAt, { now }) : '—',
    lastLabel: on && lastLabelOf(answer, code) ? whenWords(lastLabelOf(answer, code)!, { now }) : '—',
    // Buy Shipping's row is not a connection (R-V12; EOD's "Mark picked up" may write an inactive one): no failed check.
    problem: on && row?.lastError && code !== 'AMAZON_BUY_SHIPPING' ? `${row.lastErrorAt ? `${whenWords(row.lastErrorAt, { now })} · ` : ''}${row.lastError}` : null,
    note,
  }
}

export const AMAZON_TEST_HELD = 'Amazon Buy Shipping has no test call: it uses the Amazon seller connection, which Channels checks.'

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
}

/**
 * The rows the server reads (Show in the rate list: the rate shop; Pick a service by destination: Sendcloud's service
 * pick; Ask for a signature: Amazon Buy Shipping, label-extras.ts). Sendcloud sells a signature as a service of its own, so it has no such
 * switch. A switch that somebody set before labels read it starts off, and says so. No "prefer cheapest / fastest": #3170 removed them (nothing read them,
 * Nexus always picks the cheapest service).
 */
export function preferenceRows(code: CarrierCode, prefs: CarrierPreferences | null): PreferenceRow[] {
  if (code === 'MANUAL') return []
  const rows: PreferenceRow[] = [{
    key: 'includeInRateShop', title: 'Show in the rate list', text: 'Its prices appear when a person compares rates on a parcel.',
    on: prefs?.includeInRateShop ?? true,
  }]
  if (code === 'SENDCLOUD') {
    rows.push({
      key: 'autoTierEnabled', title: 'Pick a service by destination',
      text: 'When no mapping fits, Italy and EU get a standard service and the rest of the world an express one.',
      on: prefs?.autoTierEnabled ?? true,
    })
  }
  if (code === 'AMAZON_BUY_SHIPPING') {
    rows.push({
      key: 'signatureOnLabels', title: 'Ask for a signature',
      text: `Every Amazon label asks for one at the door. It can cost more: the price you see before you buy includes it.${prefs?.requireSignature && prefs.signatureOnLabels === undefined ? ' It was switched on here before, but no label asked for it. Switch it on again to use it.' : ''}`,
      on: prefs?.signatureOnLabels ?? false,
    })
  }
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

/** A secondary Sendcloud account (GET /carriers/SENDCLOUD/accounts); the main account is the carrier itself. */
export interface CarrierAccount {
  id: string
  accountLabel: string
  /** 'sandbox' | 'production': a label only, the server's Sendcloud environment setting decides real or test labels. */
  mode: string
  isActive: boolean
  hasCredentials: boolean
  lastVerifiedAt?: string | null
  lastErrorAt?: string | null
  lastError?: string | null
}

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

/** What a person does in Sendcloud. Each business has its own Sendcloud, and all of them get the same address: the secret says whose message it is. */
export const WEBHOOK_STEPS = 'In Sendcloud: Settings, Integrations, your integration. Paste the address as the webhook address and switch it on. Does it ask for a signature key? Make a new secret here and paste it there.'

export function webhookView(answer: CarriersAnswer | null, now: number): { address: string; secret: string; secretMono: boolean; last: string; steps: string | null } {
  const w = answer?.webhook
  const address = w?.address ?? WEBHOOK_PATH
  if (!w) return { address, secret: '—', secretMono: false, last: '—', steps: null }
  const secret = w.secret === 'nexus' && w.secretEnd ? `••••${w.secretEnd}`
    : w.secret === 'server' ? 'Set on the server'
      : w.secret === 'key' ? 'The secret key of your Sendcloud keys'
        : w.secret === 'none' ? 'None: Sendcloud\'s messages are refused' : 'Set in Nexus'
  const last = w.lastUpdateAt ? `${whenWords(w.lastUpdateAt, { now })}${w.lastUpdate ? ` · ${w.lastUpdate}` : ''}` : 'None came yet'
  return { address, secret, secretMono: w.secret === 'nexus' && !!w.secretEnd, last, steps: w.lastUpdateAt ? null : WEBHOOK_STEPS }
}

// ── The window: Accounts ────────────────────────────────────────────────────────────────────────────────────────────

export const ACCOUNTS_INTRO = 'Each warehouse can print with its own Sendcloud account. Labels, voids and pickups use the account of the parcel\'s warehouse; a warehouse without one uses the main account.'
export const ACCOUNT_MODE_HINT = 'A label on the account. Real or test labels is a server setting'
export const MAIN_ACCOUNT = 'Main account'
export const NOT_CONNECTED_HELD = 'Connect Sendcloud first on the Connect tab: its accounts and services come from that connection.'
export const ACCOUNT_MODE_OPTIONS: Option[] = [
  { value: 'sandbox', label: 'Test (no real labels)' },
  { value: 'production', label: 'Live' },
]

export interface AccountRow {
  /** 'main' for the carrier itself, else the CarrierAccount id. */
  id: string
  main: boolean
  name: string
  mode: ModeWords | null
  usedBy: string
  lastTest: string
  /** The last failed test, in full (the cell's title). */
  lastTestTitle: string | null
  /** Why Test cannot be pressed (not the busy state, which the screen adds). */
  testHeld: string | null
}

/** Board O31d: "warehouse → account", one row per warehouse, then the accounts no warehouse uses ("No warehouse"). */
export interface AccountMapRow extends AccountRow {
  /** The row's key: the warehouse, or the account when no warehouse uses it. */
  key: string
  warehouse: { code: string; name: string } | null
}
export function accountMapRows(rows: readonly AccountRow[], warehouses: readonly Warehouse[]): AccountMapRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const main = byId.get('main')
  const out: AccountMapRow[] = []
  for (const w of warehouses) {
    const acct = (w.defaultCarrierAccountId ? byId.get(w.defaultCarrierAccountId) : null) ?? main
    if (!acct) continue
    // Audit V: a warehouse named as its code left "(default)" alone on the line; it reads "Default warehouse".
    const named = w.name && w.name !== w.code ? w.name : ''
    out.push({ ...acct, key: `w:${w.id}`, warehouse: { code: w.code, name: named ? `${named}${w.isDefault ? ' (default)' : ''}` : w.isDefault ? 'Default warehouse' : '' } })
  }
  const used = new Set(out.map((r) => r.id))
  for (const r of rows) if (!used.has(r.id)) out.push({ ...r, key: `a:${r.id}`, warehouse: null })
  return out
}

const warehouseWords = (w: Warehouse) => `${w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code}${w.isDefault ? ' (default)' : ''}`

/** The main account's mode is the server's switch; a secondary account's mode is only its label. */
function accountMode(mode: string): ModeWords {
  const label = 'A label on the account: real or test labels is a server setting.'
  return mode === 'production'
    ? { label: 'Live', tone: 'success', title: label }
    : { label: 'Test', tone: 'warning', title: label }
}

function lastTestWords(verifiedAt: string | null | undefined, error: string | null | undefined, errorAt: string | null | undefined, now: number) {
  const failedLast = !!error && (!verifiedAt || (!!errorAt && new Date(errorAt).getTime() >= new Date(verifiedAt).getTime()))
  if (failedLast) return { lastTest: `Failed${errorAt ? ` ${whenWords(errorAt, { now })}` : ''}`, lastTestTitle: error ?? null }
  return { lastTest: verifiedAt ? whenWords(verifiedAt, { now }) : 'Not yet', lastTestTitle: null }
}

/**
 * The main account (the Sendcloud connection itself) first, then the secondary accounts. "Used by" reads the
 * warehouses' defaultCarrierAccountId: none = the main account; an account no warehouse picked = "No warehouse".
 */
export function accountRows(answer: CarriersAnswer | null, accounts: readonly CarrierAccount[], warehouses: readonly Warehouse[], now: number): AccountRow[] {
  const row = rowOf(answer, 'SENDCLOUD')
  const on = isOn(answer, 'SENDCLOUD')
  const used = (id: string | null) => {
    const list = warehouses.filter((w) => (w.defaultCarrierAccountId ?? null) === id).map(warehouseWords)
    return list.length ? list.join(', ') : 'No warehouse'
  }
  const modes = answer?.modes?.SENDCLOUD
  const mainMode: ModeWords | null = !on || !modes ? null
    : modes === 'live' ? { label: 'Live', tone: 'success', title: 'This server prints real Sendcloud labels.' }
      : modeWords(answer, 'SENDCLOUD')
  const main: AccountRow = {
    id: 'main',
    main: true,
    name: MAIN_ACCOUNT,
    mode: mainMode,
    usedBy: used(null),
    ...(on ? lastTestWords(row?.lastVerifiedAt, row?.lastError, row?.lastErrorAt, now) : { lastTest: '—', lastTestTitle: null }),
    testHeld: on ? null : NOT_CONNECTED_HELD,
  }
  return [main, ...accounts.map((a): AccountRow => ({
    id: a.id,
    main: false,
    name: a.accountLabel,
    mode: accountMode(a.mode),
    usedBy: used(a.id),
    ...lastTestWords(a.lastVerifiedAt, a.lastError, a.lastErrorAt, now),
    testHeld: !on ? NOT_CONNECTED_HELD
      : !a.isActive ? 'This account is switched off.'
        : !a.hasCredentials ? 'No keys saved on this account' : null,
  }))]
}

export interface NewAccount { accountLabel: string; mode: string; publicKey: string; privateKey: string }
export const EMPTY_ACCOUNT: NewAccount = { accountLabel: '', mode: 'sandbox', publicKey: '', privateKey: '' }

/** Why Save account cannot be pressed yet; null when it can. */
export function newAccountHeld(form: NewAccount, accounts: readonly CarrierAccount[]): string | null {
  const name = form.accountLabel.trim()
  if (!name) return 'Type a name first.'
  if (name.toLowerCase() === MAIN_ACCOUNT.toLowerCase() || accounts.some((a) => a.accountLabel.trim().toLowerCase() === name.toLowerCase())) {
    return 'An account with this name already exists.'
  }
  if (!form.publicKey.trim() || !form.privateKey.trim()) return 'Paste the public key and the secret key first.'
  return null
}

/** The body of POST /carriers/SENDCLOUD/accounts. */
export const newAccountBody = (form: NewAccount) => ({
  accountLabel: form.accountLabel.trim(),
  publicKey: form.publicKey.trim(),
  privateKey: form.privateKey.trim(),
  mode: form.mode === 'production' ? 'production' : 'sandbox',
})

/** The answer of POST /carriers/SENDCLOUD/accounts. Never repeats a key. */
export function addAccountNotice(httpOk: boolean, body: { error?: string } | null): Notice {
  if (!httpOk) return { tone: 'danger', title: 'The account was not added', description: body?.error ?? 'Nexus did not answer. Nothing was saved.' }
  return { tone: 'success', title: 'Account added', description: 'Pick it for a warehouse on the Sender tab; that warehouse\'s labels then use it.' }
}

/** The answer of POST /carriers/SENDCLOUD/test (main) or …/accounts/:id/test ({ ok, error?, reason?, dryRun, env }). */
export function accountTestNotice(name: string, httpOk: boolean, body: { ok?: boolean; error?: string; reason?: string; dryRun?: boolean; env?: string } | null): Notice {
  if (!httpOk || !body?.ok) {
    return { tone: 'danger', title: `${name}: the connection failed`, description: body?.error ?? body?.reason ?? 'Nexus could not check the keys. Nothing was changed.' }
  }
  const how = body.dryRun ? 'this server does not call Sendcloud (dry run).'
    : body.env === 'production' ? 'live on this server.' : 'a Sendcloud test environment on this server.'
  return { tone: 'success', title: `${name}: connection works`, description: `Checked just now. The keys answer. Real or test labels is a server setting: ${how}` }
}

// ── The window: Services ────────────────────────────────────────────────────────────────────────────────────────────

/** GET /carriers/SENDCLOUD/services?toCountry=IT — read live from Sendcloud on every call (no synced time). */
export interface Service { externalId: string; name: string; carrier: string; basePriceEur: number | null }

export interface ServiceRow { id: string; carrier: string; name: string; price: number | null }

export const SERVICES_TITLE = 'Services for Italy · read live from Sendcloud'
export const MAPPINGS_TITLE = 'Default service per channel and warehouse'
export const MAPPINGS_NOTE = 'A shipping rule that names a service wins over these defaults.'

export const serviceRows = (services: readonly Service[]): ServiceRow[] =>
  services.map((v) => ({ id: v.externalId, carrier: v.carrier, name: v.name, price: Number.isFinite(v.basePriceEur) ? v.basePriceEur : null }))


/** The answer of POST /carriers/SENDCLOUD/services/sync (carrier-service-sync.job: carriersScanned, servicesSynced, servicesDeactivated). */
export function syncNotice(httpOk: boolean, body: { carriersScanned?: number; servicesSynced?: number; servicesDeactivated?: number; error?: string } | null): Notice {
  if (!httpOk) return { tone: 'danger', title: 'Services were not synced', description: body?.error ?? 'Nexus did not answer. The services kept before stay as they were.' }
  const synced = body?.servicesSynced ?? 0
  const off = body?.servicesDeactivated ?? 0
  const offWords = off ? ` ${off} ${off === 1 ? 'service' : 'services'} Sendcloud no longer offers ${off === 1 ? 'was' : 'were'} switched off; mappings that use them keep working.` : ''
  if (!body?.carriersScanned) return { tone: 'warning', title: 'Nothing was synced', description: 'Sendcloud is not connected here, so no service was read.' }
  if (!synced) return { tone: 'warning', title: 'No service came back from Sendcloud', description: `Nexus asked Sendcloud and read no service.${offWords}` }
  return {
    tone: 'success',
    title: 'Services synced from Sendcloud',
    description: `${synced} ${synced === 1 ? 'service' : 'services'} kept in Nexus for parcels to Italy, Germany, France and the UK.${offWords} Rules and the destination pick can use them now.`,
  }
}

// ── The window: default service per channel and warehouse ──────────────────────────────────────────────────────────

/** GET /carriers/SENDCLOUD/mappings. marketplace 'GLOBAL' = any market; warehouseId null = any warehouse. */
export interface Mapping { id: string; channel: string; marketplace: string; warehouseId: string | null; service: { name: string; externalId?: string } | null }

export interface MappingRow { id: string; ordersFrom: string; warehouse: string; service: string }

const CHANNEL_NAME: Record<string, string> = {
  AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', MANUAL: 'Manual orders',
}
export const CHANNEL_OPTIONS: Option[] = Object.entries(CHANNEL_NAME).map(([value, label]) => ({ value, label }))
export const MARKET_OPTIONS: Option[] = [
  { value: 'GLOBAL', label: 'Any market' },
  ...['IT', 'DE', 'FR', 'ES', 'UK', 'NL'].map((m) => ({ value: m, label: m })),
]

/** "Amazon IT" · "eBay · any market". */
export function ordersFromWords(channel: string, marketplace: string | null | undefined): string {
  const name = CHANNEL_NAME[channel] ?? channel
  return !marketplace || marketplace === 'GLOBAL' ? `${name} · any market` : `${name} ${marketplace}`
}

export function mappingRows(mappings: readonly Mapping[], warehouses: readonly Warehouse[]): MappingRow[] {
  return mappings.map((m) => {
    const w = m.warehouseId ? warehouses.find((x) => x.id === m.warehouseId) : null
    return {
      id: m.id,
      ordersFrom: ordersFromWords(m.channel, m.marketplace),
      warehouse: !m.warehouseId ? 'Any' : w ? (w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code) : 'A warehouse that no longer exists',
      service: m.service?.name ?? '—',
    }
  })
}

export interface NewMapping { channel: string; marketplace: string; warehouseId: string; serviceId: string }
export const EMPTY_MAPPING: NewMapping = { channel: 'AMAZON', marketplace: 'IT', warehouseId: '', serviceId: '' }

export function serviceOptions(services: readonly Service[]): Option[] {
  return [{ value: '', label: 'Pick a service' }, ...services.map((v) => ({ value: v.externalId, label: `${v.carrier} · ${v.name} · ${moneyWords(v.basePriceEur)}` }))]
}

/** Why Save mapping cannot be pressed yet; null when it can. */
export function newMappingHeld(form: NewMapping, services: readonly Service[] | null): string | null {
  if (!services) return 'The services could not be read from Sendcloud.'
  if (!form.serviceId || !services.some((v) => v.externalId === form.serviceId)) return 'Pick a service first.'
  return null
}

/** The mapping the form would replace (the API saves one service per channel, market and warehouse). */
export function replacedMapping(form: NewMapping, mappings: readonly Mapping[]): Mapping | null {
  return mappings.find((m) => m.channel === form.channel && m.marketplace === form.marketplace && (m.warehouseId ?? '') === form.warehouseId) ?? null
}

/** A warning under the form when the save replaces a saved mapping, or null. */
export function mappingHint(form: NewMapping, mappings: readonly Mapping[]): string | null {
  const replaced = replacedMapping(form, mappings)
  const words: string[] = []
  if (replaced) words.push(`This replaces the service saved for these orders (${replaced.service?.name ?? 'none'}).`)
  return words.length ? words.join(' ') : null
}

/** The body of POST /carriers/SENDCLOUD/mappings. */
export function newMappingBody(form: NewMapping, services: readonly Service[]) {
  const v = services.find((x) => x.externalId === form.serviceId)
  return {
    channel: form.channel,
    marketplace: form.marketplace,
    warehouseId: form.warehouseId || null,
    service: { externalId: form.serviceId, name: v?.name ?? '', carrierSubName: v?.carrier },
  }
}

export function mappingNotice(httpOk: boolean, body: { error?: string } | null, form: NewMapping, services: readonly Service[], warehouses: readonly Warehouse[]): Notice {
  if (!httpOk) return { tone: 'danger', title: 'The mapping was not saved', description: body?.error ?? 'Nexus did not answer. Nothing was changed.' }
  const w = form.warehouseId ? warehouses.find((x) => x.id === form.warehouseId) : null
  const where = w ? ` shipped from ${w.code}` : ''
  const service = services.find((x) => x.externalId === form.serviceId)?.name ?? 'this service'
  return {
    tone: 'success',
    title: 'Mapping saved',
    description: `Orders from ${ordersFromWords(form.channel, form.marketplace)}${where} now get ${service}, unless a shipping rule names a service.`,
  }
}

// ── The mapping modal's services: the chosen market's country (lead FIX C item 3) ──────────────────────────────────

/** The Sendcloud country of a market ('UK' → 'GB'); null for "Any market". */
export const marketCountry = (market: string): string | null => (market === 'GLOBAL' ? null : market === 'UK' ? 'GB' : market)

/** The country whose services the modal lists: the market's own, or Italy (the home market) for "Any market". */
export const mappingServicesCountry = (market: string) => marketCountry(market) ?? 'IT'

export const servicesPath = (country: string) => `/api/fulfillment/carriers/SENDCLOUD/services?toCountry=${encodeURIComponent(country)}`

/** The line under the Service field: which list it is. */
export function mappingServicesNote(market: string): string {
  const country = marketCountry(market)
  return country
    ? `Services Sendcloud offers for parcels to ${country}, read live.`
    : 'Any market: these are Sendcloud\'s services to Italy. A parcel to another country may not be able to use the one picked: map each market for those.'
}

export interface MappingServices { market: string; country: string; services: Service[] }

/** Reads the services for the market's country through `read` (the screen's fetch; a stand-in in the tests). */
export async function loadMappingServices(market: string, read: (path: string) => Promise<Service[]>): Promise<MappingServices> {
  const country = mappingServicesCountry(market)
  return { market, country, services: await read(servicesPath(country)) }
}

/** The services the modal may offer: only a list read for the form's market (a list of another market is not used). */
export const servicesForForm = (form: NewMapping, read: MappingServices | null): Service[] | null =>
  read && read.market === form.marketplace ? read.services : null

// ── Unknown outcomes (lead FIX C items 1 and 2) ────────────────────────────────────────────────────────────────────

/** A 422 "key used for a different request": this press did not run; an earlier one with the key reached Nexus. */
export const reusedNotice = (what: string, where: string): Notice => ({
  tone: 'warning',
  title: `${what}: this press was not sent again`,
  description: `An earlier ${what} with the same key already reached Nexus. Check ${where} before you press it again.`,
})

/** After an unknown outcome: the re-read shows the mapping saved with the picked service. */
export const mappingSaved = (form: NewMapping, mappings: readonly Mapping[]) =>
  replacedMapping(form, mappings)?.service?.externalId === form.serviceId

/** After an unknown outcome: the re-read shows an account with the typed name. */
export const accountShown = (form: NewAccount, accounts: readonly CarrierAccount[]) =>
  accounts.some((a) => a.accountLabel.trim().toLowerCase() === form.accountLabel.trim().toLowerCase())
