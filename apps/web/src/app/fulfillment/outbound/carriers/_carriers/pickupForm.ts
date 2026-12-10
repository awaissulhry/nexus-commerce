/**
 * The Book a pickup form (carrier window › Pickups, board O31bCarrierPickups; the End of day modal reuses it): Once or
 * Every week, the date or the days, the From/To window, the warehouse, the carrier the pickup goes to, and what the
 * chosen carrier still needs from the warehouse. The API answers the carriers with GET …/pickups (one per active Sendcloud
 * contract) and checks everything again before it books; this only decides what the form shows and sends.
 *
 * Days are the API's bitmap (apps/api/src/jobs/pickup-dispatch.job.ts todayBit): Mon=1, Tue=2, Wed=4, Thu=8, Fri=16,
 * Sat=32, Sun=64.
 */
import { commandConflict, keepsKey } from '@/lib/command-key'

/** A carrier a Sendcloud pickup can be booked with (GET /fulfillment/carriers/SENDCLOUD/pickups → carriers). */
export interface PickupCarrier {
  code: string
  name: string
  contractId: number
  needsProvince: boolean
  needsPhone: boolean
}

/** The warehouse fields a pickup reads. */
export interface PickupWarehouse {
  id: string
  code: string
  name: string
  isDefault?: boolean
  provinceCode?: string | null
  pickupPhone?: string | null
}

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export type Day = (typeof DAYS)[number]

/** The bit of a day in PickupSchedule.daysOfWeek. */
export const dayBit = (day: Day) => 1 << DAYS.indexOf(day)

export const daysBitmap = (days: readonly Day[]) => days.reduce((n, d) => n | dayBit(d), 0)

export const daysFromBitmap = (bits: number | null | undefined): Day[] => DAYS.filter((d) => ((bits ?? 0) & dayBit(d)) !== 0)

/** "Mon–Fri" for a run of three or more days in a row, else the days: "Mon, Wed, Fri" · "Sat, Sun". */
export function daysWords(bits: number | null | undefined): string {
  const days = daysFromBitmap(bits)
  if (!days.length) return 'no day'
  const idx = days.map((d) => DAYS.indexOf(d))
  const parts: string[] = []
  for (let i = 0; i < idx.length;) {
    let j = i
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j += 1
    if (j - i >= 2) parts.push(`${DAYS[idx[i]]}–${DAYS[idx[j]]}`)
    else for (let k = i; k <= j; k += 1) parts.push(DAYS[idx[k]])
    i = j + 1
  }
  return parts.join(', ')
}

export interface PickupDraft {
  warehouseId: string
  /** Every week (true) or once (false). */
  recurring: boolean
  days: Day[]
  /** yyyy-mm-dd, for a one-time pickup. */
  scheduledFor: string
  /** "16:00" — the carrier's window; empty = the carrier's own. */
  windowStart: string
  windowEnd: string
  notes: string
  carrier: string
  provinceCode: string
  pickupPhone: string
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** yyyy-mm-dd of `now`'s day, in the screen's time: the first day a pickup can be booked for. */
export const today = (now: number) => ymd(new Date(now))

/** yyyy-mm-dd of the day after `now`, in the screen's time. */
export function tomorrow(now: number): string {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  return ymd(d)
}

/** The board's start: every week, Mon–Fri, 16:00–18:00; the date tomorrow for Once. */
export function emptyDraft(now: number, warehouseId = ''): PickupDraft {
  return {
    warehouseId, recurring: true, days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], scheduledFor: tomorrow(now),
    windowStart: '16:00', windowEnd: '18:00', notes: '', carrier: '', provinceCode: '', pickupPhone: '',
  }
}

/** The warehouse the form starts with: the default one, else the first. */
export const startWarehouse = (warehouses: readonly PickupWarehouse[]) => (warehouses.find((w) => w.isDefault) ?? warehouses[0])?.id ?? ''

/** The value of a carrier option: the contract names it, as one account may have two contracts with one carrier. */
export const carrierValue = (c: PickupCarrier) => `${c.code}:${c.contractId}`

/** The picker's options; a carrier with several contracts shows the contract. Empty when there is nothing to choose. */
export function carrierOptions(carriers: PickupCarrier[]): Array<{ value: string; label: string }> {
  if (carriers.length < 2) return []
  return carriers.map((c) => ({
    value: carrierValue(c),
    label: carriers.filter((o) => o.code === c.code).length > 1 ? `${c.name} · contract ${c.contractId}` : c.name,
  }))
}

/** The carrier of this pickup: the only one, or the one chosen; none while several are offered and none is chosen. */
export function chosenCarrier(carriers: PickupCarrier[], value: string): PickupCarrier | null {
  if (carriers.length === 1) return carriers[0]
  return carriers.find((c) => carrierValue(c) === value) ?? null
}

/** What the chosen carrier needs and the chosen warehouse lacks: the form asks for it inline and saves it there. */
export function missingWarehouseFields(carrier: PickupCarrier | null, warehouse: PickupWarehouse | null) {
  return {
    provinceCode: !!(carrier?.needsProvince && warehouse && !warehouse.provinceCode),
    pickupPhone: !!(carrier?.needsPhone && warehouse && !warehouse.pickupPhone),
  }
}

/** The POST body of /fulfillment/carriers/:code/pickups: a one-time pickup sends its date, a weekly one its days. */
export function pickupRequestBody(draft: PickupDraft, carrier: PickupCarrier | null) {
  return {
    warehouseId: draft.warehouseId || null,
    isRecurring: draft.recurring,
    ...(draft.recurring
      ? { daysOfWeek: daysBitmap(draft.days), scheduledFor: null }
      : { daysOfWeek: null, scheduledFor: new Date(draft.scheduledFor).toISOString() }),
    windowStart: draft.windowStart || null,
    windowEnd: draft.windowEnd || null,
    notes: draft.notes.trim() || null,
    ...(carrier ? { carrierCode: carrier.code, contractId: carrier.contractId } : {}),
  }
}

/** Why the form cannot be sent yet, in one sentence; null when it can. */
export function pickupBlocker(carriers: PickupCarrier[], draft: PickupDraft): string | null {
  if (draft.recurring && !draft.days.length) return 'Pick at least one day.'
  if (!draft.recurring && !draft.scheduledFor) return 'Pick a date for the pickup.'
  if (draft.windowStart && draft.windowEnd && draft.windowStart >= draft.windowEnd) return 'From must be before To.'
  if (carriers.length > 1 && !chosenCarrier(carriers, draft.carrier)) return 'Choose the carrier for this pickup.'
  return null
}

/** The warehouse fields to PATCH before the booking (typed here because the carrier needs them); null when none. */
export function warehousePatch(draft: PickupDraft, missing: { provinceCode: boolean; pickupPhone: boolean }) {
  const save: { provinceCode?: string; pickupPhone?: string } = {}
  if (missing.provinceCode && draft.provinceCode.trim()) save.provinceCode = draft.provinceCode.trim()
  if (missing.pickupPhone && draft.pickupPhone.trim()) save.pickupPhone = draft.pickupPhone.trim()
  return Object.keys(save).length ? save : null
}

export interface BookNotice { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; description: string }

/** The answer of POST …/pickups ({ ok, pickup, warnings? }) said on the window. `pickup: null` = Sendcloud booked it, Nexus kept no row. */
export function bookedNotice(recurring: boolean, body: { pickup?: { externalRef?: string | null } | null; externalRef?: string | null; warnings?: string[] } | null): BookNotice {
  const warnings = body?.warnings?.length ? ` ${body.warnings.join(' ')}` : ''
  if (body?.pickup === null) {
    return {
      tone: 'warning',
      title: 'Booked with Sendcloud, not saved in Nexus',
      description: `${body.externalRef ? `Sendcloud's pickup ${body.externalRef}.` : 'Sendcloud booked it.'}${warnings} Do not book it again.`,
    }
  }
  if (recurring) {
    return { tone: warnings ? 'warning' : 'success', title: 'Weekly pickup saved', description: `The daily job books it with Sendcloud each morning of the chosen days.${warnings}` }
  }
  const ref = body?.pickup?.externalRef
  return { tone: warnings ? 'warning' : 'success', title: 'Pickup booked with Sendcloud', description: `Sendcloud confirmed it${ref ? ` · ${ref}` : ''}.${warnings}` }
}

/**
 * What an answer to Book pickup means:
 *   booked   2xx (also `pickup: null`: Sendcloud booked it, the row failed — never book again)
 *   reused   422 "key used for a different request": this press did not run
 *   unknown  no proof either way — any 5xx (502 `outcomeUnknown`: Sendcloud did not answer), the proxy's 500, a 409
 *            "still running": the form freezes and the key is kept; never "Pickup not booked"
 *   refused  any other 4xx: the API's words stay in the form, nothing was booked
 */
export type BookOutcome = 'booked' | 'reused' | 'unknown' | 'refused'

export function bookOutcome(status: number, body: unknown): BookOutcome {
  if (commandConflict(status, body) === 'reused') return 'reused'
  const unknownFlag = !!body && typeof body === 'object' && (body as { outcomeUnknown?: unknown }).outcomeUnknown === true
  if (keepsKey(status, body) || status >= 500 || unknownFlag) return 'unknown'
  return status >= 200 && status < 300 ? 'booked' : 'refused'
}

/** The key survives only an unknown outcome: a second press is then the same request. */
export const bookKeepsKey = (outcome: BookOutcome) => outcome === 'unknown'
