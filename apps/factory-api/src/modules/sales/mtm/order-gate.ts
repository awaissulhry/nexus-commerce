import { said, DomainError } from '@nexus/factory-domain/core/errors'
import { ForbiddenError } from '@nexus/factory-domain/core/errors' // owr-s4-ov6c
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_MTM_SWITCH } from '@nexus/factory-domain/product/mtm-rules/permissions'
import type { CommandTools } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import type { Reader } from './store'

/**
 * A made-to-measure unit's order waits for the factory review (B-W2b-358; SAL-292 "the factory confirms the measures or asks for
 * more before the order is confirmed"; B-W2b-297: the database does not require it, the API does):
 *
 *   mtmOrderPlan(db, lines)        orders/make.ts, BEFORE the order row: a made-to-measure line of a style no longer flagged
 *                                  made to measure is refused in words (409; the database's SalesOrderLine_mtm_style would
 *                                  answer 500), and `waits` when a unit's measures are not CONFIRMED: the order is made
 *                                  PENDING_APPROVAL (B-W2b-281: nothing moves into it later, it is inserted waiting)
 *   measuresWait(reviews)          what they wait for: our review, or more measures from the customer
 *   waitsForMeasures(db, orderId)  the yes of a SALES_ORDER request (orders-depth/approval.ts) and a credit override or a
 *                                  passing re-check (credit/override.ts): while true the order keeps waiting (the yes is kept)
 *   ordersAfterReview(tools, id)   (./orders.ts) the review's CONFIRM, in its command: every waiting order with a unit on that revision that
 *                                  now waits for nothing else goes on (CONFIRMED and W1's sales_order.status_changed, which
 *                                  B-W2b-294's handler follows to carry the delivery schedule): no other unit unconfirmed, no
 *                                  SALES_ORDER request pending, no credit HOLD standing, and no SALES_ORDER rule holding on it
 *                                  without an APPROVED request
 */

export interface MtmLine {
  readonly seq: number
  readonly kind: string
  readonly styleId: string
  readonly measurementProfileId: string | null
}

const offSaid = (off: readonly { readonly seq: number; readonly code: string | null }[]): { en: string; it: string } => {
  const list = (line: string) => off.map(({ seq, code }) => `${line} ${seq}${code ? ` (${code})` : ''}`).join(', ')
  return {
    en: `No longer made to measure: ${list('line')}. Going on makes ${off.length === 1 ? 'the product' : 'these products'} made to measure again.`,
    it: `Non più su misura: ${list('riga')}. Andando avanti ${off.length === 1 ? 'il prodotto torna' : 'questi prodotti tornano'} su misura.`,
  }
}

/** See the file's head: refuses an unflagged style in words; `waits` while a unit's measures are not confirmed. */
export async function mtmOrderPlan(db: Reader, lines: readonly MtmLine[], anyway?: { readonly tools: CommandTools; readonly override: OverrideInput | null | undefined }): Promise<{ waits: boolean }> {
  const units = lines.filter((line) => line.kind === 'MADE_TO_MEASURE' && line.measurementProfileId !== null)
  if (units.length === 0) return { waits: false }
  const styles = await db.style.findMany({ where: { id: { in: [...new Set(units.map((line) => line.styleId))] } }, select: { id: true, code: true, mtmAllowed: true } })
  const off = units.filter((line) => styles.find((style) => style.id === line.styleId)?.mtmAllowed !== true)
  if (off.length > 0) {
    const words = off.map((line) => `line ${line.seq} (${styles.find((style) => style.id === line.styleId)?.code ?? 'a style'})`)
    const message = said(`A made-to-measure unit's style is no longer made to measure: ${words.join(', ')}. A person flags the style again (PRD-017), or the unit leaves the quote.`, `Il prodotto di un capo su misura non è più su misura: ${words.join(', ')}. Qualcuno lo segna di nuovo su misura, o il capo esce dall’offerta.`)
    // owr-s4-ov6c (design/finish-audit-2026-12-03 BLOCKS A32 at the order gate; lead d3): the office's make-order passes it with a reason
    // for product.mtm.switch — the styles are flagged again first (their own audit rows; the database's SalesOrderLine_mtm_style asks
    // the flag). A customer's acceptance (no `anyway`) and a stop not named refuse as before.
    if (!anyway) throw new DomainError('conflict', message, off.map((line) => ({ path: `line-rule/MTM_NOT_STARTED/${line.seq}`, message })))
    const { tools } = anyway
    if (anyway.override?.codes.includes('MTM_NOT_STARTED') && (tools.context.audience !== 'office' || !can(actorOf(tools.context), PRODUCT_MTM_SWITCH, {}))) throw new ForbiddenError('Starting made-to-measure for this style needs the right to switch made-to-measure on.', 'Per iniziare il su misura con questo prodotto ti serve il permesso di attivare il su misura.')
    // Not named with a reason: the kit's 409 (the office's window asks why); named: passed, the styles flagged again.
    await passChecks(tools, [{ code: 'MTM_NOT_STARTED', words: message, said: offSaid(off.map((line) => ({ seq: line.seq, code: styles.find((style) => style.id === line.styleId)?.code ?? null }))), overridable: true }], anyway.override)
    for (const styleId of new Set(off.map((line) => line.styleId))) {
      const style = await tools.tx.style.update({ where: { id: styleId }, data: { mtmAllowed: true, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true, companyId: true } })
      tools.audit({ action: 'product.styles.flagMadeToMeasure', recordType: 'Style', recordId: styleId, companyId: style.companyId, before: { mtmAllowed: false }, after: { mtmAllowed: true } })
    }
  }
  const profiles = await db.measurementProfile.findMany({ where: { id: { in: units.map((line) => line.measurementProfileId!) } }, select: { id: true, reviewStatus: true } })
  return { waits: profiles.some((profile) => profile.reviewStatus !== 'CONFIRMED') || profiles.length < new Set(units.map((line) => line.measurementProfileId)).size }
}

/** What unconfirmed measures wait for: our review, or the customer (we asked for more of every one of them); null: all are confirmed. */
export function measuresWait(reviews: readonly (string | null)[]): 'MEASUREMENTS' | 'MORE_MEASURES' | null {
  const open = reviews.filter((status) => status !== 'CONFIRMED')
  return open.length === 0 ? null : open.every((status) => status === 'NEED_MORE') ? 'MORE_MEASURES' : 'MEASUREMENTS'
}
export async function measuresWaitOf(db: Reader, orderId: string): Promise<ReturnType<typeof measuresWait>> {
  const lines = await db.salesOrderLine.findMany({ where: { orderId, takenOut: false, kind: 'MADE_TO_MEASURE', measurementProfileId: { not: null } }, select: { measurementProfileId: true } })
  const ids = [...new Set(lines.map((line) => line.measurementProfileId!))]
  if (ids.length === 0) return null
  const found = new Map((await db.measurementProfile.findMany({ where: { id: { in: ids } }, select: { id: true, reviewStatus: true } })).map((row) => [row.id, row.reviewStatus as string]))
  return measuresWait(ids.map((id) => found.get(id) ?? null))
}

/** True while one of the order's made-to-measure units is made to measures the factory has not confirmed. */
export async function waitsForMeasures(db: Reader, orderId: string): Promise<boolean> {
  const lines = await db.salesOrderLine.findMany({ where: { orderId, takenOut: false /* s2-lines-tabs: a unit an order change took out waits for nothing */, kind: 'MADE_TO_MEASURE', measurementProfileId: { not: null } }, select: { measurementProfileId: true } })
  if (lines.length === 0) return false
  const confirmed = await db.measurementProfile.count({ where: { id: { in: [...new Set(lines.map((line) => line.measurementProfileId!))] }, reviewStatus: 'CONFIRMED' } })
  return confirmed < new Set(lines.map((line) => line.measurementProfileId)).size
}
