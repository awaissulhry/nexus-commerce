/**
 * PO.9 — the supplier's mail when an order moves to SUBMITTED through the workflow ("Send to supplier" on the old pages, the
 * bulk send, Claude's advance-purchase-order). Since 2026-12-24 it is the ONE order mail of Buying (buying/send-order.ts):
 * the same words in the supplier's language, the same PDF and link, the same switch, and a row in the supplier's time line.
 * Here only the answer keeps its old shape.
 */
import { mailOrder } from './buying/send-order.js'

export interface PoSupplierEmailResult {
  ok: boolean
  token: string
  ackUrl: string
  emailDelivery: { sent: boolean; dryRun: boolean; error?: string; skipped?: boolean }
}

export async function sendPoToSupplier(poId: string, options: { actor?: string | null } = {}): Promise<PoSupplierEmailResult> {
  const mail = await mailOrder(poId, { actor: options.actor ?? null })
  return {
    ok: mail.state !== 'FAILED',
    token: mail.link.split('/').pop() ?? '',
    ackUrl: mail.link,
    emailDelivery: { sent: mail.state === 'SENT', dryRun: false, ...(mail.reasonWords ? { error: mail.reasonWords } : {}) },
  }
}
