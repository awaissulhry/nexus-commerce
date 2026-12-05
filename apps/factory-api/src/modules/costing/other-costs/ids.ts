import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * owr-s5-f5 (PRODUCTS row 11 + Q7; design prototype cost.js:126 `clog(p, c.name, eur(c.amt), '—')`) — the other costs of a style that
 * have a history: the rows still in the table AND the ones taken out (costing.removeOtherCost deletes the row, so only its audit rows
 * remember it: the add row names the style in `after.styleId`). ONE source for the product's What changed (product/history) and the
 * Cost tab's last changes (costing/cost-log). `scope` is the reader's costing.view company scope (a `where` on `companyId`), applied to
 * both the rows and the audit rows.
 */
export async function otherCostIdsOf(db: FactoryClient | CommandTx, styleId: string, scope: unknown): Promise<{ id: string; companyId: string }[]> {
  const kept = await db.styleOtherCost.findMany({ where: { AND: [scope as Prisma.StyleOtherCostWhereInput, { styleId }] }, select: { id: true, companyId: true } })
  const added = await db.auditLog.findMany({
    where: { AND: [scope as Prisma.AuditLogWhereInput, { recordType: 'StyleOtherCost', action: 'costing.addOtherCost', after: { path: ['styleId'], equals: styleId } }] },
    select: { recordId: true, companyId: true },
  })
  // An other cost is always one company's (StyleOtherCost.companyId): its audit rows name it.
  const out = new Map<string, { id: string; companyId: string }>(kept.map((row) => [row.id, row]))
  for (const row of added) if (!out.has(row.recordId) && row.companyId !== null) out.set(row.recordId, { id: row.recordId, companyId: row.companyId })
  return [...out.values()]
}
