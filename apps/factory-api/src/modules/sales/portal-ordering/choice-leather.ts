import { LEATHER_NAME, type ReaderLocale, leatherNameIn } from '../../../platform/portal/product-name'
import { isMaterialTopic } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { choicesOf, type DraftChoice } from '@nexus/factory-domain/sales/portal-ordering/choices'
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

/**
 * owr-b-83 (F16, S2): each Draft / Sent line's leather by NAME, read exactly as Confirm reads it (./office.ts orderBodyOf): the line's
 * written leather (`materialValueId`, the ONE truth its price reads), else its material choice resolved by `choiceLeatherOf` for its own
 * style — so the price, the sheet, Confirm and the shown leather never disagree. Absent: not decided yet ("Not decided yet").
 *
 * Walls: the reads select StyleOptionGroup / OptionValue (the office's and the floor's roles) — a portal caller passes its tenant-level
 * reader (`writer.inTenant`, the portal sheet's tenant block) and only the party's OWN lines its partner read found. It gives back the
 * value's id and name only (a portal answer names the leather, never its id) — never a price. The names in ONE read.
 */
export async function requestLineLeathersOf(
  db: Reader,
  lines: readonly { readonly id: string; readonly styleId: string | null; readonly materialValueId: string | null; readonly choices: unknown }[],
  /** A customer reads them: in their language. */
  locale?: ReaderLocale | null,
): Promise<Map<string, { valueId: string; name: string }>> {
  const valueOf = new Map<string, string>()
  // Confirm's fallback, once per style and picked word (a request often repeats a product with the same leather).
  const resolved = new Map<string, string | null>()
  for (const line of lines) {
    if (line.materialValueId !== null) {
      valueOf.set(line.id, line.materialValueId)
      continue
    }
    const picked = pickedLeatherWord(line.choices)
    if (!line.styleId || picked === null) continue
    const key = `${line.styleId}|${picked.toLocaleLowerCase('en')}`
    if (!resolved.has(key)) resolved.set(key, await choiceLeatherOf(db, { styleId: line.styleId, choices: line.choices }))
    const valueId = resolved.get(key)
    if (valueId) valueOf.set(line.id, valueId)
  }
  const out = new Map<string, { valueId: string; name: string }>()
  const valueIds = [...new Set(valueOf.values())]
  if (valueIds.length === 0) return out
  const names = new Map((await db.optionValue.findMany({ where: { id: { in: valueIds } }, select: LEATHER_NAME })).map((value) => [value.id, leatherNameIn(value, locale)]))
  for (const [lineId, valueId] of valueOf) if (names.has(valueId)) out.set(lineId, { valueId, name: names.get(valueId)! })
  return out
}

/**
 * owr-s5-f1011 (plan-S2 F10 row 38, the lead's Q1; prototype sheet.js:117 — the leather select): the leathers each of these styles offers,
 * by NAME — the list `choiceLeatherOf` matches a pick against (the style's ACTIVE offered MATERIAL groups and their ACTIVE values), each
 * once, in the offers' and the values' order. Read only for styles the caller already reached through its own walled lines (the office
 * sheet: the lines of the requests it lists); names only — never a value id, a material cost or a surcharge.
 */
export async function styleLeatherNamesOf(db: Reader, styleIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (styleIds.length === 0) return out
  const offered = await db.styleOptionGroup.findMany({
    where: { styleId: { in: [...new Set(styleIds)] }, status: 'ACTIVE', group: { is: { takes: 'MATERIAL', status: 'ACTIVE' } } },
    orderBy: [{ seq: 'asc' }, { id: 'asc' }],
    select: { styleId: true, group: { select: { values: { where: { status: 'ACTIVE' }, orderBy: [{ seq: 'asc' }, { name: 'asc' }], select: { name: true } } } } },
  })
  for (const row of offered) {
    const names = out.get(row.styleId) ?? []
    for (const value of row.group.values) if (!names.includes(value.name.trim())) names.push(value.name.trim())
    out.set(row.styleId, names)
  }
  return out
}

const isPickedLeather = (choice: Pick<DraftChoice, 'topic' | 'picked'>): boolean => isMaterialTopic(choice.topic) && choice.picked !== null && choice.picked.trim() !== ''

/** The picked word of the line's material choice (the first material topic with a pick); null: none picked. */
export function pickedLeatherWord(choices: unknown): string | null {
  return (choicesOf(choices) ?? []).find(isPickedLeather)?.picked?.trim() ?? null
}

/** The choices without the leather that stands on the line as its option: the one `pickedLeatherWord` reads. A second material keeps its words. */
export function withoutLeather(choices: readonly DraftChoice[] | null): readonly DraftChoice[] | null {
  const leather = choices?.find(isPickedLeather)
  return choices?.filter((choice) => choice !== leather) ?? null
}

const same = (a: string, b: string): boolean => a.trim().toLocaleLowerCase('en') === b.trim().toLocaleLowerCase('en')

/** A value's name and its translated names (nameI18n: { it: "Canguro", … }). */
function namesOf(value: { readonly name: string; readonly nameI18n: unknown }): string[] {
  const translated = value.nameI18n && typeof value.nameI18n === 'object' ? Object.values(value.nameI18n as Record<string, unknown>).filter((name): name is string => typeof name === 'string') : []
  return [value.name, ...translated]
}
