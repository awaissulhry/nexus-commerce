import { codeKey, nameKey, nameScore, SIMILAR_NAME_SCORE } from '../../imports/duplicates/match'

/**
 * Is the sender of an e-invoice a supplier we have already? A supplier made in passing (a name, and an order at once) has no tax number yet, so their first
 * invoice does not find them: without this question they would stand here twice, and the bill would hang on the one without our orders. Pure.
 */

/**
 * How we think so: the file names an order of ours to them, they have the same name, or nearly the same one (a letter, or we wrote it short). Only an order
 * together with the name is a sign to go by; either one alone decides nothing: there a person says yes or no, and no answer stands there before.
 */
export const OURS_BY = ['ORDER', 'NAME', 'LIKE'] as const
export type OursBy = (typeof OURS_BY)[number]

/** A supplier of ours that has no tax number at all, the first made first; with the numbers of our orders to them. */
export interface Numberless {
  readonly id: string
  readonly legalName: string
  readonly tradeName: string | null
  readonly orders: readonly string[]
}

/** Every word of our name stands in theirs: we wrote it short ("Demo Leather" for "Demo Leather of Demo Mario & C."). Not the other way round. */
const shortFor = (ours: string, sender: string): boolean => ours !== '' && ours.split(' ').every((word) => sender.split(' ').includes(word))

export interface Maybe {
  readonly id: string
  readonly by: OursBy
  readonly order: string | null
  /** Yes may stand there before anybody answers: the file names our order to them, and the name agrees. A carrier or a laboratory names it too. */
  readonly sure: boolean
}

/** Who of them it may be, and why we think so; null: nobody. An order and the name together, then the name, then the order alone; orders of two of them say nothing. */
export function mayBeOurs(sender: { readonly name: string | null }, named: readonly (string | null)[], ours: readonly Numberless[]): Maybe | null {
  const asked = new Set(named.map(codeKey).filter((key) => key !== ''))
  const key = nameKey(sender.name)
  const alike = (key === '' ? [] : ours)
    .flatMap((one) => [one.legalName, one.tradeName].map((name) => ({ one, name: nameKey(name), score: nameScore(nameKey(name), key) })))
    .filter((of) => of.name === key || of.score >= SIMILAR_NAME_SCORE || shortFor(of.name, key))
    // One word that is only part of theirs ("Carriers") agrees with many: enough to ask, not enough to go by.
    .map((of) => ({ ...of, weak: of.name !== key && of.score < SIMILAR_NAME_SCORE && !of.name.includes(' ') }))
  const same = alike.find((of) => of.name === key)
  const byOrder = ours.flatMap((one) => {
    const order = one.orders.find((number) => asked.has(codeKey(number)))
    return order === undefined ? [] : [{ one, order }]
  })
  const only = byOrder.length === 1 ? byOrder[0]! : null
  // Another of ours with the sender's very name says more than a name that is only near.
  const both = only ? alike.filter((of) => of.one.id === only.one.id && (of.name === key || !same)) : []
  if (only && both.length > 0) return { id: only.one.id, by: 'ORDER', order: only.order, sure: both.some((of) => !of.weak) }
  if (same) return { id: same.one.id, by: 'NAME', order: null, sure: false }
  // The nearest; of two short names the one that says more.
  const near = [...alike].sort((a, b) => b.score - a.score || b.name.length - a.name.length)[0]
  if (near) return { id: near.one.id, by: 'LIKE', order: null, sure: false }
  return only ? { id: only.one.id, by: 'ORDER', order: only.order, sure: false } : null
}
