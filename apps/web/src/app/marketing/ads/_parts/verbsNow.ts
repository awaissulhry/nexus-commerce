/**
 * The buttons and the ⋯ of a row are drawn when the row changes, and pressed later. A press does what the page says at THAT moment: with the number a
 * person typed in the row since, and nothing when the button is gone or held by now. A list hands its buttons to the table with this. Pure.
 */
import type { MenuItemDef } from '@/design-system/components'
import { rowVerbHeld, type RowVerb } from '@/design-system/grid'

type Verbs<T> = ((row: T) => RowVerb<T>[]) | undefined
const keyOf = <T,>(v: RowVerb<T>, i: number) => v.id ?? (typeof v.label === 'string' ? v.label : i)
/** `of`: the buttons as the page would draw them now. */
export function verbsNow<T>(of: () => Verbs<T>, row: T): RowVerb<T>[] {
  return (of()?.(row) ?? []).map((v, i) => (!v.onClick ? v : {
    ...v, onClick: (r: T) => { const now = of()?.(r).find((x, k) => keyOf(x, k) === keyOf(v, i)); if (now && !rowVerbHeld(now, r)) now.onClick?.(r) },
  }))
}
/** The same for its ⋯, line by line (`id`). */
export function menuNow<T>(of: () => ((row: T) => MenuItemDef[]) | undefined, row: T): MenuItemDef[] {
  return (of()?.(row) ?? []).map((m) => (m.onSelect ? { ...m, onSelect: () => of()?.(row).find((x) => x.id === m.id)?.onSelect?.() } : m))
}
