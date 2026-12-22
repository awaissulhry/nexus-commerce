import type { CommandTools } from '../../../core/command'
import { cancelClaimInCommand } from '../../purchasing/claims/claims'
import { closeUntoldInCommand } from './discrepancies'
import type { ReceiptRow } from './store'

/**
 * A delivery is taken back (its new "Take back…" and the old record's "Reverse"): inside that command goes what was written beside it and the
 * supplier never heard: a bad delivery still in draft is cancelled, what was only noted as missing or broken is closed. So nothing about
 * goods that are not here is sent later. A bad delivery the supplier heard of stays and is named: a person closes it on its page.
 */
const TAKEN_BACK = 'The delivery was taken back.'

export async function untoldGoesToo(tools: CommandTools, receipt: ReceiptRow): Promise<{ readonly cancelled: string[]; readonly told: { readonly id: string; readonly number: string } | null }> {
  // Each held, so the worker that tells the supplier waits: only one of the two wins.
  const claims = await tools.tx.$queryRaw<{ id: string; number: string; status: string }[]>`SELECT id::text AS id, number, status::text AS status FROM "SupplierClaim" WHERE "goodsReceiptId" = ${receipt.id}::uuid ORDER BY number FOR UPDATE`
  for (const claim of claims) {
    if (claim.status !== 'DRAFT') continue
    await tools.tx.supplierClaim.update({ where: { id: claim.id }, data: { version: { increment: 1 } }, select: { id: true } })
    await cancelClaimInCommand(tools, claim.id, TAKEN_BACK)
  }
  await closeUntoldInCommand(tools, receipt, TAKEN_BACK)
  const told = claims.find((claim) => !['DRAFT', 'CANCELLED', 'CLOSED'].includes(claim.status))
  return { cancelled: claims.filter((claim) => claim.status === 'DRAFT').map((claim) => claim.number), told: told ? { id: told.id, number: told.number } : null }
}
