import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { CostLogView } from '@nexus/factory-domain/costing/cost-log/contracts'
import { costLogOf, MATERIAL_COST_ACTION, materialCostLines, otherCostLines, overheadLines, RATE_ACTIONS, rateLines, SETTINGS_ACTION, standardCostLines, type KeptVersionFacts } from '@nexus/factory-domain/costing/cost-log/rules'
import { COSTING_VIEW } from '@nexus/factory-domain/costing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { seesCostChanges } from '../../../platform/audit/cost-held'
import { contextOf } from '../../product/bom/store'
import { auditRowsOf } from '../../product/history/history'
import { otherCostIdsOf } from '../other-costs/ids'
import { SHEET_COLUMNS, versionRowsOf } from '../sheet-versions/store'
import { readStyleFor } from '../store'

/**
 * owr-s5-f5 (PRODUCTS row 11; design prototype cost.js:84 + :88, cost.js:40 `clog`, cost.js:11 "NO LOOPHOLE") — GET
 * /costing/styles/:styleId/cost-log: the last five changes of a price or a rate the Cost tab's "Standard cost, kept" shows under its
 * versions (factory-domain costing/cost-log/rules says each line):
 *
 *   materials  the price per unit of the materials on the style's DRAFT and RELEASED material lists (the Item's audit rows of
 *              product.materials.setStandardCost: the Materials row's Cost, for every product that uses it);
 *   kept       each kept version of the style the reader costs for (costing.view's company scope), with its cost of one piece;
 *   others     the style's other costs, a taken-out one too (costing/other-costs/ids: the ONE source with What changed);
 *   rates      the factory's rates of the style's company (a tenant-wide style: the company the page works in) and of the whole
 *              factory: a department's cost of one minute, the planned efficiency; the overhead of the company's or the factory's
 *              costing settings.
 *
 *   who      costing.view over the style's company and brand (readStyleFor: another customer's private-label style is not found).
 *   wall     the lines only for a reader who sees cost changes (platform/audit/cost-held seesCostChanges: the cost grain) — without it
 *            `{}` before any read; `lines` is a money.cost field (the grain filter drops it too). Who changed it: the history's ONE
 *            allow-list (office names only).
 */
export async function costLog(caller: CommandCaller, styleId: string): Promise<CostLogView> {
  const context = contextOf(caller)
  const style = await readStyleFor(caller, styleId)
  const actor = actorOf(context)
  if (!seesCostChanges(actor)) return {}
  const company = style.companyId ?? (context.audience === 'office' ? (context.companyId ?? null) : null)
  return caller.withClient(async (db) => {
    const costScope = scopeWhere(actor, COSTING_VIEW, { company: 'companyId' })
    const nullableScope = scopeWhere(actor, COSTING_VIEW, { company: { field: 'companyId', nullable: true } })

    // The materials of the style's draft and released material lists.
    const revisions = await db.styleRevision.findMany({ where: { styleId, status: { in: ['DRAFT', 'RELEASED'] } }, select: { id: true } })
    const used = revisions.length === 0 ? [] : await db.bomLine.findMany({ where: { revisionId: { in: revisions.map((row) => row.id) } }, select: { itemId: true }, distinct: ['itemId'] })
    const items = used.length === 0 ? [] : await db.item.findMany({ where: { id: { in: used.map((row) => row.itemId) } }, select: { id: true, name: true } })
    const itemName = new Map(items.map((row) => [row.id, row.name]))

    // The kept versions (their yes) of the series the reader costs for.
    const sheets = await db.costSheet.findMany({ where: { AND: [costScope as Prisma.CostSheetWhereInput, { styleId, approvedAt: { not: null } }] }, select: SHEET_COLUMNS })
    const kept: KeptVersionFacts[] = (await versionRowsOf(db, sheets)).flatMap((row) =>
      row.approvedAt ? [{ key: row.key, sheetVersion: row.sheetVersion, approvedAt: row.approvedAt, by: row.approvedBy?.name || null, baseCost: (row.baseCost as unknown as string | null) ?? null, currency: row.currency }] : [],
    )

    // The other costs (a taken-out one too) and their company's currency.
    const others = await otherCostIdsOf(db, styleId, costScope)

    // The rates of the company and of the whole factory; the costing settings of both.
    const rates = await db.labourRate.findMany({
      where: { AND: [nullableScope as Prisma.LabourRateWhereInput, { OR: [{ companyId: null }, ...(company ? [{ companyId: company }] : [])] }] },
      select: { id: true, departmentId: true, currency: true },
    })
    const departmentIds = [...new Set(rates.flatMap((row) => (row.departmentId ? [row.departmentId] : [])))]
    const departments = new Map((departmentIds.length === 0 ? [] : await db.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]))
    const rateOf = new Map(rates.map((row) => [row.id, row]))
    // A company's own settings row is keyed by the company's id, the whole factory's by the tenant's (costing/rates saveSettings).
    const settingIds = [...new Set([company, 'tenantId' in context ? context.tenantId : null].filter((id): id is string => typeof id === 'string'))]

    const rows = await auditRowsOf(db, [
      { recordType: 'Item', ids: [...itemName.keys()], actions: [MATERIAL_COST_ACTION] },
      { recordType: 'StyleOtherCost', ids: others.map((row) => row.id) },
      { recordType: 'LabourRate', ids: [...rateOf.keys()], actions: [...RATE_ACTIONS] },
      { recordType: 'CostingSettings', ids: settingIds, actions: [SETTINGS_ACTION] },
    ])
    const companyOfCost = new Map(others.map((row) => [row.id, row.companyId]))
    const companies = [...new Set([...companyOfCost.values(), ...(company ? [company] : [])])]
    const currencies = new Map((companies.length === 0 ? [] : await db.company.findMany({ where: { id: { in: companies } }, select: { id: true, currency: true } })).map((row) => [row.id, row.currency]))
    const of = (recordType: string) => rows.filter((row) => row.recordType === recordType)

    const lines = costLogOf([
      ...materialCostLines(of('Item'), (id) => itemName.get(id) ?? null),
      ...standardCostLines(kept),
      ...otherCostLines(of('StyleOtherCost'), (row) => currencies.get((row.recordId ? companyOfCost.get(row.recordId) : undefined) ?? company ?? '') ?? null),
      ...rateLines(of('LabourRate'), (id) => {
        const departmentId = rateOf.get(id)?.departmentId
        return departmentId ? (departments.get(departmentId) ?? null) : null
      }, (id) => rateOf.get(id)?.currency ?? null),
      ...overheadLines(of('CostingSettings')),
    ])
    return { lines: asMoney('cost', lines) }
  })
}
