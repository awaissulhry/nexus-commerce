import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { materialWall } from './materials'
import { contextOf } from './store'

/** So many of the newest leathers are looked at. */
const NEWEST = 200

/**
 * GET /product/leather-facts: what the leathers a person sees are, for the picks of a new one: each animal, tannage, selection and thickness
 * once, the one used last first; after the selections in use those Quality keeps. No default is said: these facts stand on papers later,
 * so a person picks each.
 */
export async function leatherFacts(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = contextOf(caller)
  return caller.withClient(async (client) => {
    const rows = await client.item.findMany({
      where: { AND: [materialWall(actorOf(context)), { kind: 'LEATHER' }, query.companyId ? { OR: [{ companyId: query.companyId }, { companyId: null }] } : {}] },
      select: { animalSpecies: true, tannage: true, grade: true, thicknessMinMm: true, thicknessMaxMm: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: NEWEST,
    })
    const kept = await client.leatherGrade.findMany({ where: { active: true }, select: { code: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], take: 50 })
    const once = <T>(values: readonly (T | null)[]): T[] => [...new Set(values.filter((value): value is T => value !== null))]
    const ranges = new Map(rows.flatMap((row) => (row.thicknessMinMm && row.thicknessMaxMm ? [[`${row.thicknessMinMm}|${row.thicknessMaxMm}`, { min: row.thicknessMinMm.toString(), max: row.thicknessMaxMm.toString() }] as const] : [])))
    return {
      animals: once(rows.map((row) => row.animalSpecies)).slice(0, 12),
      tannages: once(rows.map((row) => row.tannage)),
      grades: once([...rows.map((row) => row.grade), ...kept.map((row) => row.code)]).slice(0, 20),
      thicknesses: [...ranges.values()].slice(0, 12),
    }
  })
}
