/**
 * What a shipping rule asks for beside the carrier and the service, and where it goes (Shipment.labelExtras):
 *
 *   signature, insuredCents   to Amazon Buy Shipping, with the prices as with the purchase, so the price a person sees before the press
 *                             is the price with them. Sendcloud's parcel call has no field for a signature (it is a service of its own there:
 *                             the rule names it as its service), and Nexus cannot read what its insurance would cost, so it is not sent.
 *   pack, note                words for the person at the pack station: which box, and what to stick on it. No carrier label carries them.
 *
 * Only a rule whose actions say `useExtras` hands them on. A person switches that on in the rule: rules saved them long before
 * anything read them, and no label may change, or cost more, because of that.
 */
import type { RuleActions } from '../shipping-rules/applier.js'

export interface LabelExtras { signature?: true; insuredCents?: number; pack?: string; note?: string; /** The rule's name. */ rule: string }

const word = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : undefined)

export function extrasOfRule(applied: { ruleName: string; actions: RuleActions } | null): LabelExtras | null {
  const a = applied?.actions
  if (!applied || !a?.useExtras) return null
  const cents = a.requireInsurance && typeof a.insuranceCents === 'number' && a.insuranceCents > 0 ? Math.round(a.insuranceCents) : undefined
  const pack = word(a.packagingId), note = word(a.addLabel)
  if (!a.requireSignature && !cents && !pack && !note) return null
  return { ...(a.requireSignature ? { signature: true as const } : {}), ...(cents ? { insuredCents: cents } : {}), ...(pack ? { pack } : {}), ...(note ? { note } : {}), rule: applied.ruleName }
}

/** The stored value as it can be read; anything else = nothing. */
export function readExtras(value: unknown): LabelExtras | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  return {
    ...(v.signature === true ? { signature: true as const } : {}), ...(typeof v.insuredCents === 'number' && v.insuredCents > 0 ? { insuredCents: v.insuredCents } : {}),
    ...(word(v.pack) ? { pack: word(v.pack) } : {}), ...(word(v.note) ? { note: word(v.note) } : {}), rule: word(v.rule) ?? '',
  }
}

export const sameExtras = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(readExtras(a))) === JSON.stringify(sorted(readExtras(b)))
const sorted = (x: LabelExtras | null) => (x ? [x.signature ?? false, x.insuredCents ?? 0, x.pack ?? '', x.note ?? ''] : [false, 0, '', ''])

/** What Amazon Buy Shipping is asked for; undefined = nothing special, the call as it always was. `prefs`: the carrier's own switches. */
export function amazonLabelOptions(extras: unknown, prefs: unknown): { deliveryExperience?: 'DeliveryConfirmationWithSignature'; declaredValue?: { currencyCode: string; amount: number } } | undefined {
  const x = readExtras(extras)
  const signature = x?.signature || (prefs as { signatureOnLabels?: unknown } | null)?.signatureOnLabels === true
  if (!signature && !x?.insuredCents) return undefined
  return {
    ...(signature ? { deliveryExperience: 'DeliveryConfirmationWithSignature' as const } : {}),
    ...(x?.insuredCents ? { declaredValue: { currencyCode: 'EUR', amount: x.insuredCents / 100 } } : {}),
  }
}
