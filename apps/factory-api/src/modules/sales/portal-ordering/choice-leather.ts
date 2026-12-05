import { isMaterialTopic } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { choicesOf } from '@nexus/factory-domain/sales/portal-ordering/choices'
import type { Reader } from './store'

/**
 * owr-b-78 (the lead, 12-05 — a data bug: a Draft / Sent line's leather picked as a choice was dropped at Confirm; nothing wrote
 * PortalOrderRequestLine.materialValueId, the leather the price and the Confirm read). ONE resolver: the leather a line's material choice
 * picks ("Leather: Kangaroo"; domain line-moves isMaterialTopic) as a value of a MATERIAL option group THIS style offers.
 *
 * Walls (the lead's rules): it reads only the ONE style it is given — after that style passed its own check in the calling command (the
 * customer's catalogue on a draft write; the order's checks at Confirm) — and gives back an option id or none: never a name, another
 * style's values or a price. A choice names words only today; an option id there (if one comes) would win and no name would be matched.
 * The match is exact after trimming and ignoring case, on the value's name or one of its translated names, among the style's ACTIVE
 * offered MATERIAL groups and their ACTIVE values. None, or several: none — the page says "Not decided yet", never a guess.
 */
export async function choiceLeatherOf(db: Reader, input: { readonly styleId: string | null; readonly choices: unknown }): Promise<string | null> {
  const picked = pickedLeatherWord(input.choices)
  if (!input.styleId || picked === null) return null
  const offered = await db.styleOptionGroup.findMany({
    where: { styleId: input.styleId, status: 'ACTIVE', group: { is: { takes: 'MATERIAL', status: 'ACTIVE' } } },
    select: { group: { select: { values: { where: { status: 'ACTIVE' }, select: { id: true, name: true, nameI18n: true } } } } },
  })
  const ids = new Set(offered.flatMap((row) => row.group.values).filter((value) => namesOf(value).some((name) => same(name, picked))).map((value) => value.id))
  return ids.size === 1 ? [...ids][0]! : null
}

/** The picked word of the line's material choice (the first material topic with a pick); null: none picked. */
export function pickedLeatherWord(choices: unknown): string | null {
  const chosen = (choicesOf(choices) ?? []).find((choice) => isMaterialTopic(choice.topic) && choice.picked !== null && choice.picked.trim() !== '')
  return chosen ? chosen.picked!.trim() : null
}

const same = (a: string, b: string): boolean => a.trim().toLocaleLowerCase('en') === b.trim().toLocaleLowerCase('en')

/** A value's name and its translated names (nameI18n: { it: "Canguro", … }). */
function namesOf(value: { readonly name: string; readonly nameI18n: unknown }): string[] {
  const translated = value.nameI18n && typeof value.nameI18n === 'object' ? Object.values(value.nameI18n as Record<string, unknown>).filter((name): name is string => typeof name === 'string') : []
  return [value.name, ...translated]
}
