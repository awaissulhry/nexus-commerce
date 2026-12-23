import { leathersNotInList } from '../../product/leathers/in-list'
import { leatherStateOf } from '../../product/leathers/leathers'
import type { Reader } from '../scans/store'
import type { PrintLine } from './store'

/** The lines whose picked leather their list does not follow (product/leathers/in-list), each leather of a product once. */
export async function leathersOfOrder(db: Reader, lines: readonly PrintLine[]) {
  const picks = await db.salesOrderLineOption.findMany({ where: { lineId: { in: lines.map((line) => line.id) } }, select: { lineId: true, valueId: true } })
  if (picks.length === 0) return []
  const valuesOf = (of: readonly PrintLine[]): Set<string> => new Set(picks.filter((pick) => of.some((line) => line.id === pick.lineId)).map((pick) => pick.valueId))
  const inUse = new Map((await db.styleRevision.findMany({ where: { styleId: { in: lines.map((line) => line.styleId) }, status: 'RELEASED' }, select: { id: true, styleId: true } })).map((row) => [row.styleId, row.id]))
  // One product in one version is asked once, however many lines it has.
  const asked = new Map<string, PrintLine[]>()
  for (const line of lines) {
    const revisionId = line.styleRevisionId ?? inUse.get(line.styleId)
    if (revisionId && valuesOf([line]).size > 0) asked.set(revisionId, [...(asked.get(revisionId) ?? []), line])
  }
  const found: { styleId: string; name: string; nameI18n: Record<string, string> | null; cut: string[]; lines: number[] }[] = []
  for (const [revisionId, own] of asked) {
    const state = await leatherStateOf(db, own[0]!.styleId, revisionId)
    for (const leather of await leathersNotInList(db, state, valuesOf(own)))
      found.push({ styleId: own[0]!.styleId, name: leather.name, nameI18n: leather.nameI18n ? { ...leather.nameI18n } : null, cut: [...leather.cut], lines: own.filter((line) => picks.some((pick) => pick.lineId === line.id && pick.valueId === leather.valueId)).map((line) => line.seq) })
  }
  return found
}
