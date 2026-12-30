import { checkConfiguration, nameIn, type CheckFinding, type CheckOffer, type ChosenPick } from '@nexus/factory-domain/product/options/rules'
import type { OptionPick, OptionQuestion } from '@nexus/factory-domain/sales/portal-ordering/option-picks'
import { checkFactsOf } from '../../product/options/check'
import type { Reader } from '../orders/store'

/**
 * What the products of a request still want chosen before its order can be made with its leather ("Lining: at least 1"). Read for the Confirm window: it
 * asks each at its line, and the press takes what was picked (`optionPicks`). A choice that needs more than a pick (a text to type) is no question of this
 * window: the order says it in words with its line.
 */
export interface LineToChoose {
  readonly lineId: string
  readonly seq: number
  readonly styleId: string
  /** The leather of the line, and what was picked for it in the window. */
  readonly picks: readonly ChosenPick[]
}

type Facts = Awaited<ReturnType<typeof checkFactsOf>>
type Value = CheckOffer['values'][number]

const both = (facts: Parameters<typeof nameIn>[0]) => ({ en: nameIn(facts, 'en'), it: nameIn(facts, 'it') })
const pickable = (value: Value): boolean => value.status === 'ACTIVE' && !value.freeText

/** One thing the check still wants, as a question of the window; null: it is none (its own words say it). */
function askedBy(finding: CheckFinding, facts: Facts, blocksWith: (valueId: string) => readonly CheckFinding[]): { readonly offer: CheckOffer; readonly atLeast: number; readonly values: readonly Value[] } | null {
  if (finding.code === 'TOO_FEW') {
    const offer = facts.offers.find((entry) => entry.groupId === finding.groupId)
    // A value that the leather, or another pick, does not go with is not offered.
    const values = offer?.values.filter((value) => pickable(value) && !blocksWith(value.id).some((block) => block.code === 'EXCLUDES')) ?? []
    return offer && values.length >= offer.picks.minPicks ? { offer, atLeast: offer.picks.minPicks, values } : null
  }
  if (finding.code !== 'REQUIRES') return null
  const wanted = facts.rules.find((rule) => rule.id === finding.ruleId)?.otherValueId
  const offer = facts.offers.find((entry) => entry.values.some((value) => value.id === wanted && pickable(value)))
  return offer ? { offer, atLeast: 1, values: offer.values.filter((value) => value.id === wanted) } : null
}

export async function optionQuestionsOf(db: Reader, lines: readonly LineToChoose[]): Promise<OptionQuestion[]> {
  const factsOf = new Map<string, Facts>()
  const out = new Map<string, OptionQuestion>()
  for (const line of lines) {
    if (line.picks.length === 0) continue
    const facts = factsOf.get(line.styleId) ?? (await checkFactsOf(db, line.styleId))
    factsOf.set(line.styleId, facts)
    const blocks = (picks: readonly ChosenPick[]) => checkConfiguration({ offers: facts.offers, rules: facts.rules, picks, useDefaults: true, otherValues: [] }).blocks
    const now = blocks(line.picks)
    for (const finding of now) {
      const asked = askedBy(finding, facts, (valueId) => blocks([...line.picks, { valueId }]).filter((block) => !now.some((own) => own.path === block.path && own.code === block.code)))
      if (!asked) continue
      const key = `${line.lineId}|${asked.offer.groupId}`
      const before = out.get(key)
      // Asked twice (it wants one, and the leather goes only with that one): the narrower list.
      if (before && before.values.length <= asked.values.length) continue
      out.set(key, { lineId: line.lineId, seq: line.seq, groupId: asked.offer.groupId, group: both(asked.offer), atLeast: asked.atLeast, values: asked.values.map((value) => ({ id: value.id, name: both(value) })) })
    }
  }
  return [...out.values()]
}

/** What was picked in the window for the line of a request, for the product it is made in: a group that product does not offer is left out. */
export async function pickedFor(db: Reader, line: { readonly lineId: string; readonly styleId: string }, picks: readonly OptionPick[]): Promise<{ readonly valueId: string }[]> {
  const mine = picks.filter((pick) => pick.lineId === line.lineId)
  if (mine.length === 0) return []
  const offered = new Set((await db.styleOptionGroup.findMany({ where: { styleId: line.styleId, status: 'ACTIVE', groupId: { in: mine.map((pick) => pick.groupId) } }, select: { groupId: true } })).map((row) => row.groupId))
  return [...new Set(mine.filter((pick) => offered.has(pick.groupId)).flatMap((pick) => pick.valueIds))].map((valueId) => ({ valueId }))
}
