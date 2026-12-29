import { inBoth, joinedCheck, type CheckResult } from '../core/overrides'
import type { SendCheck, SendCheckCode } from './orders'

/**
 * owr-ov-f1 — the stops of a purchase order's send a person may pass (design/finish-audit-2026-12-03 BLOCKS F6–F9; the Owner,
 * 2026-12-04: "in manufacturing, everything should be able to be overridden"). The override kit (core/overrides.ts): each one
 * is a WARNING the person passes with "Do it anyway…" and a reason, kept on the send's audit row (`after.overridden`). Who may:
 * whoever may send the order (purchasing.send); a supplier's standing also needs purchasing.supplier.override (BLOCKS F9).
 *
 *   LINE_NOT_PRICED      F7  a line has no price: it goes as it is (the price follows; the supplier's invoice is matched later)
 *   REQUESTED_DATE_PAST  F8  the order's delivery date is past
 *   NEED_DATE_PAST       F8  a line's need date is past
 *   DELIVERY_DATE_PAST   F8  a delivery of a line's schedule is past
 *   SUPPLIER_NOT_ACTIVE  F9  the supplier is on hold, blocked, inactive, or a prospect (a standard order); never an ARCHIVED
 *                            party (restore it first)
 *   SENT_OUTSIDE         F6  "Mark as sent (outside the app)": the order was placed by phone, WhatsApp or on the supplier's own
 *                            PDF. No e-mail and no confirm link, so the checks of the e-mail (a contact who receives orders,
 *                            with an address) do not apply; our PDF is still made and kept, and the order is SENT (its goods
 *                            are received)
 *
 * Every other stop stays hard (BLOCKS F10 the letterhead, the delivery address, the rate; F11 a draft only; the compliance
 * gate's second person, F5; a protector's certificate, F21; a schedule that is not its line).
 */
export const SEND_OVERRIDABLE: readonly SendCheckCode[] = Object.freeze(['LINE_NOT_PRICED', 'REQUESTED_DATE_PAST', 'NEED_DATE_PAST', 'DELIVERY_DATE_PAST', 'SUPPLIER_NOT_ACTIVE'])

/** The warning of "Mark as sent (outside the app)" (BLOCKS F6): its reason says how the order was placed. */
export const SENT_OUTSIDE = 'SENT_OUTSIDE'
export const SENT_OUTSIDE_WORDS =
  "Nothing goes to the supplier from here: no e-mail and no confirm link. The order is marked sent as you placed it outside the app: say how in the reason (by phone, WhatsApp, the supplier's own PDF)."

const SENT_OUTSIDE_WORDS_IT =
  'Da qui non parte niente per il fornitore: nessuna e-mail e nessun link di conferma. L’ordine è segnato come inviato, perché l’hai fatto fuori dall’app: scrivi nel motivo come (telefono, WhatsApp, il PDF del fornitore).'

/** The checks of the e-mail: an order marked sent outside the app does not need them. */
export const MAIL_CHECKS: readonly SendCheckCode[] = Object.freeze(['NO_CONTACT', 'CONTACT_NOT_ORDERS', 'NO_CONTACT_EMAIL'])

export interface SendOverrideFacts {
  /** The person holds purchasing.supplier.override over the order (its company, site and supplier). */
  readonly supplierOverride: boolean
  /** The supplier's party is ARCHIVED: its standing is never passed. */
  readonly supplierArchived: boolean
  /** "Mark as sent (outside the app)". */
  readonly outside: boolean
  /**
   * The goods are here already and the order is written for them afterwards (price-after): nothing is delivered any more, so no address is
   * asked. A supplier nobody has looked at yet (a prospect) stops nothing: its goods are in the house and are owed. One that somebody
   * blocked or holds is still passed only by who may.
   */
  readonly here?: boolean
  /** The supplier is a prospect: nobody decided anything about it yet. */
  readonly prospect?: boolean
}

/** What only an order for goods that still come needs. */
export const DELIVERY_CHECKS: readonly SendCheckCode[] = Object.freeze(['NO_DELIVERY_ADDRESS'])

/** May this person pass this stop with a reason? */
export function overridableSendCheck(check: Pick<SendCheck, 'code' | 'severity'>, facts: Pick<SendOverrideFacts, 'supplierOverride' | 'supplierArchived' | 'here' | 'prospect'>): boolean {
  if (check.severity !== 'BLOCKS' || !SEND_OVERRIDABLE.includes(check.code)) return false
  if (check.code === 'SUPPLIER_NOT_ACTIVE') return !facts.supplierArchived && (facts.supplierOverride || (facts.here === true && facts.prospect === true))
  return true
}

export interface SendOverrides {
  /** The checks, each stop marked `overridable` (an outside send leaves the e-mail's checks out). */
  readonly checks: readonly SendCheck[]
  /** The stops nobody passes here. */
  readonly hard: readonly SendCheck[]
  /** The warnings to pass with a reason, one per code (the words of its stops together); SENT_OUTSIDE first. */
  readonly warnings: readonly CheckResult[]
}

/** The send's checks sorted for the override kit (see the module comment). */
export function sendOverrides(checks: readonly SendCheck[], facts: SendOverrideFacts): SendOverrides {
  const kept = checks.filter((check) => !(facts.outside && MAIL_CHECKS.includes(check.code)) && !(facts.here && DELIVERY_CHECKS.includes(check.code)))
  const marked = kept.map((check): SendCheck => (check.severity === 'BLOCKS' ? { ...check, overridable: overridableSendCheck(check, facts) } : check))
  const stops = new Map<string, CheckResult>()
  for (const check of marked) {
    if (!check.overridable) continue
    const stop: CheckResult = { code: check.code, ...inBoth(check.message, check.words?.it ?? check.message), overridable: true }
    const seen = stops.get(check.code)
    stops.set(check.code, seen ? joinedCheck(seen, stop) : stop)
  }
  const warnings: CheckResult[] = [...(facts.outside ? [{ code: SENT_OUTSIDE, ...inBoth(SENT_OUTSIDE_WORDS, SENT_OUTSIDE_WORDS_IT), overridable: true }] : []), ...stops.values()]
  return { checks: marked, hard: marked.filter((check) => check.severity === 'BLOCKS' && !check.overridable), warnings }
}
