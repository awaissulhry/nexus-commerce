import type { BusinessDate } from '../../core/time'

/**
 * Packing on the phone, pure: how a box travels in the packer's words, which box comes first, what a scanned courier's number is, and until
 * when a closed box opens again.
 */

/** By courier, with our own driver, or the customer comes. */
export const BOX_WAYS = ['COURIER', 'DRIVER', 'COLLECTS'] as const
export type BoxWay = (typeof BOX_WAYS)[number]

export const wayOf = (transportBy: string): BoxWay => (transportBy === 'SENDER' ? 'DRIVER' : transportBy === 'RECIPIENT' ? 'COLLECTS' : 'COURIER')

/** The courier as the packer reads it: the name asked for, else the shipment's, else its code ("poste_italiane" → "POSTE ITALIANE"). */
export function courierName(facts: { readonly asked: string | null; readonly carrierName: string | null; readonly carrierCode: string | null }): string | null {
  return facts.asked?.trim() || facts.carrierName?.trim() || (facts.carrierCode ? facts.carrierCode.toUpperCase().replace(/_/g, ' ') : null)
}

/** What the law wants with the goods and is not on file. */
export const PAPERS_MISSING = ['DECLARATION', 'LEAFLET'] as const
export type PaperMissing = (typeof PAPERS_MISSING)[number]

export interface BoxOrderFacts {
  readonly day: BusinessDate | null
  readonly mine: boolean
  readonly packed: number
  readonly createdAt: string
  /** Every piece is in and a paper of the law is missing: there is nothing to do for a packer now. */
  readonly waits: boolean
}

/** What needs hands first; of these the box I am packing, then the first to leave, then the one that is begun, then the oldest. */
export function compareBoxes(a: BoxOrderFacts, b: BoxOrderFacts): number {
  const day = (value: BusinessDate | null) => value ?? '9999-12-31'
  return Number(a.waits) - Number(b.waits) || Number(b.mine) - Number(a.mine) || day(a.day).localeCompare(day(b.day)) || Number(b.packed > 0) - Number(a.packed > 0) || a.createdAt.localeCompare(b.createdAt)
}

// ---- a closed box opened again ----------------------------------------------------------------------------------------------------

/** Why a closed box stays closed (the issue path `refusal/<CODE>`; the phone words it). */
export const OPEN_AGAIN_REFUSALS = ['NOT_CLOSED', 'LEFT', 'NOTE_MADE', 'COURIER_LABEL'] as const
export type OpenAgainRefusal = (typeof OPEN_AGAIN_REFUSALS)[number]

/** A box opens again until something official names it: the delivery note (the office takes it back first) or a bought courier label. */
export function openAgainRefusal(facts: { readonly status: string; readonly closed: boolean; readonly note: boolean; readonly courierLabel: boolean }): OpenAgainRefusal | null {
  if (facts.status !== 'DRAFT' && facts.status !== 'PACKED') return 'LEFT'
  if (facts.note) return 'NOTE_MADE'
  if (facts.courierLabel) return 'COURIER_LABEL'
  return facts.closed ? null : 'NOT_CLOSED'
}

export const OPEN_AGAIN_WORDS: Readonly<Record<OpenAgainRefusal, string>> = Object.freeze({
  NOT_CLOSED: 'This box is open.',
  LEFT: 'This box left already: it is not opened again here.',
  NOTE_MADE: 'The delivery note is made: the office takes it back first, then the box opens again.',
  COURIER_LABEL: "The courier's label is bought: the office takes it back first, then the box opens again.",
})

// ---- the number on the courier's sticker -------------------------------------------------------------------------------------------

export const COURIER_NUMBER_REFUSALS = ['OWN_LABEL', 'NOT_A_NUMBER'] as const
export type CourierNumberRefusal = (typeof COURIER_NUMBER_REFUSALS)[number]

/** What no courier prints: control signs of a scanned barcode and spaces between its groups. */
const NOISE = /[\u0000-\u001f\u007f\s]/g

/**
 * The courier's number of a scanned sticker (letters, digits, dots, slashes and hyphens; 6 to 60), or why it is none: our own box label
 * lies beside it, and its code (`<shipment>-<box>`), its link, or the card of a basket is no courier's number.
 */
export function courierNumberOf(scanned: string, own: { readonly shipmentNumber: string }): { readonly ok: true; readonly number: string } | { readonly ok: false; readonly code: CourierNumberRefusal } {
  const text = scanned.replace(NOISE, '').toUpperCase()
  const ours = own.shipmentNumber.toUpperCase()
  if (/^HTTPS?:/.test(text) || text === ours || (text.startsWith(`${ours}-`) && /^\d{1,2}$/.test(text.slice(ours.length + 1))) || /^BN-/.test(text)) return { ok: false, code: 'OWN_LABEL' }
  return /^[A-Z0-9][A-Z0-9./-]{4,58}[A-Z0-9]$/.test(text) && /\d/.test(text) ? { ok: true, number: text } : { ok: false, code: 'NOT_A_NUMBER' }
}
