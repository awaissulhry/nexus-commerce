import type { FactoryClient } from '@nexus/factory-db'
import { cutFrom, listSaysInstead, type ListedMaterial } from '@nexus/factory-domain/product/leathers/not-listed'
import { itemsOfValues } from '@nexus/factory-domain/product/leathers/rules'
import type { CommandTx } from '../../../core/command'
import { namesOf } from '../options/store'

export interface LeatherNotListed {
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  /** The leather of the line. */
  readonly ordered: string
  /** What the list of materials says in its place. */
  readonly listed: readonly string[]
}

type Db = FactoryClient | CommandTx

/** The leather a line is ordered in: a choice of its product, or the customer's own words for it. */
export type PickedLeather = { readonly styleId: string } & ({ readonly valueId: string } | { readonly words: string })

/**
 * Of these leathers of one product, the ones its list of materials (that of this version) does not follow, with what the list says in their place
 * (empty: it names no leather), by the choice's id, or by the customer's own words (`words`). The one question of the order's Confirm, the print and the product's page. Names only: never a cost.
 */
export async function listedInstead(db: Db, styleId: string, revisionId: string, valueIds: readonly string[], words: readonly string[] = []): Promise<Map<string, readonly string[]>> {
  const out = new Map<string, readonly string[]>()
  if (valueIds.length + words.length === 0) return out
  const lines = await db.bomLine.findMany({ where: { revisionId }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { itemId: true, isMain: true, optionValueId: true, item: { select: { code: true, name: true, nameI18n: true, kind: true } } } })
  const list = lines.map((line): ListedMaterial => ({ code: line.item.code, names: allNames(line.item), kind: line.item.kind, isMain: line.isMain, optionValueId: line.optionValueId }))
  const asked = await db.optionValue.findMany({ where: { id: { in: [...valueIds] } }, select: { id: true, groupId: true, code: true, name: true, nameI18n: true } })
  // The material a leather stands for is worked out from its whole group (rules.ts itemsOfValues), as the product's page does.
  const groupIds = [...new Set(asked.map((value) => value.groupId))]
  const values = await db.optionValue.findMany({ where: { groupId: { in: groupIds } }, select: { id: true, groupId: true, code: true, status: true }, orderBy: [{ seq: 'asc' }, { code: 'asc' }, { id: 'asc' }] })
  const effects = await db.optionEffect.findMany({ where: { valueId: { in: values.map((value) => value.id) }, kind: { in: ['BOM_ADD', 'BOM_REPLACE'] } }, select: { id: true, valueId: true, kind: true, itemId: true, targetItemId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const offers = new Map((await db.styleOptionGroup.findMany({ where: { styleId, groupId: { in: groupIds } }, select: { groupId: true, defaultValueId: true } })).map((offer) => [offer.groupId, offer.defaultValueId]))
  const items = await db.item.findMany({ where: { OR: [{ id: { in: effects.flatMap((effect) => [effect.itemId, effect.targetItemId].filter((id) => id !== null)) } }, { code: { in: values.map((value) => value.code) } }] }, select: { id: true, code: true, kind: true } })
  const itemOf = new Map(items.map((item) => [item.id, item]))
  const replaces = effects.filter((effect) => effect.kind === 'BOM_REPLACE')
  const byCode = new Map(items.map((item) => [item.code, item.id]))
  const standsFor = new Map(groupIds.flatMap((groupId) => [...itemsOfValues(values.filter((value) => value.groupId === groupId), replaces, offers.get(groupId) ?? null, byCode)]))
  // What takes the place of the material the garment is cut from; a leather that is only added changes nothing of it, unless the list has none.
  const cut = cutFrom(lines.map((line) => ({ itemId: line.itemId, kind: line.item.kind, isMain: line.isMain, optionValueId: line.optionValueId })))
  const puts = new Set(effects.filter((effect) => effect.itemId !== null && (effect.kind === 'BOM_ADD' ? !cut.leather && itemOf.get(effect.itemId)?.kind === 'LEATHER' : cut.lines.some((line) => line.itemId === effect.targetItemId))).map((effect) => effect.valueId))
  for (const value of asked) {
    // Its own code names its material, else its own effect does (an effect can be about its thread); what the others take the place of says it only for
    // a standard leather without either.
    const own = replaces.find((effect) => effect.valueId === value.id && effect.itemId !== null)?.itemId
    const itemId = byCode.get(value.code) ?? own ?? standsFor.get(value.id) ?? null
    const listed = listSaysInstead({ valueId: value.id, code: value.code, names: allNames(value), itemCode: itemId === null ? null : (itemOf.get(itemId)?.code ?? null), isDefault: offers.get(value.groupId) === value.id }, list, puts)
    if (listed) out.set(value.id, listed)
  }
  // "Kangaroo" and "kangaroo" are said once.
  for (const said of new Map(words.map((one) => [one.toLocaleLowerCase('en'), one])).values()) {
    const listed = listSaysInstead({ valueId: '', code: '', names: [said], inWords: true }, list, puts)
    if (listed) out.set(said, listed)
  }
  return out
}

/**
 * The leathers picked for these products that their list of materials does not hold and nothing puts in, each product and leather once. The list is
 * that of the version in use (the newest one of a product that has none yet); one that names no leather at all is another stop of its own.
 */
export async function leathersNotListed(db: Db, picked: readonly PickedLeather[]): Promise<LeatherNotListed[]> {
  if (picked.length === 0) return []
  const styleIds = [...new Set(picked.map((pick) => pick.styleId))]
  const styles = new Map((await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true } })).map((style) => [style.id, style]))
  const names = new Map((await db.optionValue.findMany({ where: { id: { in: [...new Set(picked.flatMap((pick) => ('valueId' in pick ? [pick.valueId] : [])))] } }, select: { id: true, name: true } })).map((value) => [value.id, value.name]))
  const out: LeatherNotListed[] = []
  for (const styleId of styleIds) {
    const style = styles.get(styleId)
    const own = { styleId, status: 'RELEASED' as const }
    const revision = (await db.styleRevision.findFirst({ where: own, orderBy: { revision: 'desc' }, select: { id: true } })) ?? (await db.styleRevision.findFirst({ where: { styleId }, orderBy: { revision: 'desc' }, select: { id: true } }))
    if (!style || !revision) continue
    const mine = picked.filter((pick) => pick.styleId === styleId)
    const instead = await listedInstead(db, styleId, revision.id, [...new Set(mine.flatMap((pick) => ('valueId' in pick ? [pick.valueId] : [])))], [...new Set(mine.flatMap((pick) => ('words' in pick ? [pick.words.trim()] : [])))])
    for (const [leather, listed] of instead) if (listed.length > 0) out.push({ style, ordered: names.get(leather) ?? leather, listed })
  }
  return out
}

const allNames = (row: { readonly name: string; readonly nameI18n: unknown }): string[] => [row.name, ...Object.values(namesOf(row.nameI18n as Parameters<typeof namesOf>[0]) ?? {}).filter((name): name is string => typeof name === 'string' && name.trim() !== '')]
