import { codeKey, nameKey } from '../../imports/duplicates/match'

/**
 * Is the sender of an e-invoice a supplier we have already? A supplier made in passing (a name, and an order at once) has no tax number yet, so their first
 * invoice does not find them: without this question they would stand here twice, and the bill would hang on the one without our orders. Pure.
 */

/** How we think so: the file names an order of ours to them (the surest sign), or they have the same name. */
export const OURS_BY = ['ORDER', 'NAME'] as const
export type OursBy = (typeof OURS_BY)[number]

/** A supplier of ours that has no tax number at all, the first made first; with the numbers of our orders to them. */
export interface Numberless {
  readonly id: string
  readonly legalName: string
  readonly tradeName: string | null
  readonly orders: readonly string[]
}

/** Who of them it may be, and why we think so; null: nobody. Orders of two of them in one file say nothing. */
export function mayBeOurs(sender: { readonly name: string | null }, named: readonly (string | null)[], ours: readonly Numberless[]): { readonly id: string; readonly by: OursBy; readonly order: string | null } | null {
  const asked = new Set(named.map(codeKey).filter((key) => key !== ''))
  const byOrder = ours.flatMap((one) => {
    const order = one.orders.find((number) => asked.has(codeKey(number)))
    return order === undefined ? [] : [{ id: one.id, by: 'ORDER' as const, order }]
  })
  if (byOrder.length === 1) return byOrder[0]!
  const key = nameKey(sender.name)
  const same = key === '' ? undefined : ours.find((one) => nameKey(one.legalName) === key || nameKey(one.tradeName) === key)
  return same ? { id: same.id, by: 'NAME', order: null } : null
}
