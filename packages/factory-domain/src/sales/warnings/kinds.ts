import { z } from 'zod'

/**
 * Warn, don't stop (owb- order workflow, plan.md § 5 A "warn only where you already said yes": R39 ship with payment due;
 * base settle 11, S2 ask 22:27). A command that finds one of these does NOT do its work until the caller passes it on
 * (`overrides`, the body's list of the warnings it saw and goes on with): then the work is done and the command's OWN audit
 * row keeps `after.passedWarnings` (+ the reason, when one was given) — apps/factory-api platform/audit/passed-warnings.ts
 * (`checkWarnings`, `passedWarningsAfter`), the pattern of the cutting table's "Cut anyway" (modules/production/cutting).
 * Every other stop of round 0's table STAYS a stop (plan.md § 5 A). S2 owns this list after the base and adds kinds in its
 * own PRs; S3's ship (ss1 step 4) is the first caller.
 *
 *   PAYMENT_DUE_AT_SHIP   the deposit or a payment step due before shipping is still open on an order of the shipment (R39: ship anyway)
 *   PRICE_YES_NO          a second person said no to the price of an order of the shipment
 *   PRICE_YES_WAITS       a second person was asked about that price and has not answered
 *   PRICE_TO_FOLLOW       a piece in it has no price yet: nobody can make its invoice. Never a sum: who lets goods leave may not see one
 */
export const ORDER_WARNING_KINDS = ['PAYMENT_DUE_AT_SHIP', 'PRICE_YES_NO', 'PRICE_YES_WAITS', 'PRICE_TO_FOLLOW'] as const
export type OrderWarningKind = (typeof ORDER_WARNING_KINDS)[number]

/** The words key of each kind in the web's catalogue (factory-web messages/<locale>/<owner's file>.json `warning.<key>`). */
export const ORDER_WARNING_WORD_KEYS: Readonly<Record<OrderWarningKind, string>> = Object.freeze({
  PAYMENT_DUE_AT_SHIP: 'warning.paymentDueAtShip',
  PRICE_YES_NO: 'warning.priceYesNo',
  PRICE_YES_WAITS: 'warning.priceYesWaits',
  PRICE_TO_FOLLOW: 'warning.priceToFollow',
})

/** The words of each kind, as the API's 409 says it (the screens use their own words by the key above). */
export const ORDER_WARNING_WORDS: Readonly<Record<OrderWarningKind, { readonly en: string; readonly it: string }>> = Object.freeze({
  PAYMENT_DUE_AT_SHIP: {
    en: 'A payment due before shipping is still open.',
    it: 'Un pagamento dovuto prima della spedizione è ancora aperto.',
  },
  PRICE_YES_NO: {
    en: 'A second person said no to the price of this order.',
    it: 'Una seconda persona ha detto no al prezzo di questo ordine.',
  },
  PRICE_YES_WAITS: {
    en: 'A second person must still say yes to the price of this order.',
    it: 'Una seconda persona deve ancora dire sì al prezzo di questo ordine.',
  },
  PRICE_TO_FOLLOW: {
    en: 'A piece in it has no price yet. No invoice can be made until it has one.',
    it: 'Un capo non ha ancora un prezzo. Finché non lo ha, non si può fare la fattura.',
  },
})

/** The body's `overrides`: the warnings the caller saw and goes on with (none: stop at the first warning). */
export const overridesSchema = z.array(z.enum(ORDER_WARNING_KINDS)).optional()
export type WarningOverrides = z.infer<typeof overridesSchema>
