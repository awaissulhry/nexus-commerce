import type { FactoryClient } from '@nexus/factory-db'
import { listSaysInstead, type ListedMaterial } from '@nexus/factory-domain/product/leathers/not-listed'
import type { CommandTx } from '../../../core/command'
import { namesOf } from '../options/store'

export interface LeatherNotListed {
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  /** The leather of the line. */
  readonly ordered: string
  /** What the list of materials says in its place. */
  readonly listed: readonly string[]
}

/** The leather a line is ordered in: a choice of its product, or the customer's own words for it. */
export type PickedLeather = { readonly styleId: string } & ({ readonly valueId: string } | { readonly words: string })

/**
 * The leathers picked for these products that no list of materials holds and nothing puts in, each product and leather once. The list is that of the
 * version in use (the newest one of a product that has none yet). Names only: never a cost.
 */
export async function leathersNotListed(db: FactoryClient | CommandTx, picked: readonly PickedLeather[]): Promise<LeatherNotListed[]> {
  if (picked.length === 0) return []
  const styleIds = [...new Set(picked.map((pick) => pick.styleId))]
  const valueIds = [...new Set(picked.flatMap((pick) => ('valueId' in pick ? [pick.valueId] : [])))]
  const styles = new Map((await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } })).map((style) => [style.id, style]))
  const values = new Map((await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: { id: true, code: true, name: true, nameI18n: true } })).map((value) => [value.id, value]))
  const puts = new Set((await db.optionEffect.findMany({ where: { valueId: { in: valueIds }, kind: { in: ['BOM_ADD', 'BOM_REPLACE'] }, itemId: { not: null } }, select: { valueId: true } })).map((row) => row.valueId))
  const out: LeatherNotListed[] = []
  for (const styleId of styleIds) {
    const style = styles.get(styleId)
    const own = { styleId, status: 'RELEASED' as const }
    const revision = (await db.styleRevision.findFirst({ where: own, orderBy: { revision: 'desc' }, select: { id: true } })) ?? (await db.styleRevision.findFirst({ where: { styleId }, orderBy: { revision: 'desc' }, select: { id: true } }))
    if (!style || !revision) continue
    const lines = await db.bomLine.findMany({ where: { revisionId: revision.id }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { isMain: true, optionValueId: true, item: { select: { code: true, name: true, nameI18n: true, kind: true } } } })
    const list = lines.map((line): ListedMaterial => ({ code: line.item.code, names: allNames(line.item), kind: line.item.kind, isMain: line.isMain, optionValueId: line.optionValueId }))
    const ordered = new Map<string, Parameters<typeof listSaysInstead>[0] & { readonly name: string }>()
    for (const pick of picked.filter((entry) => entry.styleId === styleId)) {
      const value = 'valueId' in pick ? values.get(pick.valueId) : undefined
      if (value) ordered.set(value.id, { valueId: value.id, code: value.code, names: allNames(value), name: value.name })
      else if ('words' in pick) ordered.set(pick.words.trim().toLocaleLowerCase('en'), { valueId: '', code: '', names: [pick.words], name: pick.words.trim() })
    }
    for (const leather of ordered.values()) {
      const listed = listSaysInstead(leather, list, puts)
      if (listed) out.push({ style, ordered: leather.name, listed })
    }
  }
  return out
}

const allNames = (row: { readonly name: string; readonly nameI18n: unknown }): string[] => [row.name, ...Object.values(namesOf(row.nameI18n as Parameters<typeof namesOf>[0]) ?? {}).filter((name): name is string => typeof name === 'string' && name.trim() !== '')]
