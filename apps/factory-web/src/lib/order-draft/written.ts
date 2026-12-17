/**
 * The order as it was written (owb-of5 step 2; design § 5g "A text order on the factory's side"; prototype ui.js `orderTextCard`). Pure;
 * draws nothing. The card itself is the message card since the owner round 2026-12-17 (N32: lib/order-message, both doors, from the
 * server's `message`); what stays here is the ONE question "did this order come as text?" (the office's Confirm: draft/confirm-model.ts).
 */

/** What the customer wrote when it sent the order: the mail's subject, its text, its described lines and its files (names only). */
export interface TextCard {
  readonly subject: string | null
  readonly text: string | null
  /** The lines in the customer's own words ("As in the message"): their number and words. */
  readonly lines: readonly { readonly seq: number; readonly words: string }[]
  readonly files: readonly { readonly id: string; readonly name: string }[]
}

/** The request facts this card reads (lib/order-draft's DraftRequest, the parts it needs). */
export interface WrittenRequest {
  readonly subject?: string | null
  readonly note: string | null
  readonly customLines?: readonly { readonly seq: number; readonly kind: string; readonly description: string | null }[]
  readonly files?: { readonly references: readonly { readonly id: string; readonly originalName: string | null }[] }
}

/**
 * The card "The order as it was written" — only for an order that came as text: the customer's mail has words, or a line is in the
 * customer's own words (a DESCRIBED line). An order typed from the catalogue has no card (null).
 */
export function textCardOf(request: WrittenRequest | null | undefined): TextCard | null {
  if (!request) return null
  const text = request.note?.trim() || null
  const lines = (request.customLines ?? []).filter((line) => line.kind === 'DESCRIBED' && !!line.description?.trim()).map((line) => ({ seq: line.seq, words: line.description!.trim() }))
  const files = (request.files?.references ?? []).filter((file) => file.originalName !== null).map((file) => ({ id: file.id, name: file.originalName! }))
  // owr-s2-17 (look C-P3; P/ui.js orderTextCard `if (!o.text && !(o.atts || []).length && !o.remakeOf) return ''`): files alone make the
  // card too (its body then says "No text. Only a subject.").
  if (!text && lines.length === 0 && files.length === 0) return null
  return { subject: request.subject?.trim() || null, text, lines, files }
}
