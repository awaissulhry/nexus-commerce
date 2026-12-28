/**
 * FBA v3 FW-21 — the limits "Auto within limits" keeps (boards F32 limits card, F33 limits window and "Turn on Auto"), the
 * pure part. Framework-free (Node tests).
 *
 *   GET  /api/fba/inbound/automation/limits          FB-11: { limits, defaults, set, source, words, fixed, who, month, autoSwitch }
 *   PUT  /api/fba/inbound/automation/limits          (keyed) only the keys that changed; raising a € limit is the Owner's (403)
 *   POST /api/fba/inbound/automation/limits/replay   FB-12: the proposed limits over the last 30 nights (READ ONLY, no key)
 *   GET  /api/fba/inbound/settings/markets           FB-10: per market terms, pallets, capacity (m³ per storage type, month)
 *   PUT  /api/fba/inbound/settings/markets/:mp       (keyed) { capacity: [{ month, m3ByType }] } — typing capacity is the Owner's
 *
 * Money is whole euro cents on the wire; the window types euros. A typed value that is not a number is sent as typed, so
 * the server's sentence says what is wrong (the web never guesses a range). The Amazon fee stop (€0) is fixed: never sent.
 */
import {
  FBA_AUTO_LIMIT_DEFAULTS, FBA_AUTO_LIMIT_KEYS, FBA_AUTO_LIMIT_WORDS, FBA_AUTO_MONEY_KEYS, euros, limitWords,
  type FbaAutoLimitKey, type FbaAutoLimits,
} from '@nexus/shared/fba-limits'

import type { DayBarsDay, DayBarsKey } from '@/design-system/charts/day-bars'

import { capacityViews, monthWords, type CapacityView, type TodayAnswer } from '../today/todayModel'

// Reads (GET, and the replay's read-only POST); the keyed PUTs are written in full where sendCommand sends them.
const AUTOMATION = '/api/fba/inbound/automation'
export const LIMITS_ROUTE = `${AUTOMATION}/limits`
export const REPLAY_ROUTE = `${AUTOMATION}/limits/replay`
export const MARKET_SETTINGS_ROUTE = '/api/fba/inbound/settings/markets'

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const fail = (status: number, body: unknown): never => {
  throw new Error(isRecord(body) && typeof body.error === 'string' && body.error.trim() ? body.error : `The server answered ${status}.`)
}

/* ── the limits read (FB-11) ─────────────────────────────────────────────────────────────────────── */

export interface LimitsRead {
  limits: FbaAutoLimits
  defaults: FbaAutoLimits
  /** The keys this business set itself (the rest are the defaults). */
  set: FbaAutoLimitKey[]
  source: 'BUSINESS' | 'DEFAULTS'
  month: { from: string | null; usedCents: number; leftCents: number }
  /** The server switch for Auto within limits; off → Auto acts as Propose. */
  autoSwitch: boolean
}

function limitsOf(v: unknown, fallback: FbaAutoLimits): FbaAutoLimits {
  const o = isRecord(v) ? v : {}
  const out = { ...fallback }
  for (const key of FBA_AUTO_LIMIT_KEYS) { const n = num(o[key]); if (n !== null) out[key] = n }
  return out
}

export function readLimitsView(status: number, body: unknown): LimitsRead {
  if (status < 200 || status >= 300 || !isRecord(body) || !isRecord(body.limits)) return fail(status, body)
  const defaults = limitsOf(body.defaults, { ...FBA_AUTO_LIMIT_DEFAULTS })
  const limits = limitsOf(body.limits, defaults)
  const m = isRecord(body.month) ? body.month : {}
  return {
    limits, defaults,
    set: Array.isArray(body.set) ? body.set.filter((k): k is FbaAutoLimitKey => (FBA_AUTO_LIMIT_KEYS as readonly unknown[]).includes(k)) : [],
    source: body.source === 'BUSINESS' ? 'BUSINESS' : 'DEFAULTS',
    month: { from: str(m.from), usedCents: num(m.usedCents) ?? 0, leftCents: num(m.leftCents) ?? Math.max(0, limits.monthEurCents - (num(m.usedCents) ?? 0)) },
    autoSwitch: body.autoSwitch === true,
  }
}

/* ── the window's form (F33) ─────────────────────────────────────────────────────────────────────── */

/** Every limit as typed: € keys in euros ("250", "86.40"), the rest whole numbers. */
export type LimitsForm = Record<FbaAutoLimitKey, string>

const isMoney = (key: FbaAutoLimitKey) => FBA_AUTO_MONEY_KEYS.includes(key)
const centsText = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2))

export function limitsForm(l: FbaAutoLimits): LimitsForm {
  return Object.fromEntries(FBA_AUTO_LIMIT_KEYS.map((k) => [k, isMoney(k) ? centsText(l[k]) : String(l[k])])) as LimitsForm
}

/** A typed value as the server reads it: € → whole cents, others whole numbers; empty → null; anything else NaN. */
export function typedValue(key: FbaAutoLimitKey, text: string): number | null {
  const t = text.trim().replace(/\s/g, '')
  if (!t) return null
  if (isMoney(key)) {
    if (!/^\d+([.,]\d{1,2})?$/.test(t)) return Number.NaN
    return Math.round(Number(t.replace(',', '.')) * 100)
  }
  return /^\d+$/.test(t) ? Number(t) : Number.NaN
}

/** The PUT body: only the keys that changed. A value that is not a number rides as typed (the server says why). */
export function limitsBody(saved: FbaAutoLimits, form: LimitsForm): Partial<Record<FbaAutoLimitKey, number | string>> {
  const out: Partial<Record<FbaAutoLimitKey, number | string>> = {}
  for (const key of FBA_AUTO_LIMIT_KEYS) {
    const v = typedValue(key, form[key])
    if (v === null) out[key] = form[key].trim()
    else if (Number.isNaN(v)) out[key] = form[key].trim()
    else if (v !== saved[key]) out[key] = v
  }
  return out
}

/** What a person must fix before Save asks the server: an empty field (each limit is a number). Null when ready. */
export function limitsGap(form: LimitsForm): string | null {
  const empty = FBA_AUTO_LIMIT_KEYS.filter((k) => !form[k].trim())
  return empty.length ? `Type a number for ${empty.map((k) => FBA_AUTO_LIMIT_WORDS[k]).join(', ')}.` : null
}

/** Each € limit the body raises, in words ("€ per send €250 → €300"). Raising a € limit is the Owner's (FA pick 4). */
export function raisedMoney(saved: FbaAutoLimits, body: Partial<Record<FbaAutoLimitKey, number | string>>): string[] {
  return FBA_AUTO_MONEY_KEYS.flatMap((k) => {
    const v = body[k]
    return typeof v === 'number' && v > saved[k] ? [`${FBA_AUTO_LIMIT_WORDS[k]} ${euros(saved[k])} → ${euros(v)}`] : []
  })
}

/** Why Save is held now, or null: nothing changed, a field is empty, or a € limit goes up and this person is not the Owner. */
export function limitsSaveHeld(o: { saved: FbaAutoLimits | null; form: LimitsForm | null; isOwner: boolean; capacityChanged?: boolean }): string | null {
  if (!o.saved || !o.form) return 'Reading the limits…'
  const gap = limitsGap(o.form)
  if (gap) return gap
  const body = limitsBody(o.saved, o.form)
  if (Object.keys(body).length === 0 && !o.capacityChanged) return 'No changes to save.'
  const raised = raisedMoney(o.saved, body)
  if (raised.length && !o.isOwner) return `Only the Owner raises a € limit (${raised.join(', ')}). You may lower it.`
  return null
}

/** The proposed limits for the replay: the typed ones that are numbers laid over the saved ones (nothing saved). */
export function proposedLimits(saved: FbaAutoLimits, form: LimitsForm): Partial<FbaAutoLimits> {
  const out: Partial<FbaAutoLimits> = {}
  for (const key of FBA_AUTO_LIMIT_KEYS) {
    const v = typedValue(key, form[key])
    if (v !== null && !Number.isNaN(v) && v !== saved[key]) out[key] = v
  }
  return out
}

/* ── the replay (FB-12, "These limits on the last 30 nights · nothing saved") ───────────────────── */

export interface ReplayRead {
  from: string
  to: string
  nights: Array<{ day: string; go: number; stop: number; open: number }>
  largestSendCents: number | null
  monthUsedCents: number
  words: string
}

export function readReplay(status: number, body: unknown): ReplayRead {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.nights)) return fail(status, body)
  const nights = body.nights.filter(isRecord).map((n) => {
    const sends = Array.isArray(n.sends) ? n.sends.filter(isRecord) : []
    return {
      day: str(n.day) ?? '',
      go: sends.filter((x) => x.verdict === 'PASS').length,
      stop: sends.filter((x) => x.verdict === 'STOP').length,
      open: sends.filter((x) => x.verdict === 'NEEDS_PERSON').length,
    }
  })
  return {
    from: str(body.from) ?? nights[0]?.day ?? '', to: str(body.to) ?? nights[nights.length - 1]?.day ?? '', nights,
    largestSendCents: num(body.largestSendCents), monthUsedCents: num(body.monthUsedCents) ?? 0, words: str(body.words) ?? '',
  }
}

/** The chart's keys (F33: "Inside every limit" green, "Would stop for a person" amber, hatched so never colour alone). */
export const REPLAY_KEYS: readonly DayBarsKey[] = [
  { id: 'go', label: 'Inside every limit', tone: 'good' },
  { id: 'stop', label: 'Would stop for a person', tone: 'warn', hatch: true },
]

const dayWords = (day: string) => {
  const at = Date.parse(`${day}T12:00:00Z`)
  return Number.isFinite(at) ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(at) : day
}

/** One stacked bar a night: the sends that would have gone, and those that would have stopped (or waited) for a person. */
export function replayDays(r: ReplayRead): DayBarsDay[] {
  return r.nights.map((n) => {
    const stop = n.stop + n.open
    return {
      id: n.day, value: n.go + stop, parts: { go: n.go, stop },
      label: `${dayWords(n.day)}: ${n.go + stop === 0 ? 'no send' : `${n.go} inside every limit, ${stop} would stop for a person`}`,
    }
  })
}
export const replayAxis = (r: ReplayRead) => ({ start: dayWords(r.from), end: dayWords(r.to) })

/* ── market settings (FB-10): terms, pallets, capacity ──────────────────────────────────────────── */

export interface MarketSetting {
  marketplace: string
  active: boolean
  termsAccepted: boolean
  termsAt: string | null
  palletConfirmed: boolean
  palletAt: string | null
  /** "YYYY-MM" → m³ per storage type. */
  capacity: Record<string, Record<string, number>>
}
export interface MarketSettingsRead { markets: MarketSetting[]; storageTypes: string[] }

export function readMarketSettings(status: number, body: unknown): MarketSettingsRead {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.markets)) return fail(status, body)
  return {
    markets: body.markets.filter(isRecord).filter((m) => typeof m.marketplace === 'string').map((m) => {
      const cap = isRecord(m.capacity) ? m.capacity : {}
      const capacity: MarketSetting['capacity'] = {}
      for (const [month, entry] of Object.entries(cap)) {
        const by = isRecord(entry) && isRecord(entry.m3ByType) ? entry.m3ByType : {}
        capacity[month] = Object.fromEntries(Object.entries(by).filter(([, v]) => typeof v === 'number' && Number.isFinite(v))) as Record<string, number>
      }
      return {
        marketplace: m.marketplace as string, active: m.active !== false, termsAccepted: m.termsAccepted === true, termsAt: str(m.partneredTermsAcceptedAt),
        palletConfirmed: m.palletPcpConfirmed === true, palletAt: str(m.palletPcpConfirmedAt), capacity,
      }
    }),
    storageTypes: Array.isArray(body.storageTypes) ? body.storageTypes.filter((t): t is string => typeof t === 'string') : ['STANDARD', 'OVERSIZE', 'APPAREL'],
  }
}

/** The capacity types the window shows: the three F41 draws, plus any other one a market typed. */
export function capacityTypes(r: MarketSettingsRead, month: string): string[] {
  const shown = ['STANDARD', 'OVERSIZE', 'APPAREL'].filter((t) => r.storageTypes.includes(t))
  for (const m of r.markets) for (const t of Object.keys(m.capacity[month] ?? {})) if (!shown.includes(t)) shown.push(t)
  return shown
}

/** market → type → m³ as typed. */
export type CapacityForm = Record<string, Record<string, string>>

export function capacityForm(r: MarketSettingsRead, month: string): CapacityForm {
  const types = capacityTypes(r, month)
  return Object.fromEntries(r.markets.filter((m) => m.active).map((m) => [
    m.marketplace, Object.fromEntries(types.map((t) => { const v = m.capacity[month]?.[t]; return [t, v === undefined ? '' : String(v)] })),
  ]))
}

const m3Of = (text: string): number | string | null => {
  const t = text.trim().replace(',', '.')
  if (!t) return null
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : text.trim()
}

/** One PUT per market whose capacity changed: { capacity: [{ month, m3ByType }] } (an emptied type is left out). */
export function capacityBodies(r: MarketSettingsRead, form: CapacityForm, month: string): Array<{ market: string; body: { capacity: Array<{ month: string; m3ByType: Record<string, number | string> }> } }> {
  return Object.entries(form).flatMap(([market, typed]) => {
    const saved = r.markets.find((m) => m.marketplace === market)?.capacity[month] ?? {}
    const next: Record<string, number | string> = {}
    for (const [type, text] of Object.entries(typed)) { const v = m3Of(text); if (v !== null) next[type] = v }
    const same = Object.keys(next).length === Object.keys(saved).length && Object.entries(next).every(([t, v]) => saved[t] === v)
    return same ? [] : [{ market, body: { capacity: [{ month, m3ByType: next }] } }]
  })
}

/** The Rome month now ("2026-12"). */
export function romeMonth(now: number): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Europe/Rome' }).format(now).slice(0, 7)
}

/* ── the F32 card: "Limits Auto keeps · all must hold" ───────────────────────────────────────────── */

export interface LimitRow { id: string; label: string; value: string; note: string }

const STORAGE_SHORT: Readonly<Record<string, string>> = { STANDARD: 'Standard', OVERSIZE: 'Oversize', APPAREL: 'Apparel', FOOTWEAR: 'Footwear', EXTRA_LARGE: 'Extra-large' }
const m3 = (v: number) => `${Math.round(v * 10) / 10} m³`

/** "Standard 18.4 of 25 m³ · Oversize 3.2 of 6 m³" per market; where the m³ at Amazon is null, the server's own words. */
export function capacityNote(views: readonly CapacityView[]): string {
  if (views.length === 0) return 'No rule is on: no market to show'
  const one = views.length === 1
  return views.map((v) => {
    if (v.rows.length === 0) return `${one ? '' : `${v.market}: `}nothing typed for ${v.month}`
    const parts = v.rows.map((r) => (r.atAmazon !== null ? `${STORAGE_SHORT[r.type] ?? r.label} ${m3(r.atAmazon)} of ${m3(r.limit)}` : `${STORAGE_SHORT[r.type] ?? r.label} limit ${m3(r.limit)}`))
    const later = v.rows.find((r) => r.later)?.later
    return `${one ? '' : `${v.market}: `}${parts.join(' · ')}${later ? ` (at Amazon: ${later})` : ''}`
  }).join(' · ')
}

/** The rows of the F32 limits card, from the limits read and (when read) Today's capacity, booked sends and read ages. */
export function limitRows(l: LimitsRead, today: TodayAnswer | null, agesWords: string | null): LimitRow[] {
  const x = l.limits
  const booked = (today?.voidWindows ?? []).map((w) => w.amountCents).filter((c): c is number => typeof c === 'number')
  return [
    { id: 'send', label: '€ per send', value: `≤ ${euros(x.sendEurCents)}`, note: booked.length ? `booked now: ${booked.map(euros).join(' and ')}` : '' },
    { id: 'month', label: '€ per month', value: `≤ ${euros(x.monthEurCents)}`, note: `${euros(l.month.usedCents)} used · ${euros(l.month.leftCents)} left` },
    { id: 'units', label: 'Units per send', value: `≤ ${x.sendUnits}`, note: '' },
    { id: 'sku', label: 'Units per SKU in one send', value: `≤ ${x.skuUnits}`, note: 'a rule may go lower' },
    { id: 'boxes', label: 'Boxes per send', value: `≤ ${limitWords('sendBoxes', x.sendBoxes)} · ≤ ${limitWords('sendPallets', x.sendPallets)}`, note: '' },
    { id: 'fee', label: 'Amazon fee', value: 'any fee above €0 stops', note: 'prep, label, manual count, placement' },
    { id: 'capacity', label: 'Capacity at Amazon', value: 'send must fit this month', note: today ? capacityNote(capacityViews(today)) : '' },
    { id: 'floor', label: 'Own stock floor', value: `keep ${x.ownFloorDays} d of own sales`, note: 'per SKU at the From warehouse' },
    { id: 'data', label: 'Data fresh', value: `FBA stock ≤ ${x.dataMaxHours} h · sales of yesterday in`, note: agesWords ?? '' },
    { id: 'void', label: 'Void window kept', value: 'parcel 24 h · a working day starts in it', note: 'Saturday / holiday-eve finds wait for the morning · pallets: always a person' },
  ]
}

/** "€646.40 of €1,500 this month · resets 1 Jan". */
export function monthWordsOf(l: LimitsRead, now: number): string {
  const month = romeMonth(now)
  const [y, m] = month.split('-').map(Number)
  const next = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1, 12))
  const resets = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(next)
  return `of ${euros(l.limits.monthEurCents)} this month · resets ${resets}`
}

/* ── "Turn on Auto within limits" (F33 bottom): every requirement shown ─────────────────────────── */

export type RequirementState = 'ok' | 'warn' | 'unknown'
export interface Requirement { id: string; title: string; sub: string; state: RequirementState }

const shortDay = (iso: string | null) => {
  if (!iso) return null
  const at = Date.parse(iso)
  return Number.isFinite(at) ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' }).format(at) : null
}

/**
 * The requirements before Auto within limits, each from what the server holds. A missing one keeps that market at
 * Propose (the run's own rule); the dialog only shows them. A fact the server does not keep says so (state `unknown`).
 */
/** What a business should have seen before Auto: days on Propose, and cards a person decided. Advice, never a lock. */
export const TRIED = { days: 14, cards: 10 } as const
/** The server's count for it (Today's read, `turnOnAuto`); null = not read. */
export interface TriedFacts { daysOnPropose: number | null; decidedCards: number; words: string }
export function readTried(status: number, body: unknown): TriedFacts {
  const b = (body && typeof body === 'object' ? (body as { data?: unknown; turnOnAuto?: unknown }).data ?? body : null) as { turnOnAuto?: Partial<TriedFacts> } | null
  const t = b?.turnOnAuto
  if (status < 200 || status >= 300 || !t || typeof t.decidedCards !== 'number') throw new Error('The days on Propose could not be read')
  return { daysOnPropose: typeof t.daysOnPropose === 'number' ? t.daysOnPropose : null, decidedCards: t.decidedCards, words: typeof t.words === 'string' ? t.words : '' }
}

export function autoRequirements(o: { limits: LimitsRead | null; markets: MarketSettingsRead | null; tried?: TriedFacts | null; autoSwitch: boolean; now: number }): Requirement[] {
  const month = romeMonth(o.now)
  const active = (o.markets?.markets ?? []).filter((m) => m.active)
  const ticked = active.filter((m) => m.termsAccepted)
  const notTicked = active.filter((m) => !m.termsAccepted)
  const typed = active.filter((m) => Object.keys(m.capacity[month] ?? {}).length > 0)
  const types = [...new Set(typed.flatMap((m) => Object.keys(m.capacity[month] ?? {})))].map((t) => STORAGE_SHORT[t] ?? t)
  const pallets = active.filter((m) => m.palletConfirmed)
  const l = o.limits
  const lastTick = ticked.map((m) => m.termsAt).filter((d): d is string => !!d).sort().pop() ?? null
  return [
    {
      id: 'terms', title: 'Seller Central partnered-carrier terms ticked',
      state: !o.markets ? 'unknown' : notTicked.length === 0 && ticked.length > 0 ? 'ok' : 'warn',
      sub: !o.markets ? 'Reading the markets…'
        : active.length === 0 ? 'No active Amazon market'
          : [
            ticked.length ? `${ticked.map((m) => m.marketplace).join(', ')} ticked${shortDay(lastTick) ? ` ${shortDay(lastTick)}` : ''}` : null,
            notTicked.length ? `${notTicked.map((m) => m.marketplace).join(', ')} not yet: ${notTicked.length === 1 ? 'that market stays' : 'those markets stay'} Propose` : null,
          ].filter(Boolean).join(' · '),
    },
    {
      id: 'propose', title: `${TRIED.days} days on Propose · ${TRIED.cards} cards decided`,
      state: !o.tried || o.tried.daysOnPropose === null ? 'unknown' : o.tried.daysOnPropose >= TRIED.days && o.tried.decidedCards >= TRIED.cards ? 'ok' : 'warn',
      sub: !o.tried ? 'Not read: look in the Run log before you turn Auto on' : o.tried.words,
    },
    {
      id: 'limits', title: 'Limits saved',
      state: !l ? 'unknown' : 'ok',
      sub: !l ? 'Reading the limits…'
        : `${euros(l.limits.sendEurCents)} a send · ${euros(l.limits.monthEurCents)} a month · ${l.limits.sendUnits} u · ${limitWords('sendBoxes', l.limits.sendBoxes)}${l.source === 'DEFAULTS' ? ' (the defaults: nothing saved yet)' : ''}`,
    },
    {
      id: 'writes', title: 'Amazon writes on for this account', state: o.autoSwitch ? 'ok' : 'warn',
      sub: o.autoSwitch ? 'The server switch for Auto is on' : 'The server switch for Auto is off: Auto acts as Propose',
    },
    {
      id: 'capacity', title: `Capacity limits typed for ${monthWords(month)}`,
      state: !o.markets ? 'unknown' : active.length > 0 && typed.length === active.length ? 'ok' : 'warn',
      sub: !o.markets ? 'Reading the markets…'
        : typed.length === 0 ? 'None typed: every send stops for you until they are typed from Seller Central'
          : `${types.join(', ')}${typed.length < active.length ? ` · not typed for ${active.filter((m) => !typed.includes(m)).map((m) => m.marketplace).join(', ')}` : ''}`,
    },
    {
      id: 'pallets', title: 'Pallet path', state: 'ok',
      sub: pallets.length ? `Confirmed for ${pallets.map((m) => m.marketplace).join(', ')} · pallets still go to a person` : 'Not confirmed for any market · pallets go to a person',
    },
  ]
}

export const AUTO_COPY = {
  title: 'Turn on Auto within limits',
  sub: 'Owner only. You can step down or press Emergency stop at any time.',
  tonightTitle: 'What changes tonight',
  tonight: (runAt: string) => `The ${runAt} run books parcel sends that pass every limit when a working day starts inside the 24 h void window, and starts their countdowns. Pallets and everything else come to Today › Needs you.`,
  understand: (l: LimitsRead | null) => l
    ? `I understand Auto books partnered carriers and spends up to ${euros(l.limits.sendEurCents)} a send and ${euros(l.limits.monthEurCents)} a month without asking.`
    : 'I understand Auto books partnered carriers and spends up to the limits without asking.',
  tick: 'Tick that you understand what Auto spends',
  yes: 'Turn on Auto within limits',
} as const

export const LIMITS_COPY = {
  title: 'Limits for Auto',
  sub: 'All must hold for Auto to book a send. A rule may set lower limits, never higher.',
  money: 'Money',
  moneyNote: 'Carrier cost only. Any Amazon fee above €0 always stops (fixed; it cannot be raised).',
  size: 'Size of one send',
  stock: 'Stock, capacity, data',
  capacityFixed: 'Send must fit the capacity left this month (Settings)',
  fixed: 'Parcels: Auto books only when a working day starts inside the 24 h void window. Pallets: always a person (Propose) until the first live pallet plan confirms Italy works. Both fixed.',
  capacityTitle: (month: string) => `Capacity at Amazon · ${month}`,
  capacitySub: 'm³ per storage type, typed from Seller Central (Amazon has no API for them). Owner only.',
  replayTitle: 'These limits on the last 30 nights · nothing saved',
  whoTitle: 'Who may change this',
  who: 'Lowering any limit: anyone who manages FBA. Raising a € limit and typing capacity: the Owner only. Every change is kept in the audit log with before → after; it counts from the next run.',
  defaults: 'Defaults in force: nothing saved for this business yet',
  saved: (n: number) => `Saved for this business: ${n} of ${FBA_AUTO_LIMIT_KEYS.length} limits set, the rest are the defaults`,
  save: 'Save limits',
  cancel: 'Cancel',
} as const

/** The do / never lists (F32 right card). Words of the plan; nothing here is a setting. */
export const DO_NEVER = {
  title: 'What Auto will do · never do',
  doTitle: 'Will do, inside the limits',
  neverTitle: 'Never',
  does: [
    'Size each send from the forecast, in whole cartons first',
    'Create the plan at Amazon and send box content by API (2D barcode only as fallback)',
    'Pick placement: cheapest, at most 2 shipments',
    'Pick the partnered parcel carrier (a cheaper pallet goes to a person)',
    'Book a parcel and start the 24 h void countdown, only when a working day starts inside it',
    'Put every label into one print run (FNSKU incl. new SKUs, box, pallet, BOL)',
    'Track it; compare received vs sent; draft a claim on a gap',
  ],
  never: [
    'Go over a limit, even by €0.01',
    'Accept any Amazon fee above €0 (prep, label, manual count)',
    'Book a pallet: always a person (Propose) until the first live pallet plan',
    'Send hazmat with a partnered carrier (EU rule)',
    'Use own stock below the floor',
    'Change an Amazon FBA quantity',
    'Mark a shipment shipped: the carrier scan does that',
    'Run on stale data: the whole run is skipped',
  ],
} as const

export const LIMIT_KEY_WORDS = FBA_AUTO_LIMIT_WORDS
export { FBA_AUTO_LIMIT_KEYS, FBA_AUTO_MONEY_KEYS }
