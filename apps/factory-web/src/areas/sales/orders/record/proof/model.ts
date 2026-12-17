/**
 * owr-s3-asks (Owner round 2026-12-17, N14 item 7) — "Ask to approve the proof…" on the order, without a screen. The design proof of a
 * made-to-measure line is asked on the LINE (factory-domain approvals-out KIND_RULES PROOF), and its release check holds the work order
 * until the customer said yes; until now no button of the order asked it. Who may: the one who asks a partner to approve
 * (partners.approvals.ask, and .view: the window lists what was asked) and keeps the order (orders.manage) — the API's own rule.
 */

export interface ProofLine {
  readonly id: string
  readonly seq: number
}

export const mayAskProof = (permissions: readonly string[]): boolean => ['partners.approvals.ask', 'partners.approvals.view', 'orders.manage'].every((permission) => permissions.includes(permission))

/** The lines a proof is asked on: the made-to-measure ones of an order that goes on, in the order's own order. */
export function proofLinesOf(order: { readonly status: string; readonly lines: readonly { readonly id: string; readonly seq: number; readonly kind: string }[] }): ProofLine[] {
  if (order.status === 'CLOSED' || order.status === 'CANCELLED') return []
  return order.lines.filter((line) => line.kind === 'MADE_TO_MEASURE').map((line) => ({ id: line.id, seq: line.seq }))
}
