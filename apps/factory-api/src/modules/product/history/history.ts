import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PRODUCT_CHANGES_VIEW } from '@nexus/factory-domain/product/changes/permissions'
import type { CostHistoryLineView, ProductHistoryView } from '@nexus/factory-domain/product/history/contracts'
import { askLinesOf, costLinesOf, isCostRow, newestFirst, oneRowPerChange, productLinesOf, releaseLinesOf, type HistoryRow } from '@nexus/factory-domain/product/history/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { requestWall } from '../changes/store'
import { contextOf, readStyle, styleScope } from '../styles/store'
import type { Reader } from '../techpack/facts'
import { historyOf, namesOf } from '../techpack/documents'
import { otherCostIdsOf } from '../../costing/other-costs/ids' // owr-s5-f5 (Q7)

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prototype prod.js:114-131) — GET /product/styles/:styleId/history, a product's "What
 * changed" on Versions & changes, newest first:
 *
 *   product  the Tech pack's history read (techpack/documents historyOf: the audit rows of the style, its revisions, pictures, logos,
 *            material lines, route steps, protector placements and colourways) WITHOUT "since" (the newest 500 rows), one line per
 *            change (factory-domain product/history/rules: a code, data, who through ONE allow-list); never a price.
 *   asks     the product's change requests the reader may see (product.changes.view with its own walls: the list's company scope
 *            and requestWall, the brand wall of B-PR-10): asked, done, rejected — none without that right.
 *   costs    the owner's own lines (prod.js:116 "Nobody else gets a money line"): only with costing.view over the style and the cost
 *            grain — a cost sheet version made / approved / changed, a standard cost kept or sent for a yes, an other cost with its
 *            amounts. The answer's money.cost field: the grain filter drops it for everyone else too.
 *   people   the office people who made or released each revision (the revision rows' names, never "A colleague" where the
 *            office reads names: the same office names the history's lines carry).
 *   releases owr-s4-15b (look round 3 TP-5 a): every released revision is a line "Revision n released" — from its own row when no
 *            audit row of the release names it (factory-domain product/history/rules releaseLinesOf), so the Tech pack's part 11 and
 *            this card say the same.
 *
 * Who may read: product.styles.view over the style's company and brand — readStyle (another brand's product is not found, in the
 * words of an unknown one). The Tech pack's read asks product.bom.view; the product history is the Versions tab's, which sales
 * reads too (walk 66), so it asks the style's own read and leaves out what that right does not reach (asks, costs).
 */

/**
 * The audit rows of some records of other kinds (the asks, the costs) as the history reads them, newest first, names of office people.
 * owr-s5-f5 (row 11): the cost log (costing/cost-log) reads its rows here too, `actions` naming only the actions it says.
 */
export async function auditRowsOf(db: Reader, of: readonly { recordType: string; ids: readonly string[]; actions?: readonly string[] }[]): Promise<HistoryRow[]> {
  const where = of
    .filter((entry) => entry.ids.length > 0 && (entry.actions === undefined || entry.actions.length > 0))
    .map((entry) => ({ recordType: entry.recordType, recordId: { in: [...entry.ids] }, ...(entry.actions ? { action: { in: [...entry.actions] } } : {}) }))
  if (where.length === 0) return []
  const rows = await db.auditLog.findMany({
    where: { OR: where },
    select: { action: true, recordType: true, recordId: true, at: true, actorId: true, audience: true, before: true, after: true },
    orderBy: { at: 'desc' },
    take: 500,
  })
  const names = await namesOf(db, rows.filter((row) => row.audience === 'OFFICE').map((row) => row.actorId))
  return rows.map((row) => ({
    action: row.action,
    recordType: row.recordType,
    recordId: row.recordId,
    at: toUtcIso(row.at),
    by: row.audience === 'OFFICE' ? (names.get(row.actorId) ?? null) : null,
    actorId: row.actorId,
    audience: row.audience,
    before: row.before,
    after: row.after,
  }))
}

export async function productHistory(caller: CommandCaller, styleId: string): Promise<ProductHistoryView> {
  // product.styles.view over the style's company and brand: brand B's product is not found.
  const style = await readStyle(caller, styleId)
  const actor = actorOf(contextOf(caller))
  const scope = styleScope(style)
  const readsAsks = can(actor, PRODUCT_CHANGES_VIEW, scope)
  const readsCosts = heldGrains(actor).has('cost') && can(actor, COSTING_VIEW, scope)
  return caller.withClient(async (db) => {
    const revisions = await db.styleRevision.findMany({ where: { styleId }, select: { id: true, revision: true, createdById: true, releasedById: true, releasedAt: true } })
    const people = await namesOf(db, revisions.flatMap((row) => [row.createdById, row.releasedById]))
    const revisionNo = new Map(revisions.map((row) => [row.id, row.revision]))
    // The Tech pack's history read without "since".
    const rows = oneRowPerChange(await historyOf(db, styleId, revisions.map((row) => row.id), null))

    const requests = readsAsks
      ? await db.changeRequest.findMany({
          where: { AND: [scopeWhere(actor, PRODUCT_CHANGES_VIEW, { company: 'companyId' }) as Prisma.ChangeRequestWhereInput, requestWall(actor, PRODUCT_CHANGES_VIEW), { styleId }] },
          select: { id: true, title: true },
        })
      : []
    const titleOf = new Map(requests.map((row) => [row.id, row.title]))
    const askRows = await auditRowsOf(db, [{ recordType: 'ChangeRequest', ids: requests.map((row) => row.id) }])

    const said = [...rows.flatMap((row) => productLinesOf(row, (id) => revisionNo.get(id) ?? null)), ...askRows.flatMap((row) => askLinesOf(row, (id) => titleOf.get(id) ?? null))]
    // owr-s4-15b (TP-5 a): a revision released with no audit row of its release still is a change — from its own row.
    const released = revisions.flatMap((row) => (row.releasedAt ? [{ revision: row.revision, releasedAt: toUtcIso(row.releasedAt), releasedById: row.releasedById, by: row.releasedById ? (people.get(row.releasedById) ?? null) : null }] : []))
    const lines = newestFirst([...said, ...releaseLinesOf(released, said)])

    let costLines: CostHistoryLineView[] | null = null
    if (readsCosts) {
      // The cost sheets and other costs of the companies the reader costs for (costing.view's company scope).
      const costScope = scopeWhere(actor, COSTING_VIEW, { company: 'companyId' })
      const sheets = await db.costSheet.findMany({ where: { AND: [costScope as Prisma.CostSheetWhereInput, { styleId }] }, select: { id: true, sheetVersion: true, companyId: true } })
      // owr-s5-f5 (Q7; prod.js:123 reads cost.js:126's take-out too): a taken-out other cost keeps its lines — its row is gone, its
      // audit rows are not (costing/other-costs/ids, the ONE source with the Cost tab's last changes).
      const others = await otherCostIdsOf(db, styleId, costScope)
      const costRows = await auditRowsOf(db, [
        { recordType: 'CostSheet', ids: sheets.map((row) => row.id) },
        { recordType: 'StyleOtherCost', ids: others.map((row) => row.id) },
      ])
      const sheetNo = new Map(sheets.map((row) => [row.id, row.sheetVersion]))
      const companyOf = new Map([...sheets, ...others].map((row) => [row.id, row.companyId]))
      const companies = [...new Set([...companyOf.values(), ...(style.companyId ? [style.companyId] : [])])]
      const currencies = new Map((companies.length === 0 ? [] : await db.company.findMany({ where: { id: { in: companies } }, select: { id: true, currency: true } })).map((row) => [row.id, row.currency]))
      const currencyOf = (row: HistoryRow): string | null => currencies.get((row.recordId ? companyOf.get(row.recordId) : undefined) ?? style.companyId ?? '') ?? null
      costLines = newestFirst([...rows.filter(isCostRow), ...oneRowPerChange(costRows)].flatMap((row) => costLinesOf(row, (id) => sheetNo.get(id) ?? null).map((line) => ({ ...line, currency: currencyOf(row) }))))
    }

    return {
      lines,
      ...(costLines === null ? {} : { costLines: asMoney('cost', costLines) }),
      people: [...people.entries()].map(([id, name]) => ({ id, name })),
    }
  })
}
